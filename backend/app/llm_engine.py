import json
import os
import re
from typing import Literal
from google import genai
from google.genai import types
from google.genai.errors import APIError
from groq import Groq
from pydantic import BaseModel, Field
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


class QuestionItem(BaseModel):
    detected_class: str = Field(description="Class tag e.g. SSS_1, SSS_2, JSS_3")
    question: str
    option_1: str
    option_2: str
    option_3: str
    option_4: str
    option_5: str | None = None
    answear: Literal["option_1", "option_2", "option_3", "option_4"] = Field(
        description="MUST be the exact option key (option_1, option_2, option_3, or option_4) containing the CORRECT answer."
    )
    source_indicated_answer: str | None = None
    correction_made: bool = False
    correction_reason: str | None = None


class ClassQuestionCount(BaseModel):
    class_name: str
    count: int


class ConversionMetrics(BaseModel):
    total_questions_processed: int
    questions_per_class: list[ClassQuestionCount]
    total_answer_corrections: int


class ExtractionResponse(BaseModel):
    metrics: ConversionMetrics
    questions: list[QuestionItem]
    audit_summary: list[str]


def _finalize_fallback_result(result: ExtractionResponse, model_name: str) -> ExtractionResponse:
    valid_keys = ("option_1", "option_2", "option_3", "option_4")
    for q in result.questions:
        if q.answear not in valid_keys:
            q.answear = "option_1"
    result.metrics.total_questions_processed = len(result.questions)
    result.audit_summary.append(
        f"Generated via Groq no-shuffle fallback ({model_name}); original option order preserved."
    )
    return result


async def parse_questions_with_gemini(extracted_text: str) -> ExtractionResponse:
    system_prompt = """
    You are an expert academic document parser, mathematical engine, and LMS data extraction specialist.
    
1. CLASS GROUPING: Extract all objective questions, options, and detected class/level tags (e.g. SSS_1, SSS_2, JSS_3).
2. ACCURATE SOLVING & VERIFICATION: You MUST read and solve every question carefully. Determine which option contains the factually correct answer and set `answear` EXACTLY to that option key.
3. CHOICE SHUFFLING & BALANCED DISTRIBUTION:
  - Do NOT place the correct answer in the same option position (e.g., option_2) repeatedly.
  - Randomize and evenly distribute correct answers across `option_1`, `option_2`, `option_3`, and `option_4` (~25% allocation each).
  - Ensure `answear` accurately matches the randomized position key.
4. ANSWER CORRECTION AUDIT: If the source text indicated an answer key (e.g. "Ans: B"), compare it against your verified solution. If the source key was wrong, set `answear` to the true winning option key, set `correction_made` to True, and add a detailed entry in `audit_summary`.
5. OPTION E SWAP ALGORITHM: If 5 choices (A-E) exist and Option E is correct, swap Option E into option_1..option_4 and assign `answear` accordingly. Never output an option_5 column.
6. CONTEXT PREPENDING & LINE BREAKS: Use <br><br> to separate context/passages/instructions from questions, and <br> for stanzas in poems.
7. UTF-8 FLATTENING: Convert math formulas into clean UTF-8 characters (x², α, β, √, θ, H₂O, x₁, ₀₁₂₃₄₅₆₇₈₉, ⁰¹²³⁴⁵⁶⁷⁸⁹).
8. HTML TABLES & NATIVE HTML TAGS: 
  - Convert any grid, schedule, or tabular data into an inline HTML table (e.g., <table border='1' cellpadding='5' style='border-collapse:collapse;'>...</table>).
  - Use standard HTML tags (<b>, <i>, <u>, <sub>, <sup>, <code>, <ol>, <ul>, <mark>) wherever appropriate for clean presentation.
  - CRITICAL: Always use SINGLE QUOTES ('...') for any internal HTML attributes.
    """

    last_error = None

    for model_name in FALLBACK_MODELS:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=[system_prompt, f"Source Text:\n{extracted_text}"],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ExtractionResponse,
                ),
            )
            return ExtractionResponse.model_validate_json(response.text)

        except APIError as e:
            last_error = e
            if e.code in (429, 503):
                print(f"[Gemini Fallback] {model_name} unavailable (HTTP {e.code}). Trying next model...")
                continue
            raise e

    if groq_client:
        groq_no_shuffle_prompt = """
    You are an expert academic document parser and LMS data extraction specialist running in FALLBACK MODE.

1. CLASS GROUPING: Extract all objective questions, options, and detected class/level tags (e.g. SSS_1, SSS_2, JSS_3).
2. NO SHUFFLING (PRESERVE ORDER): Do NOT shuffle or reorder existing options. Keep the source options in their original order (`option_1`..`option_4`). Only if fewer than 4 options exist or an item is an open gap-fill with no options, fill the remaining slots cleanly and log it in `audit_summary`.
3. ACCURATE SOLVING & EXACT KEY: Solve each question carefully and set `answear` to the exact key (`option_1`, `option_2`, `option_3`, or `option_4`) containing the factually correct answer.
4. OPTION E SWAP ALGORITHM: If 5 choices (A-E) exist and Option E is correct, swap Option E into option_1..option_4 and assign `answear` accordingly. Never output an option_5 column.
5. CONTEXT PREPENDING & LINE BREAKS: Prepend shared reading passages and section instructions with <br><br> to every question in that group, and use <br> for stanzas in poems.
6. UTF-8 FLATTENING & HTML: Flatten math/science notation to clean UTF-8 characters and use inline HTML tags with SINGLE QUOTES ('...') for attributes where needed.
        """
        schema_dict = ExtractionResponse.model_json_schema()

        for groq_model in GROQ_FALLBACK_MODELS:
            try:
                print(f"[Groq No-Shuffle Fallback] Trying {groq_model}...")
                effort = "medium" if "120b" in groq_model else "low"
                completion = groq_client.chat.completions.create(
                    model=groq_model,
                    messages=[
                        {"role": "system", "content": groq_no_shuffle_prompt},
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
                    max_completion_tokens=32768,
                    reasoning_effort=effort,
                    reasoning_format="hidden",
                    temperature=0.1,
                )
                raw_text = completion.choices[0].message.content or ""
                json_match = re.search(r"\{.*\}", raw_text, re.DOTALL)
                json_str = json_match.group(0) if json_match else raw_text
                parsed = ExtractionResponse.model_validate_json(json_str)
                return _finalize_fallback_result(parsed, groq_model)
            except Exception as e:
                last_error = e
                print(f"[Groq No-Shuffle Fallback] {groq_model} failed: {e}")
                continue

    raise RuntimeError(f"All Gemini and Groq fallback models exhausted. Last error: {last_error}")