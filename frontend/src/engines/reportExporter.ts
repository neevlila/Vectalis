import type {
  ComputedDashboardPayload,
  DashboardSpec,
  DatasetInsightsResponse,
} from '@/types/api';

function csvEscape(cell: unknown): string {
  const s = cell === null || cell === undefined ? '' : String(cell);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsvLine(cells: unknown[]): string {
  return cells.map(csvEscape).join(',');
}

export function generateCsvReportBytes(
  title: string,
  payload: ComputedDashboardPayload
): Uint8Array {
  const lines: string[] = [];
  lines.push(toCsvLine(['VECTALIS Report', title]));
  lines.push(toCsvLine(['Generated UTC', new Date().toISOString()]));
  lines.push(toCsvLine(['Executive Summary', payload.executive_summary]));
  lines.push('');

  lines.push(toCsvLine(['KPI SUMMARY']));
  lines.push(toCsvLine(['Metric', 'Formatted Value', 'Raw Value', 'Change']));
  for (const k of payload.kpis) {
    lines.push(
      toCsvLine([
        k.title,
        k.formatted_value,
        k.value ?? '',
        k.delta_pct !== null && k.delta_pct !== undefined
          ? `${k.delta_pct >= 0 ? '+' : ''}${k.delta_pct}%`
          : '',
      ])
    );
  }
  lines.push('');

  for (const ch of payload.charts) {
    lines.push(toCsvLine([ch.title]));
    if (ch.rows.length > 0 && ch.columns.length > 0) {
      lines.push(toCsvLine(ch.columns));
      for (const r of ch.rows.slice(0, 100)) {
        lines.push(toCsvLine(ch.columns.map((c) => r[c] ?? '')));
      }
    } else if (ch.categories.length > 0 && ch.series.length > 0) {
      lines.push(toCsvLine([ch.x_column, ch.series[0].name || 'Value']));
      const vals = ch.series[0].data || [];
      for (let i = 0; i < ch.categories.length; i += 1) {
        lines.push(toCsvLine([ch.categories[i], vals[i] ?? '']));
      }
    }
    lines.push('');
  }

  const bodyBytes = new TextEncoder().encode(lines.join('\r\n'));
  const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
  const merged = new Uint8Array(bom.length + bodyBytes.length);
  merged.set(bom, 0);
  merged.set(bodyBytes, bom.length);
  return merged;
}

export async function generateXlsxReportBytes(
  title: string,
  spec: DashboardSpec,
  payload: ComputedDashboardPayload,
  insights: DatasetInsightsResponse
): Promise<Uint8Array> {
  const mod = await import('exceljs/dist/exceljs.min.js');
  const ExcelJS =
    (mod as unknown as { default?: typeof import('exceljs') }).default ??
    (mod as unknown as typeof import('exceljs'));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'VECTALIS';
  workbook.created = new Date();

  const navyFill = {
    type: 'pattern' as const,
    pattern: 'solid' as const,
    fgColor: { argb: 'FF081426' },
  };
  const headerFont = { bold: true, color: { argb: 'FFF4F7FC' }, size: 10 };

  const summary = workbook.addWorksheet('Executive Summary');
  summary.getCell('A1').value = title;
  summary.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FF081426' } };
  summary.getCell('A2').value = `${spec.description || 'VECTALIS Executive Report'} • ${payload.filtered_row_count.toLocaleString('en-US')} / ${payload.total_row_count.toLocaleString('en-US')} rows`;
  summary.getCell('A2').font = { size: 10, color: { argb: 'FF4B5563' } };
  summary.getCell('A3').value = payload.executive_summary;

  let rowCursor = 5;
  summary.getCell(`A${rowCursor}`).value = 'KPI Summary';
  summary.getCell(`A${rowCursor}`).font = { bold: true, size: 12 };
  rowCursor += 1;

  const kpiHeadRow = summary.getRow(rowCursor);
  ['Metric', 'Formatted Value', 'Raw Value', 'MoM Change'].forEach((h, idx) => {
    const cell = kpiHeadRow.getCell(idx + 1);
    cell.value = h;
    cell.fill = navyFill;
    cell.font = headerFont;
  });
  rowCursor += 1;

  for (const k of payload.kpis) {
    const r = summary.getRow(rowCursor);
    r.getCell(1).value = k.title;
    r.getCell(2).value = k.formatted_value;
    r.getCell(3).value = k.value ?? null;
    r.getCell(4).value =
      k.delta_pct !== null && k.delta_pct !== undefined
        ? `${k.delta_pct >= 0 ? '+' : ''}${k.delta_pct}%`
        : '—';
    rowCursor += 1;
  }

  rowCursor += 1;
  summary.getCell(`A${rowCursor}`).value = 'Key Analytical Findings';
  summary.getCell(`A${rowCursor}`).font = { bold: true, size: 12 };
  rowCursor += 1;
  for (const finding of insights.key_findings.slice(0, 6)) {
    summary.getCell(`A${rowCursor}`).value = `• ${finding}`;
    rowCursor += 1;
  }
  summary.columns = [
    { width: 38 },
    { width: 20 },
    { width: 16 },
    { width: 16 },
  ];

  // Add up to 6 chart breakdown sheets
  payload.charts.slice(0, 6).forEach((ch, idx) => {
    const cleanName = ch.title.replace(/[:\\/?*[\]]/g, '').trim().slice(0, 22) || 'Data';
    const sheetName = `Chart_${idx + 1}_${cleanName}`.slice(0, 31);
    const ws = workbook.addWorksheet(sheetName);
    ws.getCell('A1').value = ch.title;
    ws.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF081426' } };

    const cols =
      ch.columns.length > 0
        ? ch.columns
        : [ch.x_column, ch.series[0]?.name || 'Value'];
    const head = ws.getRow(3);
    cols.forEach((colName, cIdx) => {
      const cell = head.getCell(cIdx + 1);
      cell.value = colName;
      cell.fill = navyFill;
      cell.font = headerFont;
    });

    if (ch.rows.length > 0 && ch.columns.length > 0) {
      ch.rows.slice(0, 200).forEach((rowObj, rIdx) => {
        const r = ws.getRow(4 + rIdx);
        cols.forEach((cName, cIdx) => {
          const val = rowObj[cName];
          r.getCell(cIdx + 1).value = val === undefined || val === null ? '' : (val as string | number);
        });
      });
    } else if (ch.categories.length > 0 && ch.series.length > 0) {
      const vals = ch.series[0].data || [];
      ch.categories.forEach((cat, rIdx) => {
        const r = ws.getRow(4 + rIdx);
        r.getCell(1).value = cat;
        r.getCell(2).value = (vals[rIdx] as string | number | undefined) ?? '';
      });
    }

    ws.columns = cols.map(() => ({ width: 22 }));
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

export async function generatePdfReportBytes(
  title: string,
  spec: DashboardSpec,
  payload: ComputedDashboardPayload,
  insights: DatasetInsightsResponse
): Promise<Uint8Array> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable = autoTableMod.default;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Branded Midnight Navy Header Banner
  doc.setFillColor(8, 20, 38);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(244, 247, 252);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('VECTALIS — EXECUTIVE ANALYTICS REPORT', 14, 10);
  doc.setFontSize(15);
  doc.text(title.slice(0, 70), 14, 19);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC  •  ${payload.filtered_row_count.toLocaleString('en-US')} / ${payload.total_row_count.toLocaleString('en-US')} rows`,
    14,
    24.5
  );

  let y = 36;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('Executive Summary', 14, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const descLines = doc.splitTextToSize(
    spec.description ? `${spec.description}\n${payload.executive_summary}` : payload.executive_summary,
    pageWidth - 28
  );
  doc.text(descLines, 14, y);
  y += descLines.length * 4.5 + 5;

  if (payload.kpis.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [['KPI Metric', 'Value', 'Change']],
      body: payload.kpis.map((k) => [
        k.title,
        k.formatted_value,
        k.delta_pct !== null && k.delta_pct !== undefined
          ? `${k.delta_pct >= 0 ? '+' : ''}${k.delta_pct}% ${k.delta_label || ''}`.trim()
          : '—',
      ]),
      headStyles: { fillColor: [8, 20, 38], textColor: [244, 247, 252], fontStyle: 'bold' },
      styles: { fontSize: 9, cellPadding: 2.5 },
      margin: { left: 14, right: 14 },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 8;
  }

  if (insights.key_findings.length > 0) {
    if (y > 250) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Key Analytical Findings', 14, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    for (const finding of insights.key_findings.slice(0, 6)) {
      const wrapped = doc.splitTextToSize(`• ${finding}`, pageWidth - 28);
      if (y + wrapped.length * 4.2 > 275) {
        doc.addPage();
        y = 18;
      }
      doc.text(wrapped, 14, y);
      y += wrapped.length * 4.2 + 1.5;
    }
    y += 4;
  }

  for (const ch of payload.charts.slice(0, 3)) {
    if (y > 235) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(ch.title, 14, y);
    y += 3.5;

    const headCols =
      ch.columns.length > 0 ? ch.columns.slice(0, 5) : [ch.x_column, ch.series[0]?.name || 'Value'];
    const bodyRows: string[][] =
      ch.rows.length > 0 && ch.columns.length > 0
        ? ch.rows.slice(0, 12).map((r) => headCols.map((c) => String(r[c] ?? '—')))
        : ch.categories.slice(0, 12).map((cat, i) => [
            cat,
            String(ch.series[0]?.data?.[i] ?? '—'),
          ]);

    if (bodyRows.length > 0) {
      autoTable(doc, {
        startY: y,
        head: [headCols],
        body: bodyRows,
        headStyles: { fillColor: [16, 31, 53], textColor: [244, 247, 252], fontStyle: 'bold' },
        styles: { fontSize: 8.5, cellPadding: 2 },
        margin: { left: 14, right: 14 },
      });
      y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y) + 7;
    } else {
      y += 6;
    }
  }

  const outBuffer = doc.output('arraybuffer');
  return new Uint8Array(outBuffer);
}

export async function exportReportBytes(params: {
  title: string;
  format: 'pdf' | 'xlsx' | 'csv';
  spec: DashboardSpec;
  payload: ComputedDashboardPayload;
  insights: DatasetInsightsResponse;
}): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (params.format === 'csv') {
    return {
      bytes: generateCsvReportBytes(params.title, params.payload),
      contentType: 'text/csv;charset=utf-8',
    };
  }
  if (params.format === 'xlsx') {
    return {
      bytes: await generateXlsxReportBytes(params.title, params.spec, params.payload, params.insights),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
  return {
    bytes: await generatePdfReportBytes(params.title, params.spec, params.payload, params.insights),
    contentType: 'application/pdf',
  };
}
