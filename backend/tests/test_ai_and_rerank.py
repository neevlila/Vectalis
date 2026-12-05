from unittest.mock import AsyncMock, MagicMock, patch
import pytest

from app.core.config import Settings
from app.engines.analytics_engine import compute_dashboard_payload, compute_dataset_insights
from app.engines.ingestion_engine import parse_and_profile_dataset
from app.services.gemini_service import GeminiService
from app.services.nvidia_rerank_service import NvidiaRerankService

SAMPLE_CSV = b"""order_date,region,product,revenue,profit
2025-01-10,West,Atlas,1200,400
2025-01-15,East,Beacon,900,300
2025-02-10,West,Atlas,1800,650
2025-02-20,North,Comet,700,150
"""


@pytest.mark.asyncio
async def test_nvidia_rerank_disabled_degrades_gracefully():
    settings = Settings(NVIDIA_RERANK_ENABLED=False, NVIDIA_API_KEY="")
    svc = NvidiaRerankService(settings)
    res = await svc.rerank("revenue", ["fact A", "fact B"], top_k=2)
    assert res.reranked is False
    assert res.passages == ["fact A", "fact B"]


@pytest.mark.asyncio
async def test_nvidia_rerank_enabled_parses_rankings_and_handles_errors():
    settings = Settings(NVIDIA_RERANK_ENABLED=True, NVIDIA_API_KEY="test-key-not-real")
    svc = NvidiaRerankService(settings)

    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = {
        "rankings": [{"index": 1, "logit": 4.2}, {"index": 0, "logit": 1.1}]
    }

    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=mock_resp)):
        res = await svc.rerank("profit", ["low relevance", "high profit fact"])
        assert res.reranked is True
        assert res.passages[0] == "high profit fact"

    # Rate-limit 429 fallback
    mock_429 = MagicMock()
    mock_429.status_code = 429
    with patch("httpx.AsyncClient.post", new=AsyncMock(return_value=mock_429)):
        res_429 = await svc.rerank("profit", ["first", "second"])
        assert res_429.reranked is False
        assert res_429.passages == ["first", "second"]


@pytest.mark.asyncio
async def test_gemini_fallback_dashboard_generation_and_conversational_editing():
    df, cols, quality = parse_and_profile_dataset(SAMPLE_CSV, "sales.csv", 1024 * 1024, 1000)
    settings = Settings(GEMINI_API_KEY="", NVIDIA_RERANK_ENABLED=False)
    gemini = GeminiService(settings)

    spec, provider = await gemini.plan_dashboard(
        "Create a sales dashboard showing total revenue, profit, monthly trends, and regional performance",
        cols,
        quality,
    )
    assert provider == "deterministic_fallback"
    assert len(spec.kpis) >= 2
    assert len(spec.charts) >= 2

    payload = compute_dashboard_payload(df, cols, spec)
    insights = compute_dataset_insights("ds-1", df, cols)

    # Conversational Q&A
    qa = await gemini.answer_or_edit(
        "What is my total revenue?", cols, spec, payload, insights
    )
    assert qa["intent"] == "qa"
    assert "$4,600.00" in qa["answer"]

    # Conversational Chart Type Modification preserves other widgets
    orig_kpi_count = len(spec.kpis)
    edit = await gemini.answer_or_edit(
        "Change the revenue trend chart to a bar chart", cols, spec, payload, insights
    )
    assert edit["intent"] == "modify_dashboard"
    assert edit["updated_spec"] is not None
    assert len(edit["updated_spec"].kpis) == orig_kpi_count
    assert edit["updated_spec"].charts[0].chart_type == "bar"

    # Conversational Filter
    filt = await gemini.answer_or_edit(
        "Show only West region", cols, spec, payload, insights
    )
    assert filt["intent"] == "modify_dashboard"
    assert filt["updated_spec"].active_filters[0].values == ["West"]
