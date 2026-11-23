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


async def parse_questions_with_gemini(extracted_text: str) -> ExtractionResponse:
    system_prompt = """
    You are an expert academic document parser, mathematical engine, and LMS data extraction specialist.
    
1. CLASS GROUPING: Extract all objective questions, options, and detected class/level tags (e.g. SSS_1, SSS_2, JSS_3).
2. ACCURATE SOLVING & VERIFICATION: You MUST read and solve every question carefully. Determine which option contains the factually correct answer and set `answear` EXACTLY to that option key.
3. CHOICE SHUFFLING & BALANCED DISTRIBUTION:
  - Do NOT place the correct answer in the same option position (e.g., option_2) repeatedly.
  - Randomize and evenly distribute correct answers across `option_1`, `option_2`, `option_3`, and `option_4` (~25% allocation each).
  - FINAL KEY CHECK: After placing the options, re-read the exact text of `option_1`, `option_2`, `option_3`, and `option_4` and verify that `answear` points to the exact key whose text is the true answer (e.g., if the true answer is "40" and "40" is in `option_2`, `answear` MUST be `"option_2"`).
4. ANSWER CORRECTION AUDIT: If the source text indicated an answer key (e.g. "Ans: B"), compare it against your verified solution. If the source key was wrong, set `answear` to the true winning option key, set `correction_made` to True, and add a detailed entry in `audit_summary`.
5. OPTION E SWAP ALGORITHM: If 5 choices (A-E) exist and Option E is correct, swap Option E into option_1..option_4 and assign `answear` accordingly. Never output an option_5 column.
6. CONTEXT PREPENDING & LINE BREAKS: 
  - ALWAYS prepend shared reading passages AND section headers/instructions (e.g., "Choose the correct imparfait tense:", "Choose the opposite word of the underlined word:", "Fill in the gaps with the possessive adjective:") with <br><br> to EVERY individual question under that section, so every question is self-contained when shuffled.
  - Ensure EVERY question in a numbered passage range (e.g., Questions 1 to 5) includes the full passage prepended with <br><br>.
  - Use <br> for stanzas in poems.
7. UTF-8 FLATTENING: Convert math formulas into clean UTF-8 characters (x², α, β, √, θ, H₂O, x₁, ₀₁₂₃₄₅₆₇₈₉, ⁰¹²³⁴⁵⁶⁷⁸⁹).
8. HTML TABLES & NATIVE HTML TAGS: 
  - Convert any grid, schedule, or tabular data into an inline HTML table (e.g., <table border='1' cellpadding='5' style='border-collapse:collapse;'>...</table>).
  - Use standard HTML tags (<b>, <i>, <u>, <sub>, <sup>, <code>, <ol>, <ul>, <mark>) wherever appropriate for clean presentation.
  - CRITICAL: Always use SINGLE QUOTES ('...') for any internal HTML attributes.
9. INCOMPLETE OR CORRUPTED OPTIONS HANDLING:
  - Never output '...' anywhere in `option_1..option_4` or blank strings inside ANY option (replace any truncated options like 'la ... femme' with a complete, grammatically valid option, and clean OCR ellipsis artifacts like 'Chioma a ... fini' -> 'Chioma aura fini').
  - If an option list has fewer than 4 choices, reconstruct clean, grammatically valid distractors and log the repair in `audit_summary`.
  - If an item is an open gap-fill with no options listed, synthesize 1 unambiguously correct answer (completing the sentence cleanly if the blank is at the end) and 3 clearly incorrect distractors, and log the synthesized options in `audit_summary`.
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
        schema_json = json.dumps(ExtractionResponse.model_json_schema())
        groq_system_prompt = (
            f"{system_prompt}\n\n"
            "DETERMINISTIC SLOT ALIGNMENT: For each question, finalize option_1, option_2, option_3, and "
            "option_4 first, identify which exact option string is factually correct, and set `answear` to the "
            "exact key ('option_1', 'option_2', 'option_3', or 'option_4') holding that string.\n"
            "CRITICAL JSON OUTPUT REQUIREMENT: Output ONLY a raw, valid JSON object with no markdown fences "
            "or commentary, strictly conforming to this JSON Schema:\n"
            f"{schema_json}"
        )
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
                    max_completion_tokens=32768,
                    reasoning_effort=effort,
                    temperature=0.2,
                )
                raw_text = completion.choices[0].message.content or ""
                json_match = re.search(r"\{.*\}", raw_text, re.DOTALL)
                if not json_match:
                    raise ValueError("No JSON object found in Groq response")
                return ExtractionResponse.model_validate_json(json_match.group(0))
            except Exception as e:
                last_error = e
                print(f"[Groq Fallback] {groq_model} failed: {e}")
                continue

    raise RuntimeError(f"All Gemini and Groq fallback models exhausted. Last error: {last_error}")