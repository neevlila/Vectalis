import json

from app.ai.providers.nvidia_chat_base import call_nvidia_chat_completion
from app.ai.types import (
    ConversationalActionSchema,
    ProviderCallOutcome,
    StructuredDashboardPlan,
    TaskType,
)
from app.core.config import Settings


class NvidiaBoltProvider:
    """NVIDIA Nemotron 3.5 Bolt E4B provider for conversational analytics and dashboard planning."""

    provider_id = "nvidia_bolt"
    supported_tasks: list[TaskType] = [
        "dashboard_plan",
        "conversational_analytics",
        "reasoning_benchmark",
    ]

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model_name = settings.NVIDIA_BOLT_MODEL

    def is_available(self) -> bool:
        return self.settings.nvidia_bolt_configured

    async def plan_dashboard(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome:
        if not self.is_available():
            return ProviderCallOutcome(
                provider=self.provider_id, model=self.model_name, success=False, latency_ms=0.0, error_type="disabled"
            )
        schema_hint = json.dumps(StructuredDashboardPlan.model_json_schema(), indent=None)
        messages = [
            {
                "role": "system",
                "content": f"{system_prompt}\nReturn ONLY valid JSON matching this schema:\n{schema_hint}",
            },
            {"role": "user", "content": user_prompt},
        ]
        return await call_nvidia_chat_completion(
            provider_id=self.provider_id,
            url=self.settings.NVIDIA_BOLT_URL,
            api_key=self.settings.resolve_nvidia_key(self.settings.NVIDIA_BOLT_API_KEY),
            model=self.model_name,
            messages=messages,
            temperature=0.2,
            max_tokens=2048,
            schema_cls=StructuredDashboardPlan,
        )

    async def answer_or_edit(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome:
        if not self.is_available():
            return ProviderCallOutcome(
                provider=self.provider_id, model=self.model_name, success=False, latency_ms=0.0, error_type="disabled"
            )
        schema_hint = json.dumps(ConversationalActionSchema.model_json_schema(), indent=None)
        messages = [
            {
                "role": "system",
                "content": f"{system_prompt}\nReturn ONLY valid JSON matching this schema:\n{schema_hint}",
            },
            {"role": "user", "content": user_prompt},
        ]
        return await call_nvidia_chat_completion(
            provider_id=self.provider_id,
            url=self.settings.NVIDIA_BOLT_URL,
            api_key=self.settings.resolve_nvidia_key(self.settings.NVIDIA_BOLT_API_KEY),
            model=self.model_name,
            messages=messages,
            temperature=0.2,
            max_tokens=1536,
            schema_cls=ConversationalActionSchema,
        )
