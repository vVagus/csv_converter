import json
import os
import random
import re
from typing import Literal
from google import genai
from google.genai import types
from google.genai.errors import APIError
from groq import Groq
from pydantic import BaseModel, Field, model_validator
from dotenv import load_dotenv

load_dotenv()

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

groq_api_key = os.getenv("GROQ_API_KEY")
groq_client = Groq(api_key=groq_api_key) if groq_api_key else None

# Ordered from primary model to high-quota free-tier fallback models
FALLBACK_MODELS = [
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
]

GROQ_FALLBACK_MODELS = [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
]

GEMINI_MAX_OUTPUT_TOKENS = 32768
GROQ_MAX_COMPLETION_TOKENS = 24576


def _clean_text_blocks(text: str, flag_cb=None) -> str:
    """Fix broken exponent tokens and remove duplicate <br><br> blocks within a single item."""
    if not text:
        return text

    cleaned = text

    # Fix broken exponent artifacts like 6sup5; or &sup5; -> <sup>5</sup>
    fixed_num_sup = re.sub(r"(\d+)\s*sup\s*([0-9]+);?", r"\1<sup>\2</sup>", cleaned, flags=re.IGNORECASE)
    if fixed_num_sup != cleaned:
        cleaned = fixed_num_sup
        if flag_cb:
            flag_cb("Fixed malformed 'sup<n>' exponent token.")

    fixed_amp_sup = re.sub(r"&sup([0-9]+);?", r"<sup>\1</sup>", cleaned, flags=re.IGNORECASE)
    if fixed_amp_sup != cleaned:
        cleaned = fixed_amp_sup
        if flag_cb:
            flag_cb("Replaced non-standard '&sup<n>' entity with <sup><n></sup>.")

    # Deduplicate repeated blocks split by <br><br> inside a single question/option
    parts = re.split(r"(?:<br\s*/?>\s*){2,}", cleaned, flags=re.IGNORECASE)
    if len(parts) > 1:
        unique_parts = []
        seen_keys = set()
        had_dupe = False

        for part in parts:
            p_strip = part.strip()
            if not p_strip:
                continue
            plain_key = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", p_strip)).strip().lower()
            if plain_key in seen_keys:
                had_dupe = True
                continue
            seen_keys.add(plain_key)
            unique_parts.append(p_strip)

        if had_dupe:
            cleaned = "<br><br>".join(unique_parts)
            if flag_cb:
                flag_cb("Removed duplicate text block inside item.")

    return cleaned.strip()


class QuestionItem(BaseModel):
    detected_class: str = Field(description="Class tag e.g. SSS_1, SSS_2, JSS_3")
    subject: str | None = Field(default=None, description="Detected subject e.g. English Language, Yoruba, French")
    question: str = Field(
        description="Complete standalone HTML question with passage/poem/register context prepended when applicable and no duplicated stem."
    )
    option_1: str
    option_2: str
    option_3: str
    option_4: str
    option_5: str | None = Field(default=None, description="Temporary field only; always cleared to None before output.")
    answear: Literal["option_1", "option_2", "option_3", "option_4"] = Field(
        description="MUST be the exact option key (option_1, option_2, option_3, or option_4) containing the CORRECT answer."
    )
    source_indicated_answer: str | None = None
    standalone_verified: bool = Field(
        default=True,
        description="True only if the question contains all passage text, poem lines, register gap markers, and rules needed without external context.",
    )
    correction_made: bool = False
    correction_reason: str | None = None
    question_issue_flagged: bool = Field(
        default=False,
        description="True if the source question had a typo, OCR error, missing blank, broken grammar/diacritic, duplication, or ambiguity.",
    )
    issue_notes: str | None = Field(
        default=None,
        description="Concise note on any source defect found and how it was cleaned or verified.",
    )
    source_question_ref: str | None = Field(
        default=None,
        description="Original question number from the source (e.g., '41', '46'); never fabricated.",
    )
    section_label: str | None = Field(
        default=None,
        description="Section or instruction-stem context used to disambiguate rows sharing an identical stem.",
    )

    @model_validator(mode="after")
    def sanitize_item(self) -> "QuestionItem":
        self.option_5 = None

        def add_note(msg: str) -> None:
            self.question_issue_flagged = True
            self.issue_notes = ((self.issue_notes or "") + f" | {msg}").strip(" |")

        self.question = _clean_text_blocks(self.question, flag_cb=add_note)

        for idx in range(1, 5):
            opt_val = getattr(self, f"option_{idx}")
            if opt_val is None or str(opt_val).strip() == "":
                setattr(self, f"option_{idx}", "[Missing option]")
                add_note(f"option_{idx} was empty and marked.")
            else:
                setattr(self, f"option_{idx}", _clean_text_blocks(str(opt_val), flag_cb=add_note))

        # Auto-flag truncated or padded options (incl. synthetic [Missing option] placeholders).
        truncated_or_padded = False
        for idx in range(1, 5):
            opt_val = str(getattr(self, f"option_{idx}"))
            if _is_truncated_or_padded(opt_val):
                truncated_or_padded = True
                break
        if truncated_or_padded:
            add_note("Truncated or padded option; verify against source.")

        meta_markers = (
            "all of the above",
            "none of the above",
            "both a and b",
            "both a & b",
            "a and b above",
        )
        combined_opts = " | ".join(
            [self.option_1.lower(), self.option_2.lower(), self.option_3.lower(), self.option_4.lower()]
        )
        if any(marker in combined_opts for marker in meta_markers):
            add_note("Contains positional/meta option; keep option order fixed.")

        return self


def _is_truncated_or_padded(value: str) -> bool:
    patterns = (
        re.compile(r"\[\.\.\.\]", re.IGNORECASE),
        re.compile(r"\u2026"),
        re.compile(r"\.\.\.\s*$"),
        re.compile(r"\[missing option\]", re.IGNORECASE),
    )
    return any(pattern.search(value) for pattern in patterns)


META_MARKERS = (
    "all of the above",
    "none of the above",
    "both a and b",
    "both a & b",
    "a and b above",
)


def _has_meta_option(q: QuestionItem) -> bool:
    combined = " | ".join(
        [str(getattr(q, f"option_{i}")).lower() for i in range(1, 5)]
    )
    return any(marker in combined for marker in META_MARKERS)


class ClassQuestionCount(BaseModel):
    class_name: str
    count: int


class ConversionMetrics(BaseModel):
    total_questions_processed: int
    questions_per_class: list[ClassQuestionCount]
    total_answer_corrections: int
    total_issues_flagged: int = 0


class ExtractionResponse(BaseModel):
    metrics: ConversionMetrics
    questions: list[QuestionItem]
    audit_summary: list[str]


CORE_RULES = """
1. CLASS & SUBJECT DETECTION:
   - Extract `detected_class` (e.g., SSS_1, SSS_2, JSS_3) and `subject` (e.g., English Language, Yoruba, French, Further Mathematics).
   - Keep separate passages or sections isolated so questions never pull context from the wrong passage.

2. STANDALONE PREPENDING WITHOUT SELF-DUPLICATION:
   - Every question must stand on its own even when shuffled in an LMS, while NEVER repeating the exact same question stem twice (`<question><br><br><question>`).
   - Only prepend `<context><br><br>` when there is a separate reading passage, register passage, poem/stanza, or section rule the question depends on.
   - COMPREHENSION & PROSE PASSAGES (English, Yoruba, French, etc.): Prepend the full passage (preserving Yoruba tone marks `à`, `á`, `è`, `é`, `ẹ`, `ọ`, `ṣ` and French accents `é`, `è`, `ê`, `ç`, `à`, `ù`) + `<br><br>` + the question on every dependent question.
   - REGISTER / CLOZE PASSAGES: Prepend the full passage to every item in the register set, number every gap (`___(21)___`), highlight only the target gap (`<b><u>___(21)___</u></b>`), and state which gap number to answer.
   - POEMS & STANZAS: Use `<br>` for line breaks and `<br><br>` between stanzas, prepending the poem/stanza to every dependent question.

3. CLEAN MATH, HTML & VETTING:
   - Use clean UTF-8 math/science symbols or valid HTML tags (`<sup>2</sup>`, `<sup>5</sup>`, `<sub>1</sub>`, `<b>`, `<i>`, `<u>`, `<p>`, `<table>`) with SINGLE QUOTES ('...') for attributes. Never emit invalid entities like `&sup5;` or tokens like `6sup5;`.
   - Flag OCR typos, wrong gap numbers, missing blanks, garbled diacritics, or ambiguous items in `question_issue_flagged` and `issue_notes`, reporting only the exact token or fragment replaced (for example `replaced garbled gap with '____'`), not surrounding sentence prose.
   - Never silently invent missing letters for cut-off choices; if an option carries a truncation marker (`[...]`, `…`, trailing `...`) or is a synthetic placeholder such as `[Missing option]`, leave it as-is and flag `question_issue_flagged` with a concise `issue_notes`.

4. ACCURATE SOLVING & OPTION E SWAP:
   - Solve each question carefully and set `answear` (`option_1`..`option_4`) to the exact key containing the right answer. If a source key is wrong, set `correction_made = True`, fill `source_indicated_answer` and `correction_reason` (the pipeline writes the correction row into `audit_summary`).
   - If 5 options (A–E) exist and E is correct, swap E into `option_1`..`option_4` and map `answear` accurately. Never emit `option_5`.

5. SOURCE NUMBERING & NO FABRICATION:
   - Extract the original question number (e.g., "41", "46") from the source into `source_question_ref` whenever a numbered item is present.
   - Never fabricate missing rows or invent question numbers to fill gaps; leave `source_question_ref` null when the number cannot be determined from the source.
"""


def _finalize_result(result: ExtractionResponse, source_label: str) -> ExtractionResponse:
    valid_keys = ("option_1", "option_2", "option_3", "option_4")
    corrections = 0
    issues = 0

    class_counts: dict[str, int] = {}
    audit_lines: list[str] = []

    # Summary header: counts grouped by detected_class and subject.
    for q in result.questions:
        cls = q.detected_class or "GENERAL"
        subj = q.subject or "General"
        key = f"{cls} - {subj}"
        class_counts[key] = class_counts.get(key, 0) + 1

    total = len(result.questions)
    audit_lines.append(f"Questions processed: {total}")
    if class_counts:
        audit_lines.append("By class / subject:")
        for key in sorted(class_counts):
            audit_lines.append(f"  {key}: {class_counts[key]}")

    for idx, q in enumerate(result.questions, start=1):
        q.option_5 = None

        # Normalize any invalid answear key.
        if q.answear not in valid_keys:
            q.answear = "option_1"
            q.question_issue_flagged = True
            q.issue_notes = (
                (q.issue_notes or "") + " | Invalid answear key normalized to option_1."
            ).strip(" |")

        if q.correction_made:
            corrections += 1
        if q.question_issue_flagged:
            issues += 1

        # Deterministic Python shuffle (seeded per row), skipping positional/meta-option rows.
        correct_text = getattr(q, q.answear)
        choices = [q.option_1, q.option_2, q.option_3, q.option_4]
        if not _has_meta_option(q):
            rng = random.Random(idx)
            rng.shuffle(choices)
            q.option_1, q.option_2, q.option_3, q.option_4 = choices
            new_idx = choices.index(correct_text)
            q.answear = f"option_{new_idx + 1}"

        # Correction row cites the finalized (post-shuffle) answear key.
        if q.correction_made:
            ref = q.source_question_ref or idx
            final_text = getattr(q, q.answear)
            audit_lines.append(
                f"Row {idx} ({ref}): Corrected from '{q.source_indicated_answer}' to {q.answear} ({final_text}). Reason: {q.correction_reason}"
            )

    # Source numbering-gap telemetry (never invents rows).
    prev: int | None = None
    gap_ranges: list[tuple[int, int]] = []
    for q in result.questions:
        ref = q.source_question_ref
        if not ref:
            continue
        match = re.search(r"\d+", ref)
        if not match:
            continue
        curr = int(match.group(0))
        if prev is not None and curr > prev + 1:
            gap_ranges.append((prev + 1, curr - 1))
        prev = curr

    if gap_ranges:
        gap_text = "; ".join(
            f"{a}–{b}" if a != b else str(a) for a, b in gap_ranges
        )
        audit_lines.append(f"Source numbering skips {gap_text}; {total} items exported.")

    # Rebuild metrics entirely in Python from finalized questions.
    result.metrics.total_questions_processed = total
    result.metrics.questions_per_class = [
        ClassQuestionCount(class_name=key, count=count)
        for key, count in sorted(class_counts.items())
    ]
    result.metrics.total_answer_corrections = corrections
    result.metrics.total_issues_flagged = issues

    # Rebuild audit_summary entirely in Python, then append the provider label.
    result.audit_summary = audit_lines
    result.audit_summary.append(source_label)
    return result


async def parse_questions_with_gemini(extracted_text: str) -> ExtractionResponse:
    gemini_system_prompt = f"""
You are an expert academic document parser, multilingual exam editor (English, Yoruba, French, and STEM), and LMS data extraction specialist.

{CORE_RULES}

    5. CHOICE ORDER (PRESERVE ORIGINAL):
       - Keep options in their original source order (`option_1`..`option_4`) and set `answear` to the exact key containing the correct answer.
       - Do not shuffle options or rebalance the answer distribution; the pipeline shuffles deterministically in Python after parsing.
       - Do not write counts or option keys into `audit_summary`; the pipeline builds it entirely from the finalized rows.
"""

    last_error = None

    for model_name in FALLBACK_MODELS:
        try:
            config = types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=ExtractionResponse,
                max_output_tokens=GEMINI_MAX_OUTPUT_TOKENS,
            )
            if "3.6" not in model_name:
                config.temperature = 0.1

            response = client.models.generate_content(
                model=model_name,
                contents=[gemini_system_prompt, f"Source Text:\n{extracted_text}"],
                config=config,
            )
            if not response.text:
                raise ValueError(f"Empty response text from {model_name}")

            parsed = ExtractionResponse.model_validate_json(response.text)
            return _finalize_result(
                parsed, f"Processed via Gemini ({model_name}) with standalone prepending, deduplication & vetting."
            )

        except APIError as e:
            last_error = e
            print(
                f"[Gemini Fallback] {model_name} APIError (HTTP {getattr(e, 'code', '?')}). Trying next model..."
            )
            continue
        except Exception as e:
            last_error = e
            print(f"[Gemini Error] {model_name} failed ({type(e).__name__}): {e}. Trying next model...")
            continue

    if groq_client:
        groq_system_prompt = f"""
You are an expert academic document parser, multilingual exam editor, and LMS data extraction specialist running in FALLBACK MODE.

{CORE_RULES}

        5. NO SHUFFLING (PRESERVE ORDER):
           - Keep source options in their original order (`option_1`..`option_4`) and set `answear` to the matching slot.
           - Do not write counts or option keys into `audit_summary`; the pipeline builds it entirely from the finalized rows.
           - If fewer than 4 options exist on a valid item, fill missing slots cleanly and set `question_issue_flagged = True`.
"""
        schema_dict = ExtractionResponse.model_json_schema()

        for groq_model in GROQ_FALLBACK_MODELS:
            try:
                print(f"[Groq Fallback] Trying {groq_model}...")
                effort = "medium" if "120b" in groq_model else "low"
                completion = groq_client.chat.completions.create(
                    model=groq_model,
                    messages=[
                        {"role": "system", "content": groq_system_prompt},
                        {"role": "user", "content": f"Source Text:\n{extracted_text}"},
                    ],
                    response_format={
                        "type": "json_schema",
                        "json_schema": {
                            "name": "extraction_response",
                            "strict": False,
                            "schema": schema_dict,
                        },
                    },
                    max_completion_tokens=GROQ_MAX_COMPLETION_TOKENS,
                    reasoning_effort=effort,
                    reasoning_format="hidden",
                    temperature=0.1,
                )
                raw_text = completion.choices[0].message.content or ""
                json_match = re.search(r"\{.*\}", raw_text, re.DOTALL)
                json_str = json_match.group(0) if json_match else raw_text
                parsed = ExtractionResponse.model_validate_json(json_str)
                return _finalize_result(
                    parsed,
                    f"Generated via Groq no-shuffle fallback ({groq_model}); original option order preserved.",
                )
            except Exception as e:
                last_error = e
                print(f"[Groq Fallback] {groq_model} failed: {e}")
                continue

    raise RuntimeError(f"All Gemini and Groq fallback models exhausted. Last error: {last_error}")