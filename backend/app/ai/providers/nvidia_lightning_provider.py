import json

from app.ai.providers.nvidia_chat_base import call_nvidia_chat_completion
from app.ai.types import ProviderCallOutcome, StructuredDashboardPlan, TaskType
from app.core.config import Settings


class NvidiaLightningProvider:
    """NVIDIA Nemotron 3.5 Lightning 30B A3B provider reserved for multi-step reasoning benchmarks."""

    provider_id = "nvidia_lightning"
    supported_tasks: list[TaskType] = ["reasoning_benchmark"]

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model_name = settings.NVIDIA_LIGHTNING_MODEL

    def is_available(self) -> bool:
        return self.settings.nvidia_lightning_configured

    async def benchmark_plan(self, system_prompt: str, user_prompt: str) -> ProviderCallOutcome:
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
            url=self.settings.NVIDIA_LIGHTNING_URL,
            api_key=self.settings.resolve_nvidia_key(self.settings.NVIDIA_LIGHTNING_API_KEY),
            model=self.model_name,
            messages=messages,
            temperature=0.4,
            max_tokens=4096,
            timeout_seconds=35.0,
            schema_cls=StructuredDashboardPlan,
            extra_payload={
                "chat_template_kwargs": {"enable_thinking": True},
                "reasoning_budget": 2048,
            },
        )
