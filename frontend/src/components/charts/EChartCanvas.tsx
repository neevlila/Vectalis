import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ComposeOption } from 'echarts/core';
import type { BarSeriesOption, LineSeriesOption, PieSeriesOption, ScatterSeriesOption } from 'echarts/charts';
import type { GridComponentOption, LegendComponentOption, TooltipComponentOption } from 'echarts/components';
import type { ComputedChart } from '@/types/api';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
]);

type VectalisChartOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | PieSeriesOption
  | ScatterSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
>;

const PALETTE = ['#3B82F6', '#22D3EE', '#8B5CF6', '#10B981', '#F59E0B', '#60A5FA'];

function buildOption(chart: ComputedChart, isDark: boolean): VectalisChartOption {
  const textColor = isDark ? '#B6C6DC' : '#334A6B';
  const gridLineColor = isDark ? 'rgba(182, 198, 220, 0.12)' : '#D5E0EF';
  const tooltipBg = isDark ? '#081426' : '#FFFFFF';
  const tooltipBorder = isDark ? 'rgba(244, 247, 252, 0.16)' : '#B6C7DF';
  const tooltipText = isDark ? '#F4F7FC' : '#081426';

  const baseTooltip: TooltipComponentOption = {
    trigger: chart.chart_type === 'pie' || chart.chart_type === 'donut' || chart.chart_type === 'scatter' ? 'item' : 'axis',
    backgroundColor: tooltipBg,
    borderColor: tooltipBorder,
    textStyle: { color: tooltipText, fontSize: 12 },
  };

  if (chart.chart_type === 'pie' || chart.chart_type === 'donut') {
    const rawData = (chart.series[0]?.data || []) as number[];
    const pieData = chart.categories.map((name, idx) => ({
      name,
      value: rawData[idx] ?? 0,
    }));
    return {
      color: PALETTE,
      tooltip: baseTooltip,
      legend: {
        bottom: 0,
        textStyle: { color: textColor, fontSize: 11 },
        type: 'scroll',
      },
      series: [
        {
          name: chart.series[0]?.name || chart.title,
          type: 'pie',
          radius: chart.chart_type === 'donut' ? ['46%', '72%'] : '68%',
          center: ['50%', '44%'],
          itemStyle: { borderColor: isDark ? '#101F35' : '#FFFFFF', borderWidth: 2 },
          label: { color: textColor, fontSize: 11 },
          data: pieData,
        },
      ],
    };
  }

  if (chart.chart_type === 'scatter') {
    const pts = (chart.series[0]?.data || []) as [number, number][];
    return {
      color: [PALETTE[1]],
      tooltip: {
        ...baseTooltip,
        formatter: (params: unknown) => {
          const p = params as { value?: [number, number] };
          const val = p?.value;
          if (!Array.isArray(val)) return '';
          return `${chart.x_column}: <b>${val[0]}</b><br/>${chart.y_column || 'Y'}: <b>${val[1]}</b>`;
        },
      },
      grid: { left: 60, right: 20, top: 20, bottom: 44 },
      xAxis: {
        type: 'value',
        name: chart.x_column,
        nameLocation: 'middle',
        nameGap: 26,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLabel: { color: textColor, fontSize: 11 },
        splitLine: { lineStyle: { color: gridLineColor } },
      },
      yAxis: {
        type: 'value',
        name: chart.y_column || '',
        nameLocation: 'middle',
        nameGap: 44,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLabel: { color: textColor, fontSize: 11 },
        splitLine: { lineStyle: { color: gridLineColor } },
      },
      series: [
        {
          name: chart.series[0]?.name || 'Points',
          type: 'scatter',
          symbolSize: 8,
          itemStyle: { opacity: 0.85 },
          data: pts,
        },
      ],
    };
  }

  const values = (chart.series[0]?.data || []) as number[];
  const isLineOrArea = chart.chart_type === 'line' || chart.chart_type === 'area';

  return {
    color: [chart.chart_type === 'histogram' ? PALETTE[2] : chart.chart_type === 'line' || chart.chart_type === 'area' ? PALETTE[1] : PALETTE[0]],
    tooltip: baseTooltip,
    grid: { left: 56, right: 18, top: 18, bottom: chart.categories.length > 6 ? 52 : 34 },
    xAxis: {
      type: 'category',
      data: chart.categories,
      axisLabel: {
        color: textColor,
        fontSize: 11,
        rotate: chart.categories.length > 6 ? 25 : 0,
        overflow: 'truncate',
        width: 90,
      },
      axisLine: { lineStyle: { color: gridLineColor } },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: textColor, fontSize: 11 },
      splitLine: { lineStyle: { color: gridLineColor } },
    },
    series: [
      {
        name: chart.series[0]?.name || 'Value',
        type: isLineOrArea ? 'line' : 'bar',
        smooth: isLineOrArea ? 0.25 : false,
        barMaxWidth: 38,
        itemStyle: isLineOrArea ? undefined : { borderRadius: [4, 4, 0, 0] },
        areaStyle:
          chart.chart_type === 'area'
            ? {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: 'rgba(34, 211, 238, 0.28)' },
                  { offset: 1, color: 'rgba(59, 130, 246, 0.02)' },
                ]),
              }
            : undefined,
        data: values,
      },
    ],
  };
}

export function EChartCanvas({
  chart,
  theme,
  height = 290,
}: {
  chart: ComputedChart;
  theme: 'dark' | 'light';
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el);
    instanceRef.current = instance;

    const observer = new ResizeObserver(() => {
      instance.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      instance.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    instanceRef.current?.setOption(buildOption(chart, theme === 'dark'), true);
  }, [chart, theme]);

  return (
    <div
      ref={containerRef}
      style={{ height: `${height}px`, width: '100%' }}
      role="img"
      aria-label={`${chart.title} ${chart.chart_type} chart`}
    />
  );
}
