import io
import json
import pandas as pd
import pytest

from app.engines.ingestion_engine import (
    DatasetValidationError,
    apply_cleaning_action,
    get_dataset_preview,
    parse_and_profile_dataset,
)
from app.engines.analytics_engine import (
    compute_dashboard_payload,
    compute_dataset_insights,
    validate_dashboard_spec,
)
from app.schemas.dashboard import (
    ChartSpec,
    DashboardFilterSpec,
    DashboardSpec,
    KpiSpec,
)


SAMPLE_CSV = b"""order_date,region,product,revenue,profit,is_returned
2025-01-15,West,Atlas Pro,1200.00,400.00,false
2025-01-20,East,Beacon Lite,800.00,200.00,false
2025-02-10,West,Atlas Pro,1500.00,550.00,false
2025-02-10,West,Atlas Pro,1500.00,550.00,false
2025-02-25,North,Comet Max,,100.00,true
"""


def test_parse_csv_profiles_types_missing_and_duplicates():
    df, columns, quality = parse_and_profile_dataset(
        content=SAMPLE_CSV,
        filename="sales.csv",
        max_bytes=1024 * 1024,
        max_rows=1000,
    )
    assert len(df) == 5
    assert quality.duplicate_rows == 1
    assert quality.total_missing_cells == 1
    col_map = {c.name: c for c in columns}
    assert col_map["order_date"].semantic_type == "datetime"
    assert col_map["region"].semantic_type == "categorical"
    assert col_map["revenue"].semantic_type == "numeric"
    assert col_map["revenue"].null_count == 1
    assert col_map["is_returned"].semantic_type == "boolean"


def test_parse_json_and_xlsx():
    records = [
        {"month": "2025-01-01", "category": "SaaS", "mrr": 5000},
        {"month": "2025-02-01", "category": "Services", "mrr": 3000},
    ]
    df_json, cols_json, _ = parse_and_profile_dataset(
        content=json.dumps(records).encode("utf-8"),
        filename="mrr.json",
        max_bytes=1024 * 1024,
        max_rows=1000,
    )
    assert len(df_json) == 2
    assert {c.name for c in cols_json} == {"month", "category", "mrr"}

    buf = io.BytesIO()
    pd.DataFrame(records).to_excel(buf, index=False)
    df_xlsx, cols_xlsx, _ = parse_and_profile_dataset(
        content=buf.getvalue(),
        filename="mrr.xlsx",
        max_bytes=1024 * 1024,
        max_rows=1000,
    )
    assert len(df_xlsx) == 2
    assert any(c.name == "mrr" and c.semantic_type == "numeric" for c in cols_xlsx)


def test_rejects_empty_invalid_and_oversized_files():
    with pytest.raises(DatasetValidationError):
        parse_and_profile_dataset(b"", "empty.csv", 1024 * 1024, 100)
    with pytest.raises(DatasetValidationError):
        parse_and_profile_dataset(b"a,b\n1,2", "script.exe", 1024 * 1024, 100)
    with pytest.raises(DatasetValidationError):
        parse_and_profile_dataset(b"{bad json", "broken.json", 1024 * 1024, 100)
    with pytest.raises(DatasetValidationError):
        parse_and_profile_dataset(SAMPLE_CSV, "big.csv", 10, 100)


def test_cleaning_actions_and_preview_pagination():
    df, _, _ = parse_and_profile_dataset(SAMPLE_CSV, "sales.csv", 1024 * 1024, 1000)
    deduped = apply_cleaning_action(df, "drop_duplicates")
    assert len(deduped) == 4
    filled = apply_cleaning_action(deduped, "fill_missing_median", column="revenue")
    assert int(filled["revenue"].isna().sum()) == 0
    preview = get_dataset_preview(filled, "ds-1", page=1, page_size=2)
    assert preview.total_rows == 4
    assert preview.total_pages == 2
    assert len(preview.rows) == 2


def test_deterministic_kpis_charts_filters_and_insights():
    df, columns, _ = parse_and_profile_dataset(SAMPLE_CSV, "sales.csv", 1024 * 1024, 1000)
    spec = DashboardSpec(
        title="Sales Overview",
        date_column="order_date",
        filter_columns=["region"],
        kpis=[
            KpiSpec(
                id="kpi_rev",
                title="Total Revenue",
                column="revenue",
                aggregation="sum",
                format="currency",
                comparison_date_column="order_date",
            ),
            KpiSpec(
                id="kpi_prof",
                title="Total Profit",
                column="profit",
                aggregation="sum",
                format="currency",
            ),
        ],
        charts=[
            ChartSpec(
                id="chart_region",
                title="Revenue by Region",
                chart_type="bar",
                x_column="region",
                y_column="revenue",
                aggregation="sum",
            ),
            ChartSpec(
                id="chart_trend",
                title="Monthly Revenue",
                chart_type="line",
                x_column="order_date",
                y_column="revenue",
                aggregation="sum",
                time_grain="month",
                sort_by="label",
                sort_order="asc",
            ),
            ChartSpec(
                id="chart_hist",
                title="Profit Distribution",
                chart_type="histogram",
                x_column="profit",
            ),
        ],
    )
    validated = validate_dashboard_spec(spec, columns)
    payload = compute_dashboard_payload(df, columns, validated)
    assert payload.kpis[0].value == pytest.approx(5000.0)
    assert payload.kpis[1].value == pytest.approx(1800.0)
    # Jan revenue = 2000, Feb revenue = 3000 -> +50.0%
    assert payload.kpis[0].delta_pct == pytest.approx(50.0)
    assert payload.charts[0].categories[0] == "West"
    assert payload.charts[0].series[0]["data"][0] == pytest.approx(4200.0)

    # Filtered query: East only
    filtered_payload = compute_dashboard_payload(
        df,
        columns,
        validated,
        override_filters=[DashboardFilterSpec(column="region", operator="in", values=["East"])],
    )
    assert filtered_payload.filtered_row_count == 1
    assert filtered_payload.kpis[0].value == pytest.approx(800.0)

    insights = compute_dataset_insights("ds-1", df, columns)
    assert len(insights.key_findings) >= 1
    assert len(insights.period_comparisons) >= 1


def test_scatter_and_histogram_never_self_delete():
    # 1. Dataset with 2 numeric columns: switching categorical bar -> scatter resolves valid numeric X/Y
    df, columns, _ = parse_and_profile_dataset(SAMPLE_CSV, "sales.csv", 1024 * 1024, 1000)
    cat_to_scatter = DashboardSpec(
        title="Switch Test",
        charts=[
            ChartSpec(
                id="c1",
                title="Region Revenue",
                chart_type="scatter",
                x_column="region",
                y_column="revenue",
            )
        ],
    )
    payload = compute_dashboard_payload(df, columns, cat_to_scatter)
    assert len(payload.charts) == 1
    assert payload.charts[0].chart_type == "scatter"
    assert payload.charts[0].validation_error is None
    assert payload.charts[0].total_points > 0

    # 2. Categorical-only dataset: scatter and histogram must remain in charts with helpful validation_error
    cat_only_csv = b"region,segment\nWest,Enterprise\nEast,SMB\n"
    df_cat, cols_cat, _ = parse_and_profile_dataset(cat_only_csv, "cats.csv", 1024 * 1024, 1000)
    invalid_spec = DashboardSpec(
        title="No Numeric",
        charts=[
            ChartSpec(id="s1", title="Scatter Attempt", chart_type="scatter", x_column="region", y_column="segment"),
            ChartSpec(id="h1", title="Histogram Attempt", chart_type="histogram", x_column="region"),
        ],
    )
    cat_payload = compute_dashboard_payload(df_cat, cols_cat, invalid_spec)
    assert len(cat_payload.charts) == 2
    assert cat_payload.charts[0].validation_error is not None
    assert "numerical" in cat_payload.charts[0].validation_error.lower()
    assert cat_payload.charts[1].validation_error is not None
    assert "numerical" in cat_payload.charts[1].validation_error.lower()
