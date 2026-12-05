import base64

from app.ai.providers.nvidia_chat_base import call_nvidia_chat_completion
from app.ai.types import ProviderCallOutcome, TaskType
from app.core.config import Settings

ALLOWED_IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp"}
MAX_VISION_IMAGE_BYTES = 5 * 1024 * 1024


class NvidiaSuperVLProvider:
    """Optional NVIDIA Nemotron 3.5 Super VL 120B A12B provider for chart/report screenshot interpretation."""

    provider_id = "nvidia_super_vl"
    supported_tasks: list[TaskType] = ["visual_interpretation"]

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model_name = settings.NVIDIA_SUPER_VL_MODEL

    def is_available(self) -> bool:
        return self.settings.nvidia_super_vl_configured

    async def interpret_chart_image(
        self, image_bytes: bytes, mime_type: str, question: str
    ) -> ProviderCallOutcome:
        if not self.is_available():
            return ProviderCallOutcome(
                provider=self.provider_id, model=self.model_name, success=False, latency_ms=0.0, error_type="disabled"
            )
        if mime_type not in ALLOWED_IMAGE_MIMES:
            return ProviderCallOutcome(
                provider=self.provider_id, model=self.model_name, success=False, latency_ms=0.0, error_type="unsupported_mime"
            )
        if not image_bytes or len(image_bytes) > MAX_VISION_IMAGE_BYTES:
            return ProviderCallOutcome(
                provider=self.provider_id, model=self.model_name, success=False, latency_ms=0.0, error_type="invalid_size"
            )

        b64 = base64.b64encode(image_bytes).decode("ascii")
        data_uri = f"data:{mime_type};base64,{b64}"
        messages = [
            {
                "role": "system",
                "content": (
                    "You are a Business Intelligence visual analyst. Describe only trends, labels, values, and anomalies "
                    "visibly shown in the chart or report screenshot. Distinguish correlation from causation."
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": question[:1000]},
                    {"type": "image_url", "image_url": {"url": data_uri}},
                ],
            },
        ]
        return await call_nvidia_chat_completion(
            provider_id=self.provider_id,
            url=self.settings.NVIDIA_SUPER_VL_URL,
            api_key=self.settings.resolve_nvidia_key(self.settings.NVIDIA_SUPER_VL_API_KEY),
            model=self.model_name,
            messages=messages,
            temperature=0.2,
            max_tokens=1024,
            timeout_seconds=35.0,
        )
