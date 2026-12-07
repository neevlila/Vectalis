import type {
  ColumnProfileInput,
  ComputedPayloadInput,
  ConversationalAction,
  StructuredDashboardPlan,
} from './types.js';

export function guessValueFormat(colName: string): 'number' | 'currency' | 'percent' {
  const n = colName.toLowerCase();
  if (/(rate|pct|percent|margin|ratio|share)/.test(n)) return 'percent';
  if (/(rev|revenue|sales|profit|cost|price|amount|budget|income|spend|usd|value|mrr|arr)/.test(n)) {
    return 'currency';
  }
  return 'number';
}

export function deterministicPlanDashboard(
  prompt: string,
  columns: ColumnProfileInput[]
): StructuredDashboardPlan {
  const pLower = prompt.toLowerCase();
  const numCols = columns.filter((c) => c.semantic_type === 'numeric');
  const catCols = columns.filter((c) => c.semantic_type === 'categorical');
  const dateCols = columns.filter((c) => c.semantic_type === 'datetime');

  const dateCol = dateCols[0]?.name ?? null;
  const kpis: StructuredDashboardPlan['kpis'] = [];

  for (let i = 0; i < Math.min(numCols.length, 4); i += 1) {
    const col = numCols[i];
    kpis.push({
      id: `kpi_${i + 1}`,
      title: `Total ${col.name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      column: col.name,
      aggregation: 'sum',
      format: guessValueFormat(col.name),
      comparison_date_column: dateCol,
    });
  }
  if (kpis.length === 0 && columns.length > 0) {
    kpis.push({
      id: 'kpi_count',
      title: 'Total Records',
      column: columns[0].name,
      aggregation: 'count',
      format: 'number',
      comparison_date_column: null,
    });
  }

  const charts: StructuredDashboardPlan['charts'] = [];
  const primaryNum = numCols[0]?.name ?? null;
  const secondaryNum = numCols[1]?.name ?? null;

  if (dateCol && primaryNum) {
    charts.push({
      id: 'chart_trend',
      title: `${primaryNum.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Trend`,
      chart_type: 'line',
      x_column: dateCol,
      y_column: primaryNum,
      aggregation: 'sum',
      time_grain: 'month',
      sort_by: 'label',
      sort_order: 'asc',
      limit: 24,
      bins: 10,
      width: 2,
      description: 'Monthly time-series trend',
    });
  }

  if (catCols[0]) {
    charts.push({
      id: 'chart_cat_1',
      title: `${(primaryNum || 'Records').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} by ${catCols[0].name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      chart_type: 'bar',
      x_column: catCols[0].name,
      y_column: primaryNum,
      aggregation: primaryNum ? 'sum' : 'count',
      sort_by: 'value',
      sort_order: 'desc',
      limit: 10,
      bins: 10,
      width: 1,
      description: 'Top categories ranked by value',
    });
  }

  if (catCols[1]) {
    charts.push({
      id: 'chart_cat_share',
      title: `${(primaryNum || 'Share').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Share by ${catCols[1].name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      chart_type: 'donut',
      x_column: catCols[1].name,
      y_column: primaryNum,
      aggregation: primaryNum ? 'sum' : 'count',
      sort_by: 'value',
      sort_order: 'desc',
      limit: 8,
      bins: 10,
      width: 1,
      description: 'Proportional breakdown',
    });
  } else if (numCols.length >= 2 && (pLower.includes('scatter') || pLower.includes('correlation') || pLower.includes('profit'))) {
    charts.push({
      id: 'chart_scatter',
      title: `${secondaryNum!.replace(/_/g, ' ')} vs ${primaryNum!.replace(/_/g, ' ')}`,
      chart_type: 'scatter',
      x_column: primaryNum!,
      y_column: secondaryNum!,
      aggregation: 'sum',
      sort_by: 'value',
      sort_order: 'desc',
      limit: 120,
      bins: 10,
      width: 1,
      description: 'Correlation analysis',
    });
  } else if (primaryNum) {
    charts.push({
      id: 'chart_hist',
      title: `${primaryNum.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Distribution`,
      chart_type: 'histogram',
      x_column: primaryNum,
      y_column: null,
      aggregation: 'count',
      sort_by: 'label',
      sort_order: 'asc',
      limit: 12,
      bins: 8,
      width: 1,
      description: 'Frequency distribution',
    });
  }

  if (columns.length > 0) {
    charts.push({
      id: 'chart_table',
      title: 'Detailed Records',
      chart_type: 'table',
      x_column: catCols[0]?.name || columns[0].name,
      y_column: primaryNum,
      aggregation: 'sum',
      sort_by: 'value',
      sort_order: 'desc',
      limit: 25,
      bins: 10,
      width: 2,
      description: 'Sample dataset records',
    });
  }

  return {
    title: prompt.length > 60 ? 'Executive Performance Overview' : prompt.trim() || 'Executive Performance Overview',
    description: 'Interactive BI dashboard built from computed dataset metrics.',
    date_column: dateCol,
    filter_columns: catCols.slice(0, 3).map((c) => c.name),
    kpis,
    charts,
    active_filters: [],
  };
}

export function applyPatchesToSpec(
  currentSpec: StructuredDashboardPlan,
  action: ConversationalAction
): StructuredDashboardPlan {
  const next: StructuredDashboardPlan = structuredClone(currentSpec);

  if (action.remove_chart_ids.length > 0) {
    const removeSet = new Set(action.remove_chart_ids);
    next.charts = next.charts.filter((c) => !removeSet.has(c.id));
  }

  for (const patch of action.update_charts) {
    const target = next.charts.find((c) => c.id === patch.target_chart_id);
    if (!target) continue;
    if (patch.chart_type) target.chart_type = patch.chart_type;
    if (patch.title) target.title = patch.title.slice(0, 100);
    if (patch.x_column) target.x_column = patch.x_column;
    if (patch.y_column !== undefined) target.y_column = patch.y_column;
    if (patch.aggregation) target.aggregation = patch.aggregation;
    if (patch.limit) target.limit = patch.limit;
    if (patch.width) target.width = patch.width;
  }

  for (const addCh of action.add_charts) {
    if (next.charts.length < 12) {
      next.charts.push(addCh);
    }
  }

  for (const addKpi of action.add_kpis) {
    if (next.kpis.length < 8) {
      next.kpis.push(addKpi);
    }
  }

  if (action.set_filters !== null && action.set_filters !== undefined) {
    next.active_filters = action.set_filters;
  }

  return next;
}

export function deterministicConversationalFallback(
  question: string,
  columns: ColumnProfileInput[],
  currentSpec: StructuredDashboardPlan,
  payload: ComputedPayloadInput,
  rankedFacts: string[]
): { action: ConversationalAction; facts: string[] } {
  const q = question.toLowerCase();
  const numericCols = columns.filter((c) => c.semantic_type === 'numeric');
  const catCols = columns.filter((c) => c.semantic_type === 'categorical');

  let targetChartType: StructuredDashboardPlan['charts'][number]['chart_type'] | null = null;
  for (const ctype of ['bar', 'line', 'area', 'pie', 'donut', 'scatter', 'histogram', 'table'] as const) {
    if (
      q.includes(`${ctype} chart`) ||
      q.includes(`to ${ctype}`) ||
      q.includes(`as ${ctype}`) ||
      q.includes(`to a ${ctype}`)
    ) {
      targetChartType = ctype;
      break;
    }
  }

  if (
    (['change', 'convert', 'switch', 'make'].some((w) => q.includes(w)) &&
      targetChartType &&
      currentSpec.charts.length > 0)
  ) {
    const qTokens = q.match(/[a-z]+/g)?.filter((t) => t.length > 3) || [];
    const target =
      currentSpec.charts.find((c) =>
        qTokens.some((tok) => c.title.toLowerCase().includes(tok))
      ) || currentSpec.charts[0];
    return {
      action: {
        intent: 'modify_dashboard',
        answer: `Updated '${target.title}' to a ${targetChartType} visualization.`,
        update_charts: [{ target_chart_id: target.id, chart_type: targetChartType }],
        add_charts: [],
        remove_chart_ids: [],
        add_kpis: [],
      },
      facts: rankedFacts.slice(0, 3),
    };
  }

  if (['remove', 'delete', 'hide'].some((w) => q.includes(w)) && currentSpec.charts.length > 0) {
    for (const c of currentSpec.charts) {
      const tokens = (c.title.toLowerCase().match(/[a-z]+/g) || []).filter((t) => t.length > 3);
      if (tokens.some((t) => q.includes(t))) {
        return {
          action: {
            intent: 'modify_dashboard',
            answer: `Removed '${c.title}' from the dashboard.`,
            update_charts: [],
            add_charts: [],
            remove_chart_ids: [c.id],
            add_kpis: [],
          },
          facts: rankedFacts.slice(0, 3),
        };
      }
    }
  }

  if (q.includes('add') && q.includes('kpi') && numericCols.length > 0) {
    const matched =
      numericCols.find(
        (c) => q.includes(c.name.toLowerCase().replace(/_/g, ' ')) || q.includes(c.name.toLowerCase())
      ) || numericCols[0];
    const agg = q.includes('average') || q.includes('avg') ? 'avg' : 'sum';
    const newKpi = {
      id: `kpi_${Math.random().toString(36).slice(2, 8)}`,
      title: `${agg === 'avg' ? 'Average' : 'Total'} ${matched.name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      column: matched.name,
      aggregation: agg as 'avg' | 'sum',
      format: guessValueFormat(matched.name),
      comparison_date_column: currentSpec.date_column ?? null,
    };
    return {
      action: {
        intent: 'modify_dashboard',
        answer: `Added KPI card '${newKpi.title}'.`,
        update_charts: [],
        add_charts: [],
        remove_chart_ids: [],
        add_kpis: [newKpi],
      },
      facts: rankedFacts.slice(0, 3),
    };
  }

  if (
    (q.includes('add') || q.includes('show')) &&
    (q.includes('chart') || q.includes('table') || q.includes('trend'))
  ) {
    const ctype =
      targetChartType ||
      (q.includes('table') ? 'table' : q.includes('trend') || q.includes('monthly') ? 'line' : 'bar');
    const yCol =
      numericCols.find(
        (c) => q.includes(c.name.toLowerCase().replace(/_/g, ' ')) || q.includes(c.name.toLowerCase())
      )?.name ||
      numericCols[0]?.name ||
      null;
    let xCol =
      catCols.find(
        (c) => q.includes(c.name.toLowerCase().replace(/_/g, ' ')) || q.includes(c.name.toLowerCase())
      )?.name || null;
    if (ctype === 'line' && currentSpec.date_column) xCol = currentSpec.date_column;
    if (!xCol) xCol = catCols[0]?.name || columns[0]?.name || 'category';

    const newChart: StructuredDashboardPlan['charts'][number] = {
      id: `chart_${Math.random().toString(36).slice(2, 8)}`,
      title: `${(yCol || 'Count').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} by ${xCol.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
      chart_type: ctype,
      x_column: xCol,
      y_column: yCol,
      aggregation: yCol ? 'sum' : 'count',
      sort_by: 'value',
      sort_order: 'desc',
      limit: q.includes('top 5') || q.includes('top five') ? 5 : 10,
      bins: 10,
      width: ctype === 'line' || ctype === 'table' ? 2 : 1,
      description: '',
    };
    return {
      action: {
        intent: 'modify_dashboard',
        answer: `Added ${ctype} visualization '${newChart.title}'.`,
        update_charts: [],
        add_charts: [newChart],
        remove_chart_ids: [],
        add_kpis: [],
      },
      facts: rankedFacts.slice(0, 3),
    };
  }

  if (q.includes('clear filter') || q.includes('reset filter') || q.includes('show all')) {
    return {
      action: {
        intent: 'modify_dashboard',
        answer: 'Cleared active dashboard filters.',
        update_charts: [],
        add_charts: [],
        remove_chart_ids: [],
        add_kpis: [],
        set_filters: [],
      },
      facts: rankedFacts.slice(0, 3),
    };
  }

  if (q.includes('only') || q.includes('filter')) {
    for (const opt of payload.filter_options) {
      for (const val of opt.values) {
        if (q.includes(String(val).toLowerCase())) {
          return {
            action: {
              intent: 'modify_dashboard',
              answer: `Filtered dashboard to ${opt.column} = '${val}'.`,
              update_charts: [],
              add_charts: [],
              remove_chart_ids: [],
              add_kpis: [],
              set_filters: [{ column: opt.column, operator: 'in', values: [String(val)] }],
            },
            facts: rankedFacts.slice(0, 3),
          };
        }
      }
    }
  }

  const qaLines: string[] = [];
  for (const k of payload.kpis) {
    if (
      k.title
        .toLowerCase()
        .split(/\s+/)
        .some((w) => q.includes(w)) ||
      q.includes('total') ||
      q.includes('kpi') ||
      q.includes('summary')
    ) {
      const delta =
        k.delta_pct !== null && k.delta_pct !== undefined
          ? ` (${k.delta_pct >= 0 ? '+' : ''}${k.delta_pct.toFixed(1)}% ${k.delta_label || ''})`
          : '';
      qaLines.push(`• ${k.title}: ${k.formatted_value}${delta}`);
    }
  }
  for (const ch of payload.charts) {
    if (ch.categories.length > 0 && ch.series.length > 0) {
      const firstVal = ch.series[0].data?.[0];
      if (typeof firstVal === 'number') {
        qaLines.push(
          `• ${ch.title} leader: ${ch.categories[0]} (${firstVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
        );
      }
    }
  }
  for (const fact of rankedFacts.slice(0, 3)) {
    if (!qaLines.includes(`• ${fact}`)) qaLines.push(`• ${fact}`);
  }
  if (qaLines.length === 0) {
    qaLines.push(`• ${payload.executive_summary}`);
  }

  return {
    action: {
      intent: 'qa',
      answer: `Based on deterministic calculations:\n${qaLines.slice(0, 5).join('\n')}`,
      update_charts: [],
      add_charts: [],
      remove_chart_ids: [],
      add_kpis: [],
    },
    facts: rankedFacts.slice(0, 4),
  };
}
