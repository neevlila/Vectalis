import logging
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import Settings

logger = logging.getLogger("nexus.ai.rerank")


@dataclass
class RerankResult:
    passages: list[str]
    reranked: bool
    latency_ms: float = 0.0
    prompt_tokens: int | None = None
    scores: list[float] | None = None
    reason: str | None = None


class RerankingService:
    """NVIDIA Nemotron 3.5 Rerank 1B adapter (strictly for post-retrieval reranking)."""

    def __init__(self, settings: Settings, timeout_seconds: float = 8.0) -> None:
        self.settings = settings
        self.timeout_seconds = timeout_seconds

    @property
    def is_enabled(self) -> bool:
        return self.settings.nvidia_configured

    def _extract_rankings(
        self, payload: dict[str, Any], total_passages: int
    ) -> list[tuple[int, float]] | None:
        raw_items = payload.get("rankings") or payload.get("results") or payload.get("data")
        if not isinstance(raw_items, list):
            return None

        parsed: list[tuple[int, float]] = []
        seen: set[int] = set()
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            idx = item.get("index")
            score = item.get("logit", item.get("relevance_score", item.get("score", 0.0)))
            if isinstance(idx, int) and 0 <= idx < total_passages and idx not in seen:
                try:
                    parsed.append((idx, float(score)))
                    seen.add(idx)
                except (TypeError, ValueError):
                    continue
        if not parsed:
            return None
        parsed.sort(key=lambda pair: pair[1], reverse=True)
        return parsed

    async def rerank(
        self,
        query: str,
        passages: list[str],
        top_k: int | None = None,
        images_b64: list[str] | None = None,
    ) -> RerankResult:
        if not passages:
            return RerankResult(passages=[], reranked=False, reason="empty_passages")
        if not self.is_enabled:
            result_passages = passages[:top_k] if top_k else list(passages)
            return RerankResult(passages=result_passages, reranked=False, reason="disabled")

        api_key = self.settings.resolve_nvidia_key(self.settings.NVIDIA_RERANK_API_KEY)
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

        passage_items: list[dict[str, str]] = []
        for idx, text in enumerate(passages[:32]):
            item: dict[str, str] = {"text": text[:2000]}
            if images_b64 and idx < len(images_b64) and images_b64[idx]:
                item["image"] = images_b64[idx]
            passage_items.append(item)

        body = {
            "model": self.settings.NVIDIA_RERANK_MODEL,
            "query": {"text": query[:1000]},
            "passages": passage_items,
        }

        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                resp = await client.post(
                    self.settings.NVIDIA_RERANK_URL,
                    headers=headers,
                    json=body,
                )
            latency_ms = (time.perf_counter() - t0) * 1000

            if resp.status_code == 429:
                return RerankResult(
                    passages=passages[:top_k] if top_k else list(passages),
                    reranked=False,
                    latency_ms=latency_ms,
                    reason="rate_limited",
                )
            if resp.status_code >= 400:
                return RerankResult(
                    passages=passages[:top_k] if top_k else list(passages),
                    reranked=False,
                    latency_ms=latency_ms,
                    reason=f"http_{resp.status_code}",
                )

            data = resp.json()
            if not isinstance(data, dict):
                return RerankResult(
                    passages=passages[:top_k] if top_k else list(passages),
                    reranked=False,
                    latency_ms=latency_ms,
                    reason="invalid_response_type",
                )

            ranked = self._extract_rankings(data, len(passage_items))
            if not ranked:
                return RerankResult(
                    passages=passages[:top_k] if top_k else list(passages),
                    reranked=False,
                    latency_ms=latency_ms,
                    reason="unrecognized_schema",
                )

            ordered = [passages[idx] for idx, _ in ranked]
            scores = [score for _, score in ranked]
            seen_indices = {idx for idx, _ in ranked}
            for idx, p in enumerate(passages):
                if idx not in seen_indices:
                    ordered.append(p)
                    scores.append(0.0)

            usage = data.get("usage") or {}
            p_tokens = usage.get("prompt_tokens")
            limit = top_k if top_k is not None else len(ordered)
            return RerankResult(
                passages=ordered[:limit],
                reranked=True,
                latency_ms=latency_ms,
                prompt_tokens=int(p_tokens) if isinstance(p_tokens, int) else None,
                scores=scores[:limit],
            )
        except (httpx.TimeoutException, httpx.HTTPError, ValueError) as exc:
            latency_ms = (time.perf_counter() - t0) * 1000
            logger.warning("NVIDIA rerank unavailable (%s); degrading gracefully.", type(exc).__name__)
            return RerankResult(
                passages=passages[:top_k] if top_k else list(passages),
                reranked=False,
                latency_ms=latency_ms,
                reason="unavailable",
            )
