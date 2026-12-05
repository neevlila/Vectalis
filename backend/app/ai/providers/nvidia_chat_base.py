import asyncio
import json
import logging
import re
import time
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel

from app.ai.types import ProviderCallOutcome

logger = logging.getLogger("nexus.ai.nvidia_chat")
TModel = TypeVar("TModel", bound=BaseModel)


def extract_json_object(raw_text: str) -> str:
    """Extract JSON payload cleanly even if wrapped in markdown fences or thinking tags."""
    cleaned = re.sub(r"<think>.*?</think>", "", raw_text, flags=re.DOTALL).strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, flags=re.DOTALL)
    if fence_match:
        return fence_match.group(1)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        return cleaned[start : end + 1]
    return cleaned


async def call_nvidia_chat_completion(
    *,
    provider_id: str,
    url: str,
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    temperature: float = 0.2,
    max_tokens: int = 2048,
    timeout_seconds: float = 25.0,
    max_retries: int = 2,
    schema_cls: type[TModel] | None = None,
    extra_payload: dict[str, Any] | None = None,
) -> ProviderCallOutcome:
    """Shared async client for NVIDIA chat-completion endpoints with retries, timeout, and validation."""
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    body: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "top_p": 0.95,
        "max_tokens": max_tokens,
        "stream": False,
    }
    if extra_payload:
        body.update(extra_payload)

    t0 = time.perf_counter()
    last_err = "unknown_error"

    for attempt in range(max_retries):
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds) as client:
                resp = await client.post(url, headers=headers, json=body)

            if resp.status_code == 429:
                last_err = "rate_limited"
                await asyncio.sleep(0.6 * (attempt + 1))
                continue
            if resp.status_code >= 500:
                last_err = f"http_{resp.status_code}"
                await asyncio.sleep(0.5 * (attempt + 1))
                continue
            if resp.status_code >= 400:
                return ProviderCallOutcome(
                    provider=provider_id,
                    model=model,
                    success=False,
                    latency_ms=(time.perf_counter() - t0) * 1000,
                    error_type=f"http_{resp.status_code}",
                )

            payload = resp.json()
            choices = payload.get("choices")
            if not isinstance(choices, list) or not choices:
                last_err = "empty_choices"
                continue
            raw_content = choices[0].get("message", {}).get("content", "")
            if not isinstance(raw_content, str) or not raw_content.strip():
                last_err = "empty_content"
                continue

            usage = payload.get("usage") or {}
            p_tok = usage.get("prompt_tokens")
            c_tok = usage.get("completion_tokens")

            parsed_data: Any = raw_content.strip()
            if schema_cls is not None:
                json_str = extract_json_object(raw_content)
                parsed_data = schema_cls.model_validate_json(json_str)

            return ProviderCallOutcome(
                provider=provider_id,
                model=model,
                success=True,
                latency_ms=(time.perf_counter() - t0) * 1000,
                prompt_tokens=int(p_tok) if isinstance(p_tok, int) else None,
                completion_tokens=int(c_tok) if isinstance(c_tok, int) else None,
                data=parsed_data,
            )
        except httpx.TimeoutException:
            last_err = "timeout"
            await asyncio.sleep(0.4 * (attempt + 1))
        except (httpx.HTTPError, ValueError, json.JSONDecodeError) as exc:
            last_err = type(exc).__name__
            logger.warning("%s attempt %d failed (%s)", provider_id, attempt + 1, last_err)

    return ProviderCallOutcome(
        provider=provider_id,
        model=model,
        success=False,
        latency_ms=(time.perf_counter() - t0) * 1000,
        error_type=last_err,
    )
