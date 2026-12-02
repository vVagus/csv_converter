import json
import os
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

# Stay comfortably inside foreground output token limits (thinking + JSON output share budget on Gemini 3)
GEMINI_MAX_OUTPUT_TOKENS = 32768
GROQ_MAX_COMPLETION_TOKENS = 24576


class QuestionItem(BaseModel):
    detected_class: str = Field(description="Class tag e.g. SSS_1, SSS_2, JSS_3")
    subject: str | None = Field(default=None, description="Detected subject e.g. English Language, Yoruba, French")
    question: str = Field(
        description="Complete standalone HTML question including prepended passage/poem/register context and instruction."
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
        description="True if the source question had a typo, OCR error, missing blank, broken grammar/diacritic, or ambiguity.",
    )
    issue_notes: str | None = Field(
        default=None,
        description="Concise note on any source defect found and how it was cleaned or verified.",
    )

    @model_validator(mode="after")
    def sanitize_item(self) -> "QuestionItem":
        # Never expose an option_5 column in final serialized output
        self.option_5 = None

        # Guard against blank/null option strings
        for idx in range(1, 5):
            val = getattr(self, f"option_{idx}")
            if val is None or str(val).strip() == "":
                setattr(self, f"option_{idx}", "[Missing option]")
                self.question_issue_flagged = True
                self.issue_notes = (
                    (self.issue_notes or "") + f" | option_{idx} was empty and marked."
                ).strip(" |")

        # Flag positional/meta choices so shuffling doesn't break meaning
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
            self.question_issue_flagged = True
            self.issue_notes = (
                (self.issue_notes or "")
                + " | Contains positional/meta option; keep option order fixed."
            ).strip(" |")

        return self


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


CORE_EXTRACTION_RULES = """
1. CLASS & SUBJECT DETECTION:
   - Extract `detected_class` (e.g., SSS_1, SSS_2, JSS_3) and `subject` (e.g., English Language, Yoruba, French).
   - Never bleed Passage A into questions belonging to Passage B.

2. MANDATORY STANDALONE PREPENDING (ALL SUBJECTS, INCLUDING YORUBA & FRENCH):
   - Every question row MUST be 100% self-contained even if questions are shuffled randomly in an LMS.
   - COMPREHENSION & PROSE PASSAGES: Prepend the FULL passage (with exact Yoruba tone marks `à`, `á`, `è`, `é`, `ẹ`, `ọ`, `ṣ` and French accents `é`, `è`, `ê`, `ç`, `à`, `ù`) + `<br><br>` + the question/instruction on EVERY question tied to that passage.
   - REGISTER / CLOZE PASSAGES: Prepend the FULL passage on EVERY register item, number every blank (`___(21)___`, `___(22)___`, ...), highlight ONLY the target blank for that row (`<b><u>___(21)___</u></b>`), and state which gap number to answer.
   - POEMS & STANZAS: Keep line breaks as `<br>` and stanza breaks as `<br><br>`, and prepend the relevant poem/stanza to every poem question.
   - EXPLICIT TASK RULE: Include the exact rule (opposite, nearest in meaning, completion, register gap, stress, sound/phonetics, grammar/tense/conjugation, translation, etc.) inside `question`.

3. QUESTION VETTING & DEFECT CHECKING:
   - Check every item for OCR/typing typos, wrong gap numbers (e.g., `71` instead of `21`), missing blanks (`____`), garbled diacritics, or ambiguous phrasing.
   - Clean obvious OCR/formatting errors while preserving intended meaning, set `question_issue_flagged = True`, and record a concise explanation in `issue_notes` and `audit_summary`.
   - Set `standalone_verified = True` only when the row has full context and clear instructions.

4. SOLVING & ANSWER KEY VERIFICATION:
   - Solve each item carefully and set `answear` to the exact key (`option_1`..`option_4`) holding the factually correct option.
   - For emphatic stress, contrast the capitalized/bolded word; for sounds/phonetics, match pronunciation rather than spelling lookalikes.
   - If the source key is wrong, set `correction_made = True`, populate `source_indicated_answer` and `correction_reason`, and log it in `audit_summary`.

5. OPTION E SWAP & POSITIONAL OPTIONS:
   - If 5 options (A-E) exist and E is correct, swap E into `option_1`..`option_4` and map `answear` accurately. Never emit `option_5`.
   - Do NOT shuffle options if choices include positional/meta items like "All of the above", "None of the above", or "Both A and B".

6. TOKEN BUDGET & HTML FORMATTING:
   - Keep instructions, `issue_notes`, and `audit_summary` crisp and concise so verbose passages fit comfortably inside the output token limit without truncation.
   - Use `<br><br>` between passage/instruction and question, `<br>` for lines/stanzas, clean UTF-8 math/science symbols, and SINGLE QUOTES ('...') on any HTML attributes.
"""


def _finalize_result(result: ExtractionResponse, source_label: str) -> ExtractionResponse:
    valid_keys = ("option_1", "option_2", "option_3", "option_4")
    corrections = 0
    issues = 0

    for q in result.questions:
        q.option_5 = None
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

    result.metrics.total_questions_processed = len(result.questions)
    result.metrics.total_answer_corrections = corrections
    result.metrics.total_issues_flagged = issues
    result.audit_summary.append(source_label)
    return result


async def parse_questions_with_gemini(extracted_text: str) -> ExtractionResponse:
    gemini_system_prompt = f"""
You are an expert academic document parser, multilingual exam editor (English, Yoruba, French, and STEM), and LMS data extraction specialist.

{CORE_EXTRACTION_RULES}

7. CHOICE SHUFFLING & BALANCED DISTRIBUTION:
   - Randomize option order across rows (except rows with positional/meta options) so correct answers are distributed roughly evenly across `option_1`, `option_2`, `option_3`, and `option_4` (~25% each).
   - Verify after shuffling that `answear` points to the exact slot of the correct answer.
"""

    last_error = None

    for model_name in FALLBACK_MODELS:
        try:
            # Note: On Gemini 3 models, thinking tokens + output tokens share max_output_tokens,
            # and custom temperature values below default may be ignored or affect reasoning on 3.6 Flash.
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
                parsed, f"Processed via Gemini ({model_name}) with standalone & issue vetting."
            )

        except APIError as e:
            last_error = e
            if e.code in (429, 503):
                print(f"[Gemini Fallback] {model_name} unavailable (HTTP {e.code}). Trying next model...")
                continue
            raise e
        except Exception as e:
            last_error = e
            print(f"[Gemini Error] {model_name} failed ({type(e).__name__}): {e}. Trying next model...")
            continue

    if groq_client:
        groq_system_prompt = f"""
You are an expert academic document parser, multilingual exam editor, and LMS data extraction specialist running in FALLBACK MODE.

{CORE_EXTRACTION_RULES}

7. NO SHUFFLING (PRESERVE ORDER):
   - Keep source options in their original order (`option_1`..`option_4`) and set `answear` to the matching slot.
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