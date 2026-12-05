import csv
import io
from datetime import datetime, timezone

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from reportlab.graphics.charts.barcharts import VerticalBarChart
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.schemas.dashboard import ComputedDashboardPayload, DashboardRecord
from app.schemas.dataset import DatasetInsightsResponse


def generate_csv_report(
    title: str,
    dashboard: DashboardRecord,
    payload: ComputedDashboardPayload,
    insights: DatasetInsightsResponse,
) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["VECTALIS Report", title])
    writer.writerow(["Generated At (UTC)", datetime.now(timezone.utc).isoformat()])
    writer.writerow(["Rows Analyzed", f"{payload.filtered_row_count} of {payload.total_row_count}"])
    writer.writerow([])

    writer.writerow(["KPI Summary"])
    writer.writerow(["Metric", "Aggregation", "Value", "Period Delta %"])
    for k in payload.kpis:
        writer.writerow([k.title, f"{k.aggregation}({k.column})", k.formatted_value, k.delta_pct if k.delta_pct is not None else ""])
    writer.writerow([])

    for ch in payload.charts:
        writer.writerow([f"Chart: {ch.title} ({ch.chart_type})"])
        if ch.chart_type == "table" and ch.columns:
            writer.writerow(ch.columns)
            for r in ch.rows:
                writer.writerow([r.get(c, "") for c in ch.columns])
        elif ch.categories and ch.series:
            writer.writerow([ch.x_column, ch.series[0].get("name", "Value")])
            for cat, val in zip(ch.categories, ch.series[0].get("data", [])):
                writer.writerow([cat, val])
        writer.writerow([])

    writer.writerow(["Key Insights"])
    for finding in insights.key_findings:
        writer.writerow([finding])

    return buf.getvalue().encode("utf-8-sig")


def generate_xlsx_report(
    title: str,
    dashboard: DashboardRecord,
    payload: ComputedDashboardPayload,
    insights: DatasetInsightsResponse,
) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Executive Summary"

    header_fill = PatternFill(start_color="081426", end_color="081426", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)
    title_font = Font(bold=True, size=14)

    ws["A1"] = title
    ws["A1"].font = title_font
    ws["A2"] = f"Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"
    ws["A3"] = f"Scope: {payload.filtered_row_count:,} of {payload.total_row_count:,} rows"
    ws["A4"] = payload.executive_summary

    ws.append([])
    ws.append(["KPI", "Source Column", "Aggregation", "Formatted Value", "Raw Value", "Period Change (%)"])
    for cell in ws[ws.max_row]:
        cell.fill = header_fill
        cell.font = header_font

    for k in payload.kpis:
        ws.append([k.title, k.column, k.aggregation, k.formatted_value, k.value, k.delta_pct])

    ws.append([])
    ws.append(["Computed Findings"])
    ws[f"A{ws.max_row}"].font = Font(bold=True, size=12)
    for finding in insights.key_findings:
        ws.append([finding])

    for idx, ch in enumerate(payload.charts[:6]):
        sheet_name = f"Chart_{idx + 1}_{ch.title[:16]}".replace("/", "_").replace(":", "_")
        cws = wb.create_sheet(title=sheet_name)
        cws.append([ch.title, f"Type: {ch.chart_type}"])
        cws["A1"].font = Font(bold=True, size=12)
        if ch.chart_type == "table" and ch.columns:
            cws.append(ch.columns)
            for cell in cws[cws.max_row]:
                cell.fill = header_fill
                cell.font = header_font
            for r in ch.rows:
                cws.append([r.get(c, "") for c in ch.columns])
        elif ch.categories and ch.series:
            cws.append([ch.x_column, ch.series[0].get("name", "Value")])
            for cell in cws[cws.max_row]:
                cell.fill = header_fill
                cell.font = header_font
            for cat, val in zip(ch.categories, ch.series[0].get("data", [])):
                cws.append([cat, val])

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def generate_pdf_report(
    title: str,
    dashboard: DashboardRecord,
    payload: ComputedDashboardPayload,
    insights: DatasetInsightsResponse,
    summary_text: str,
) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=letter, topMargin=0.6 * inch, bottomMargin=0.6 * inch)
    styles = getSampleStyleSheet()
    heading_style = ParagraphStyle("VectalisTitle", parent=styles["Heading1"], textColor=colors.HexColor("#081426"))
    sub_style = ParagraphStyle("VectalisSub", parent=styles["Normal"], textColor=colors.HexColor("#334A6B"), fontSize=9)
    h2_style = ParagraphStyle("VectalisH2", parent=styles["Heading2"], textColor=colors.HexColor("#101F35"), spaceBefore=12)

    elements = [
        Paragraph(f"VECTALIS — {title}", heading_style),
        Paragraph(
            f"Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} | "
            f"Analyzed {payload.filtered_row_count:,} of {payload.total_row_count:,} rows",
            sub_style,
        ),
        Spacer(1, 12),
        Paragraph("Executive Summary", h2_style),
        Paragraph(summary_text or payload.executive_summary, styles["Normal"]),
        Spacer(1, 10),
    ]

    if payload.kpis:
        elements.append(Paragraph("Key Performance Indicators", h2_style))
        kpi_rows = [["KPI", "Value", "Period Delta", "Definition"]]
        for k in payload.kpis:
            delta = f"{k.delta_pct:+.1f}%" if k.delta_pct is not None else "—"
            kpi_rows.append([k.title, k.formatted_value, delta, f"{k.aggregation}({k.column})"])
        tbl = Table(kpi_rows, colWidths=[2.2 * inch, 1.4 * inch, 1.1 * inch, 2.0 * inch])
        tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#081426")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F4F7FC")]),
                    ("PADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        elements.append(tbl)
        elements.append(Spacer(1, 12))

    # Render up to 2 bar/line summaries as native vector charts in PDF + data tables
    for ch in payload.charts[:3]:
        elements.append(Paragraph(f"{ch.title} ({ch.chart_type})", h2_style))
        if ch.categories and ch.series and ch.series[0].get("data") and ch.chart_type in {"bar", "line", "area", "histogram"}:
            vals = [float(v) for v in ch.series[0]["data"][:8] if isinstance(v, (int, float))]
            cats = [str(c)[:12] for c in ch.categories[: len(vals)]]
            if vals:
                drawing = Drawing(440, 150)
                bc = VerticalBarChart()
                bc.x = 45
                bc.y = 25
                bc.height = 105
                bc.width = 370
                bc.data = [vals]
                bc.valueAxis.valueMin = min(0.0, min(vals))
                bc.categoryAxis.categoryNames = cats
                bc.bars[0].fillColor = colors.HexColor("#3B82F6")
                drawing.add(bc)
                elements.append(drawing)
        elif ch.chart_type == "table" and ch.columns and ch.rows:
            t_data = [ch.columns[:5]] + [[str(r.get(c, ""))[:22] for c in ch.columns[:5]] for r in ch.rows[:8]]
            t = Table(t_data)
            t.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#101F35")),
                        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                        ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ]
                )
            )
            elements.append(t)

    if insights.key_findings:
        elements.append(Paragraph("Statistical Insights", h2_style))
        for finding in insights.key_findings[:6]:
            elements.append(Paragraph(f"• {finding}", styles["Normal"]))

    doc.build(elements)
    return buf.getvalue()
