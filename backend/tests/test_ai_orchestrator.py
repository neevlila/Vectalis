import json
from unittest.mock import AsyncMock, MagicMock, patch
import pytest

from app.ai.orchestrator import AIOrchestrator
from app.ai.provider_registry import ProviderRegistry
from app.ai.types import TelemetryTracker
from app.core.config import Settings
from app.engines.analytics_engine import compute_dashboard_payload, compute_dataset_insights
from app.engines.ingestion_engine import parse_and_profile_dataset

SAMPLE_CSV = b"""order_date,region,product,revenue,profit
2025-01-10,West,Atlas,1200,400
2025-01-15,East,Beacon,900,300
2025-02-10,West,Atlas,1800,650
2025-02-20,North,Comet,700,150
"""


def test_registry_enforces_task_compatibility():
    settings = Settings(
        GEMINI_API_KEY="fake-gem",
        NVIDIA_API_KEY="fake-nv",
        NVIDIA_BOLT_ENABLED=True,
        NVIDIA_LIGHTNING_ENABLED=True,
        NVIDIA_RERANK_ENABLED=True,
        NVIDIA_EMBED_ENABLED=True,
    )
    registry = ProviderRegistry(settings)
    assert registry.get_generative_provider("gemini", "dashboard_plan") is not None
    assert registry.get_generative_provider("nvidia_bolt", "conversational_analytics") is not None
    # Non-generative or benchmark-only providers must NOT be returned for dashboard planning
    assert registry.get_generative_provider("nvidia_lightning", "dashboard_plan") is None
    assert registry.get_generative_provider("nvidia_rerank", "conversational_analytics") is None
    assert registry.get_generative_provider("nvidia_embed", "dashboard_plan") is None
    assert registry.get_generative_provider("kumo_tabular", "dashboard_plan") is None


@pytest.mark.asyncio
async def test_orchestrator_fallback_anti_loop_and_telemetry():
    df, cols, quality = parse_and_profile_dataset(SAMPLE_CSV, "sales.csv", 1024 * 1024, 1000)
    settings = Settings(
        AI_PRIMARY_PROVIDER="gemini",
        AI_FALLBACK_PROVIDER="nvidia_bolt",
        AI_FALLBACK_ENABLED=True,
        GEMINI_API_KEY="fake-gem",
        NVIDIA_BOLT_ENABLED=True,
        NVIDIA_BOLT_API_KEY="fake-bolt",
        NVIDIA_EMBED_ENABLED=False,
        NVIDIA_RERANK_ENABLED=False,
    )
    telemetry = TelemetryTracker()
    orch = AIOrchestrator(settings, telemetry=telemetry)

    # Simulate Gemini failure + valid Bolt E4B structured JSON response
    bolt_json = json.dumps(
        {
            "title": "Bolt Sales Dashboard",
            "description": "Fallback generated",
            "date_column": "order_date",
            "filter_columns": ["region"],
            "kpis": [
                {
                    "id": "kpi_rev",
                    "title": "Total Revenue",
                    "column": "revenue",
                    "aggregation": "sum",
                    "format": "currency",
                }
            ],
            "charts": [
                {
                    "id": "ch_reg",
                    "title": "Revenue by Region",
                    "chart_type": "bar",
                    "x_column": "region",
                    "y_column": "revenue",
                    "aggregation": "sum",
                    "width": 1,
                }
            ],
            "active_filters": [],
        }
    )
    bolt_resp = MagicMock()
    bolt_resp.status_code = 200
    bolt_resp.json.return_value = {
        "choices": [{"message": {"content": bolt_json}}],
        "usage": {"prompt_tokens": 120, "completion_tokens": 80},
    }

    with (
        patch.object(orch.registry.gemini, "_run_structured") as mock_gem,
        patch("httpx.AsyncClient.post", new=AsyncMock(return_value=bolt_resp)),
    ):
        from app.ai.types import ProviderCallOutcome

        mock_gem.return_value = ProviderCallOutcome(
            provider="gemini", model="gemini-2.5-flash", success=False, latency_ms=15.0, error_type="ServerError"
        )
        spec, provider_used = await orch.plan_dashboard("Show sales", cols, quality)
        assert provider_used == "nvidia_bolt"
        assert spec.title == "Bolt Sales Dashboard"

    snap = orch.get_telemetry()
    assert snap.total_calls == 2
    assert snap.fallback_calls == 1
    assert snap.by_provider["nvidia_bolt"]["tokens"] == 200


@pytest.mark.asyncio
async def test_embed_then_rerank_pipeline_and_degradation():
    settings = Settings(
        NVIDIA_EMBED_ENABLED=True,
        NVIDIA_EMBED_API_KEY="fake-emb",
        NVIDIA_RERANK_ENABLED=True,
        NVIDIA_RERANK_API_KEY="fake-rr",
    )
    orch = AIOrchestrator(settings, telemetry=TelemetryTracker())

    emb_passages = MagicMock()
    emb_passages.status_code = 200
    emb_passages.json.return_value = {
        "data": [
            {"index": 0, "embedding": [1.0, 0.0]},
            {"index": 1, "embedding": [0.1, 0.9]},
        ],
        "usage": {"prompt_tokens": 20},
    }
    emb_query = MagicMock()
    emb_query.status_code = 200
    emb_query.json.return_value = {
        "data": [{"index": 0, "embedding": [0.0, 1.0]}],
        "usage": {"prompt_tokens": 5},
    }
    rr_resp = MagicMock()
    rr_resp.status_code = 200
    rr_resp.json.return_value = {
        "rankings": [{"index": 0, "logit": 2.5}, {"index": 1, "logit": 0.2}],
        "usage": {"prompt_tokens": 12},
    }

    with patch("httpx.AsyncClient.post", new=AsyncMock(side_effect=[emb_passages, emb_query, rr_resp])):
        passages, emb_ok, rr_ok = await orch.retrieve_and_rerank_context(
            "profit drivers", ["Unrelated row count", "Profit margin rose 15%"], top_k=2
        )
        assert emb_ok is True
        assert rr_ok is True
        assert passages[0] == "Profit margin rose 15%"


@pytest.mark.asyncio
async def test_optional_vision_parse_and_kumo_guardrails():
    settings = Settings(
        NVIDIA_SUPER_VL_ENABLED=False,
        NVIDIA_PARSE_ENABLED=False,
        KUMO_TABULAR_ENABLED=False,
    )
    orch = AIOrchestrator(settings, telemetry=TelemetryTracker())

    vis = await orch.analyze_visual_image(b"pngdata", "image/png", "Explain chart")
    assert vis["supported"] is False
    assert vis["error_type"] == "disabled"

    doc = await orch.parse_document_image(b"pngdata", "image/png", "Extract table")
    assert doc.used_provider is False
    assert doc.reason == "disabled"

    # Kumo must refuse deterministic aggregation tasks
    kumo_agg = await orch.run_predictive_experiment("sum", "revenue", [{"revenue": 100}])  # type: ignore[arg-type]
    assert kumo_agg.supported is False
    assert kumo_agg.reason == "kumo_refused_deterministic_aggregation"

    kumo_ml = await orch.run_predictive_experiment("regression", "revenue", [{"revenue": 100}])
    assert kumo_ml.supported is False
    assert kumo_ml.reason == "disabled"


@pytest.mark.asyncio
async def test_all_nvidia_disabled_keeps_app_working():
    df, cols, quality = parse_and_profile_dataset(SAMPLE_CSV, "sales.csv", 1024 * 1024, 1000)
    settings = Settings(
        GEMINI_API_KEY="",
        AI_FALLBACK_ENABLED=False,
        NVIDIA_BOLT_ENABLED=False,
        NVIDIA_LIGHTNING_ENABLED=False,
        NVIDIA_SUPER_VL_ENABLED=False,
        NVIDIA_EMBED_ENABLED=False,
        NVIDIA_RERANK_ENABLED=False,
        NVIDIA_PARSE_ENABLED=False,
    )
    orch = AIOrchestrator(settings, telemetry=TelemetryTracker())
    spec, mode = await orch.plan_dashboard("Sales overview", cols, quality)
    assert mode == "deterministic_fallback"
    payload = compute_dashboard_payload(df, cols, spec)
    insights = compute_dataset_insights("ds-1", df, cols)
    qa = await orch.answer_or_edit("What is total revenue?", cols, spec, payload, insights)
    assert qa["ai_provider"] == "deterministic_fallback"
    assert "$4,600.00" in qa["answer"]
