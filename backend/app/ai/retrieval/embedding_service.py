import logging
import time
from dataclasses import dataclass
from typing import Any

import httpx
import numpy as np

from app.core.config import Settings

logger = logging.getLogger("nexus.ai.embed")


@dataclass
class EmbeddingRetrievalResult:
    passages: list[str]
    embedded: bool
    latency_ms: float = 0.0
    prompt_tokens: int | None = None
    reason: str | None = None


class EmbeddingService:
    """Semantic retrieval adapter for NVIDIA Nemotron 3.5 Embed 1B (never used for text generation)."""

    def __init__(self, settings: Settings, timeout_seconds: float = 10.0) -> None:
        self.settings = settings
        self.timeout_seconds = timeout_seconds

    @property
    def is_enabled(self) -> bool:
        return self.settings.nvidia_embed_configured

    async def _embed_texts(
        self, texts: list[str], input_type: str
    ) -> tuple[list[list[float]] | None, int | None, str | None]:
        api_key = self.settings.resolve_nvidia_key(self.settings.NVIDIA_EMBED_API_KEY)
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        payload = {
            "model": self.settings.NVIDIA_EMBED_MODEL,
            "input": [t[:1500] for t in texts],
            "encoding_format": "float",
            "modality": "text",
            "input_type": input_type,
            "truncate": "END",
        }
        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                resp = await client.post(self.settings.NVIDIA_EMBED_URL, headers=headers, json=payload)
            if resp.status_code == 429:
                return None, None, "rate_limited"
            if resp.status_code >= 400:
                return None, None, f"http_{resp.status_code}"
            body: dict[str, Any] = resp.json()
            data = body.get("data")
            if not isinstance(data, list) or len(data) != len(texts):
                return None, None, "invalid_schema"
            ordered = sorted(data, key=lambda item: item.get("index", 0))
            vectors = [item.get("embedding") for item in ordered]
            if any(not isinstance(v, list) or not v for v in vectors):
                return None, None, "missing_vectors"
            usage = body.get("usage") or {}
            tokens = usage.get("prompt_tokens") or usage.get("total_tokens")
            return vectors, int(tokens) if isinstance(tokens, int) else None, None
        except (httpx.TimeoutException, httpx.HTTPError, ValueError) as exc:
            logger.warning("Nemotron Embed unavailable (%s); degrading gracefully.", type(exc).__name__)
            return None, None, "unavailable"

    async def retrieve_top_k(
        self, query: str, passages: list[str], top_k: int = 8
    ) -> EmbeddingRetrievalResult:
        if not passages:
            return EmbeddingRetrievalResult(passages=[], embedded=False, reason="empty_passages")
        if not self.is_enabled:
            return EmbeddingRetrievalResult(
                passages=passages[:top_k], embedded=False, reason="disabled"
            )

        t0 = time.perf_counter()
        capped = passages[:32]
        p_vecs, p_tok, p_err = await self._embed_texts(capped, input_type="passage")
        if p_vecs is None:
            return EmbeddingRetrievalResult(
                passages=passages[:top_k],
                embedded=False,
                latency_ms=(time.perf_counter() - t0) * 1000,
                reason=p_err,
            )

        q_vecs, q_tok, q_err = await self._embed_texts([query[:1000]], input_type="query")
        latency_ms = (time.perf_counter() - t0) * 1000
        if q_vecs is None:
            return EmbeddingRetrievalResult(
                passages=passages[:top_k],
                embedded=False,
                latency_ms=latency_ms,
                prompt_tokens=p_tok,
                reason=q_err,
            )

        q_arr = np.asarray(q_vecs[0], dtype=np.float32)
        p_mat = np.asarray(p_vecs, dtype=np.float32)
        q_norm = np.linalg.norm(q_arr) + 1e-12
        p_norms = np.linalg.norm(p_mat, axis=1) + 1e-12
        scores = (p_mat @ q_arr) / (p_norms * q_norm)

        ranked_indices = np.argsort(-scores)[:top_k].tolist()
        selected = [capped[idx] for idx in ranked_indices]
        total_tok = (p_tok or 0) + (q_tok or 0) or None
        return EmbeddingRetrievalResult(
            passages=selected,
            embedded=True,
            latency_ms=latency_ms,
            prompt_tokens=total_tok,
        )
