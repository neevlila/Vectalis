import logging
import time
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel

from app.ai.types import (
    ConversationalActionSchema,
    ProviderCallOutcome,
    StructuredDashboardPlan,
    TaskType,
)
from app.core.config import Settings

logger = logging.getLogger("nexus.ai.gemini")
TModel = TypeVar("TModel", bound=BaseModel)


class GeminiProvider:
    """Primary generative AI provider using Google Gemini structured JSON outputs."""

    provider_id = "gemini"
    supported_tasks: list[TaskType] = [
        "dashboard_plan",
        "conversational_analytics",
        "reasoning_benchmark",
    ]

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model_name = settings.GEMINI_MODEL

    def is_available(self) -> bool:
        return self.settings.gemini_configured

    def _run_structured(
        self, system_prompt: str, user_prompt: str, schema_cls: type[TModel]
    ) -> ProviderCallOutcome:
        if not self.is_available():
            return ProviderCallOutcome(
                provider=self.provider_id,
                model=self.model_name,
                success=False,
                latency_ms=0.0,
                error_type="not_configured",
            )

        client = genai.Client(api_key=self.settings.GEMINI_API_KEY.strip())
        t0 = time.perf_counter()
        last_err = "unknown_error"

        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=self.model_name,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_prompt,
                        response_mime_type="application/json",
                        response_schema=schema_cls,
                        temperature=0.2,
                        max_output_tokens=4096,
                        http_options=types.HttpOptions(timeout=25000),
                    ),
                )
                parsed = schema_cls.model_validate_json(response.text or "")
                usage = getattr(response, "usage_metadata", None)
                p_tok = getattr(usage, "prompt_token_count", None) if usage else None
                c_tok = getattr(usage, "candidates_token_count", None) if usage else None
                return ProviderCallOutcome(
                    provider=self.provider_id,
                    model=self.model_name,
                    success=True,
                    latency_ms=(time.perf_counter() - t0) * 1000,
                    prompt_tokens=int(p_tok) if isinstance(p_tok, int) else None,
                    completion_tokens=int(c_tok) if isinstance(c_tok, int) else None,
                    data=parsed,
                )
            except Exception as exc:
                last_err = type(exc).__name__
                logger.warning("Gemini attempt %d failed (%s)", attempt + 1, last_err)
                time.sleep(0.5 * (attempt + 1))

        return ProviderCallOutcome(
            provider=self.provider_id,
            model=self.model_name,
            success=False,
            latency_ms=(time.perf_counter() - t0) * 1000,
            error_type=last_err,
        )

    async def plan_dashboard(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome:
        return self._run_structured(system_prompt, user_prompt, StructuredDashboardPlan)

    async def answer_or_edit(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome:
        return self._run_structured(system_prompt, user_prompt, ConversationalActionSchema)
