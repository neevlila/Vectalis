import re
import uuid
from typing import Any, Literal

from app.ai.orchestrator import AIOrchestrator
from app.ai.types import (
    ConversationalActionSchema,
    ChartPatchSchema,
    GeminiChartSchema,
    GeminiFilterSchema,
    GeminiKpiSchema,
)
from app.core.config import Settings
from app.engines.analytics_engine import validate_dashboard_spec
from app.schemas.dashboard import (
    ChartSpec,
    ChartType,
    ComputedDashboardPayload,
    DashboardFilterSpec,
    DashboardSpec,
    KpiSpec,
)
from app.schemas.dataset import ColumnProfile, DatasetInsightsResponse, DatasetQuality
from app.services.nvidia_rerank_service import NvidiaRerankService


def _guess_value_format(col_name: str) -> Literal["number", "currency", "percent"]:
    lower = col_name.lower()
    if any(k in lower for k in ("rev", "sales", "profit", "cost", "price", "amount", "mrr", "arr", "budget", "income", "spend")):
        return "currency"
    if any(k in lower for k in ("rate", "pct", "percent", "margin", "ratio", "ctr", "roi")):
        return "percent"
    return "number"


def _deterministic_plan_dashboard(
    prompt: str, columns: list[ColumnProfile]
) -> DashboardSpec:
    numeric_cols = [c for c in columns if c.semantic_type == "numeric"]
    cat_cols = [c for c in columns if c.semantic_type == "categorical"]
    date_cols = [c for c in columns if c.semantic_type == "datetime"]
    prompt_lower = prompt.lower()

    def score_col(col: ColumnProfile) -> tuple[int, int]:
        tokens = re.findall(r"[a-z0-9]+", col.name.lower())
        hits = sum(1 for t in tokens if t in prompt_lower)
        return (hits, col.non_null_count)

    ranked_num = sorted(numeric_cols, key=score_col, reverse=True)
    ranked_cat = sorted(cat_cols, key=score_col, reverse=True)
    primary_date = date_cols[0].name if date_cols else None

    kpis: list[KpiSpec] = []
    for idx, ncol in enumerate(ranked_num[:3]):
        agg: Literal["sum", "avg"] = "avg" if ("average" in prompt_lower or "avg" in prompt_lower) and idx == 0 else "sum"
        if _guess_value_format(ncol.name) == "percent":
            agg = "avg"
        kpis.append(
            KpiSpec(
                id=f"kpi_{idx + 1}",
                title=f"{'Avg' if agg == 'avg' else 'Total'} {ncol.name.replace('_', ' ').title()}",
                column=ncol.name,
                aggregation=agg,
                format=_guess_value_format(ncol.name),
                comparison_date_column=primary_date,
            )
        )
    if not kpis and columns:
        kpis.append(
            KpiSpec(
                id="kpi_count",
                title="Total Records",
                column=columns[0].name,
                aggregation="count",
                format="number",
            )
        )

    charts: list[ChartSpec] = []
    primary_metric = ranked_num[0].name if ranked_num else None
    secondary_metric = ranked_num[1].name if len(ranked_num) > 1 else primary_metric

    if primary_date:
        grain: Literal["day", "week", "month", "quarter", "year"] = "month"
        if "week" in prompt_lower:
            grain = "week"
        elif "day" in prompt_lower or "daily" in prompt_lower:
            grain = "day"
        elif "quarter" in prompt_lower:
            grain = "quarter"
        charts.append(
            ChartSpec(
                id="chart_trend",
                title=f"{(primary_metric or 'Records').replace('_', ' ').title()} Trend",
                chart_type="area" if "area" in prompt_lower else "line",
                x_column=primary_date,
                y_column=primary_metric,
                aggregation="sum" if primary_metric else "count",
                time_grain=grain,
                sort_by="label",
                sort_order="asc",
                limit=24,
                width=2,
            )
        )

    for idx, ccol in enumerate(ranked_cat[:2]):
        metric_for_chart = primary_metric if idx == 0 else secondary_metric
        use_donut = (ccol.unique_count <= 6 and idx == 1 and "pie" in prompt_lower) or (
            ccol.unique_count <= 5 and idx == 1 and len(ranked_cat) > 1
        )
        charts.append(
            ChartSpec(
                id=f"chart_cat_{idx + 1}",
                title=f"{(metric_for_chart or 'Count').replace('_', ' ').title()} by {ccol.name.replace('_', ' ').title()}",
                chart_type="donut" if use_donut else "bar",
                x_column=ccol.name,
                y_column=metric_for_chart,
                aggregation="sum" if metric_for_chart else "count",
                sort_by="value",
                sort_order="desc",
                limit=5 if "top 5" in prompt_lower or "top five" in prompt_lower else 10,
                width=1,
            )
        )

    if len(ranked_num) >= 2:
        charts.append(
            ChartSpec(
                id="chart_scatter",
                title=f"{ranked_num[0].name.replace('_', ' ').title()} vs {ranked_num[1].name.replace('_', ' ').title()}",
                chart_type="scatter",
                x_column=ranked_num[0].name,
                y_column=ranked_num[1].name,
                aggregation="sum",
                limit=200,
                width=1,
            )
        )
    elif primary_metric:
        charts.append(
            ChartSpec(
                id="chart_hist",
                title=f"{primary_metric.replace('_', ' ').title()} Distribution",
                chart_type="histogram",
                x_column=primary_metric,
                limit=12,
                width=1,
            )
        )

    if columns:
        charts.append(
            ChartSpec(
                id="chart_table",
                title="Top Records Breakdown",
                chart_type="table",
                x_column=ranked_cat[0].name if ranked_cat else columns[0].name,
                y_column=primary_metric,
                sort_order="desc",
                limit=10,
                width=2,
            )
        )

    title_words = [w for w in re.findall(r"[A-Za-z0-9]+", prompt) if len(w) > 2][:6]
    clean_title = " ".join(title_words).title() if title_words else "Executive Analytics Dashboard"
    if len(clean_title) < 8:
        clean_title = "Executive BI Dashboard"

    return validate_dashboard_spec(
        DashboardSpec(
            title=clean_title[:100],
            description=f"Generated from request: {prompt[:240]}",
            date_column=primary_date,
            filter_columns=[c.name for c in ranked_cat[:3]],
            kpis=kpis,
            charts=charts,
        ),
        columns,
    )


def _apply_patches_to_spec(
    current_spec: DashboardSpec,
    action: ConversationalActionSchema,
    columns: list[ColumnProfile],
) -> DashboardSpec:
    spec_copy = current_spec.model_copy(deep=True)
    if action.new_title:
        spec_copy.title = action.new_title[:120]

    if action.remove_kpi_ids:
        remove_set = set(action.remove_kpi_ids)
        spec_copy.kpis = [k for k in spec_copy.kpis if k.id not in remove_set]

    if action.add_kpis:
        existing_ids = {k.id for k in spec_copy.kpis}
        for raw_k in action.add_kpis:
            k = KpiSpec.model_validate(raw_k.model_dump())
            if k.id in existing_ids:
                k = k.model_copy(update={"id": f"kpi_{uuid.uuid4().hex[:6]}"})
            spec_copy.kpis.append(k)

    if action.remove_chart_ids:
        remove_c = set(action.remove_chart_ids)
        spec_copy.charts = [c for c in spec_copy.charts if c.id not in remove_c]

    if action.update_charts:
        patch_map = {p.target_chart_id: p for p in action.update_charts}
        updated_list: list[ChartSpec] = []
        for chart in spec_copy.charts:
            patch = patch_map.get(chart.id)
            if patch:
                updates: dict[str, Any] = {}
                for field_name in ("title", "chart_type", "x_column", "y_column", "sort_order", "limit"):
                    val = getattr(patch, field_name)
                    if val is not None:
                        updates[field_name] = val
                chart = chart.model_copy(update=updates)
            updated_list.append(chart)
        spec_copy.charts = updated_list

    if action.add_charts:
        existing_cids = {c.id for c in spec_copy.charts}
        for raw_c in action.add_charts:
            c = ChartSpec.model_validate({**raw_c.model_dump(), "width": 2 if raw_c.width == 2 else 1})
            if c.id in existing_cids:
                c = c.model_copy(update={"id": f"chart_{uuid.uuid4().hex[:6]}"})
            spec_copy.charts.append(c)

    if action.set_filters is not None:
        spec_copy.active_filters = [DashboardFilterSpec.model_validate(f.model_dump()) for f in action.set_filters]

    return validate_dashboard_spec(spec_copy, columns)


def _deterministic_conversational_fallback(
    question: str,
    columns: list[ColumnProfile],
    current_spec: DashboardSpec,
    payload: ComputedDashboardPayload,
    ranked_facts: list[str],
) -> tuple[ConversationalActionSchema, list[str]]:
    q = question.lower().strip()
    numeric_cols = [c for c in columns if c.semantic_type == "numeric"]
    cat_cols = [c for c in columns if c.semantic_type == "categorical"]

    target_chart_type: ChartType | None = None
    for ctype in ("line", "bar", "area", "pie", "donut", "scatter", "histogram", "table"):
        if f"{ctype} chart" in q or f"to {ctype}" in q or f"as {ctype}" in q or f"to a {ctype}" in q:
            target_chart_type = ctype  # type: ignore[assignment]
            break

    if any(w in q for w in ("change", "convert", "switch", "make")) and target_chart_type and current_spec.charts:
        target = next(
            (c for c in current_spec.charts if any(tok in c.title.lower() for tok in re.findall(r"[a-z]+", q) if len(tok) > 3)),
            current_spec.charts[0],
        )
        return (
            ConversationalActionSchema(
                intent="modify_dashboard",
                answer=f"Updated '{target.title}' to a {target_chart_type} visualization.",
                update_charts=[ChartPatchSchema(target_chart_id=target.id, chart_type=target_chart_type)],
            ),
            ranked_facts[:3],
        )

    if any(w in q for w in ("remove", "delete", "hide")) and current_spec.charts:
        for c in current_spec.charts:
            title_tokens = [t for t in re.findall(r"[a-z]+", c.title.lower()) if len(t) > 3]
            if any(t in q for t in title_tokens):
                return (
                    ConversationalActionSchema(
                        intent="modify_dashboard",
                        answer=f"Removed '{c.title}' from the dashboard.",
                        remove_chart_ids=[c.id],
                    ),
                    ranked_facts[:3],
                )

    if "add" in q and "kpi" in q and numeric_cols:
        matched_num = next((c for c in numeric_cols if c.name.lower().replace("_", " ") in q or c.name.lower() in q), numeric_cols[0])
        agg: Literal["sum", "avg"] = "avg" if ("average" in q or "avg" in q) else "sum"
        new_kpi = GeminiKpiSchema(
            id=f"kpi_{uuid.uuid4().hex[:6]}",
            title=f"{'Average' if agg == 'avg' else 'Total'} {matched_num.name.replace('_', ' ').title()}",
            column=matched_num.name,
            aggregation=agg,
            format=_guess_value_format(matched_num.name),
            comparison_date_column=current_spec.date_column,
        )
        return (
            ConversationalActionSchema(
                intent="modify_dashboard",
                answer=f"Added KPI card '{new_kpi.title}'.",
                add_kpis=[new_kpi],
            ),
            ranked_facts[:3],
        )

    if ("add" in q or "show" in q) and ("chart" in q or "table" in q or "trend" in q):
        ctype: ChartType = target_chart_type or ("table" if "table" in q else ("line" if "trend" in q or "monthly" in q else "bar"))
        y_col = next((c.name for c in numeric_cols if c.name.lower().replace("_", " ") in q or c.name.lower() in q), numeric_cols[0].name if numeric_cols else None)
        x_col = next((c.name for c in cat_cols if c.name.lower().replace("_", " ") in q or c.name.lower() in q), None)
        if ctype == "line" and current_spec.date_column:
            x_col = current_spec.date_column
        if not x_col:
            x_col = cat_cols[0].name if cat_cols else columns[0].name
        new_chart = GeminiChartSchema(
            id=f"chart_{uuid.uuid4().hex[:6]}",
            title=f"{(y_col or 'Count').replace('_', ' ').title()} by {x_col.replace('_', ' ').title()}",
            chart_type=ctype,
            x_column=x_col,
            y_column=y_col,
            aggregation="sum" if y_col else "count",
            limit=5 if ("top 5" in q or "top five" in q) else 10,
            width=2 if ctype in {"line", "table"} else 1,
        )
        return (
            ConversationalActionSchema(
                intent="modify_dashboard",
                answer=f"Added {ctype} visualization '{new_chart.title}'.",
                add_charts=[new_chart],
            ),
            ranked_facts[:3],
        )

    if "clear filter" in q or "reset filter" in q or "show all" in q:
        return (
            ConversationalActionSchema(
                intent="modify_dashboard",
                answer="Cleared active dashboard filters.",
                set_filters=[],
            ),
            ranked_facts[:3],
        )
    if "only" in q or "filter" in q:
        for opt in payload.filter_options:
            for val in opt.values:
                if str(val).lower() in q:
                    return (
                        ConversationalActionSchema(
                            intent="modify_dashboard",
                            answer=f"Filtered dashboard to {opt.column} = '{val}'.",
                            set_filters=[GeminiFilterSchema(column=opt.column, operator="in", values=[str(val)])],
                        ),
                        ranked_facts[:3],
                    )

    qa_lines: list[str] = []
    for k in payload.kpis:
        if any(w in q for w in k.title.lower().split()) or "total" in q or "kpi" in q or "summary" in q:
            delta = f" ({k.delta_pct:+.1f}% {k.delta_label})" if k.delta_pct is not None else ""
            qa_lines.append(f"• {k.title}: {k.formatted_value}{delta}")
    for ch in payload.charts:
        if ch.categories and ch.series:
            vals = ch.series[0].get("data", [])
            if vals and isinstance(vals[0], (int, float)):
                qa_lines.append(f"• {ch.title} leader: {ch.categories[0]} ({vals[0]:,.2f})")
    for fact in ranked_facts[:3]:
        if fact not in qa_lines:
            qa_lines.append(f"• {fact}")

    if not qa_lines:
        qa_lines = [f"• {payload.executive_summary}"]

    return (
        ConversationalActionSchema(
            intent="qa",
            answer="Based on deterministic backend calculations:\n" + "\n".join(qa_lines[:5]),
        ),
        ranked_facts[:4],
    )


class GeminiService:
    """Backward-compatible facade delegating to the provider-independent AIOrchestrator."""

    def __init__(self, settings: Settings, rerank_service: NvidiaRerankService | None = None) -> None:
        self.settings = settings
        self.orchestrator = AIOrchestrator(settings)
        if rerank_service is not None:
            self.orchestrator.registry.reranking = rerank_service

    async def plan_dashboard(
        self, prompt: str, columns: list[ColumnProfile], quality: DatasetQuality
    ) -> tuple[DashboardSpec, str]:
        return await self.orchestrator.plan_dashboard(prompt, columns, quality)

    async def answer_or_edit(
        self,
        question: str,
        columns: list[ColumnProfile],
        current_spec: DashboardSpec,
        payload: ComputedDashboardPayload,
        insights: DatasetInsightsResponse,
        history: list[dict[str, str]] | None = None,
    ) -> dict[str, Any]:
        return await self.orchestrator.answer_or_edit(
            question, columns, current_spec, payload, insights, history
        )
