import base64
import logging
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.core.config import Settings

logger = logging.getLogger("nexus.ai.document_parser")

ALLOWED_DOC_MIMES = {"image/png", "image/jpeg", "image/webp"}
MAX_DOC_IMAGE_BYTES = 5 * 1024 * 1024


@dataclass
class ParsedDocumentResult:
    extracted_markdown: str
    tables_detected: int = 0
    model: str = ""
    used_provider: bool = False
    latency_ms: float = 0.0
    reason: str | None = None
    warnings: list[str] = field(default_factory=list)


class DocumentParserService:
    """Optional NVIDIA Nemotron 3.5 Parse adapter for document-image & PDF table extraction."""

    def __init__(self, settings: Settings, timeout_seconds: float = 30.0) -> None:
        self.settings = settings
        self.timeout_seconds = timeout_seconds

    @property
    def is_enabled(self) -> bool:
        return self.settings.nvidia_parse_configured

    async def parse_document_image(
        self, image_bytes: bytes, mime_type: str, instruction: str = "Extract all tables and structured key-value metrics as clean Markdown."
    ) -> ParsedDocumentResult:
        if not self.is_enabled:
            return ParsedDocumentResult(
                extracted_markdown="",
                used_provider=False,
                reason="disabled",
                warnings=["Nemotron 3.5 Parse is disabled (NVIDIA_PARSE_ENABLED=false)."],
            )
        if mime_type not in ALLOWED_DOC_MIMES:
            return ParsedDocumentResult(
                extracted_markdown="",
                used_provider=False,
                reason="unsupported_mime",
                warnings=[f"Unsupported document image type '{mime_type}'. Allowed: PNG, JPEG, WEBP."],
            )
        if not image_bytes or len(image_bytes) > MAX_DOC_IMAGE_BYTES:
            return ParsedDocumentResult(
                extracted_markdown="",
                used_provider=False,
                reason="invalid_size",
                warnings=["Document image must be non-empty and under 5 MB."],
            )

        b64 = base64.b64encode(image_bytes).decode("ascii")
        data_uri = f"data:{mime_type};base64,{b64}"
        api_key = self.settings.resolve_nvidia_key(self.settings.NVIDIA_PARSE_API_KEY)
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        payload: dict[str, Any] = {
            "model": self.settings.NVIDIA_PARSE_MODEL,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": instruction[:800]},
                        {"type": "image_url", "image_url": {"url": data_uri}},
                    ],
                }
            ],
            "max_tokens": 2048,
            "temperature": 0.1,
            "stream": False,
        }

        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                resp = await client.post(self.settings.NVIDIA_PARSE_URL, headers=headers, json=payload)
            latency_ms = (time.perf_counter() - t0) * 1000
            if resp.status_code >= 400:
                return ParsedDocumentResult(
                    extracted_markdown="",
                    model=self.settings.NVIDIA_PARSE_MODEL,
                    used_provider=False,
                    latency_ms=latency_ms,
                    reason=f"http_{resp.status_code}",
                )
            body = resp.json()
            content = (
                body.get("choices", [{}])[0]
                .get("message", {})
                .get("content", "")
            )
            if not isinstance(content, str) or not content.strip():
                return ParsedDocumentResult(
                    extracted_markdown="",
                    model=self.settings.NVIDIA_PARSE_MODEL,
                    used_provider=False,
                    latency_ms=latency_ms,
                    reason="empty_response",
                )
            table_count = content.count("\n|---")
            return ParsedDocumentResult(
                extracted_markdown=content.strip(),
                tables_detected=table_count,
                model=self.settings.NVIDIA_PARSE_MODEL,
                used_provider=True,
                latency_ms=latency_ms,
            )
        except (httpx.TimeoutException, httpx.HTTPError, ValueError) as exc:
            latency_ms = (time.perf_counter() - t0) * 1000
            logger.warning("Nemotron Parse unavailable (%s)", type(exc).__name__)
            return ParsedDocumentResult(
                extracted_markdown="",
                model=self.settings.NVIDIA_PARSE_MODEL,
                used_provider=False,
                latency_ms=latency_ms,
                reason="unavailable",
            )
