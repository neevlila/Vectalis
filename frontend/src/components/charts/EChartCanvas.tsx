import { useEffect, useRef, useState } from 'react';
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

function buildOption(chart: ComputedChart, isDark: boolean, containerWidth: number): VectalisChartOption {
  const isCompact = containerWidth > 0 && containerWidth < 420;
  const textColor = isDark ? '#B6C6DC' : '#334A6B';
  const gridLineColor = isDark ? 'rgba(182, 198, 220, 0.12)' : '#D5E0EF';
  const tooltipBg = isDark ? '#081426' : '#FFFFFF';
  const tooltipBorder = isDark ? 'rgba(244, 247, 252, 0.16)' : '#B6C7DF';
  const tooltipText = isDark ? '#F4F7FC' : '#081426';

  const baseTooltip: TooltipComponentOption = {
    trigger: chart.chart_type === 'pie' || chart.chart_type === 'donut' || chart.chart_type === 'scatter' ? 'item' : 'axis',
    confine: true,
    triggerOn: 'mousemove|click|mousewheel',
    backgroundColor: tooltipBg,
    borderColor: tooltipBorder,
    textStyle: { color: tooltipText, fontSize: isCompact ? 11 : 12 },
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
        textStyle: { color: textColor, fontSize: isCompact ? 10 : 11 },
        itemWidth: isCompact ? 10 : 14,
        itemHeight: isCompact ? 8 : 10,
        pageIconSize: 10,
        type: 'scroll',
      },
      series: [
        {
          name: chart.series[0]?.name || chart.title,
          type: 'pie',
          radius:
            chart.chart_type === 'donut'
              ? isCompact
                ? ['38%', '62%']
                : ['46%', '72%']
              : isCompact
                ? '58%'
                : '68%',
          center: isCompact ? ['50%', '43%'] : ['50%', '44%'],
          itemStyle: { borderColor: isDark ? '#101F35' : '#FFFFFF', borderWidth: 2 },
          label: { show: !isCompact, color: textColor, fontSize: 11 },
          labelLine: { show: !isCompact },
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
      grid: {
        containLabel: true,
        left: isCompact ? 10 : 18,
        right: isCompact ? 12 : 20,
        top: 18,
        bottom: isCompact ? 28 : 34,
      },
      xAxis: {
        type: 'value',
        name: chart.x_column,
        nameLocation: 'middle',
        nameGap: isCompact ? 20 : 26,
        splitNumber: isCompact ? 3 : 5,
        nameTextStyle: { color: textColor, fontSize: isCompact ? 10 : 11 },
        axisLabel: { color: textColor, fontSize: isCompact ? 10 : 11 },
        splitLine: { lineStyle: { color: gridLineColor } },
      },
      yAxis: {
        type: 'value',
        name: isCompact ? '' : chart.y_column || '',
        nameLocation: 'middle',
        nameGap: 40,
        splitNumber: isCompact ? 4 : 5,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLabel: { color: textColor, fontSize: isCompact ? 10 : 11 },
        splitLine: { lineStyle: { color: gridLineColor } },
      },
      series: [
        {
          name: chart.series[0]?.name || 'Points',
          type: 'scatter',
          symbolSize: isCompact ? 6 : 8,
          itemStyle: { opacity: 0.85 },
          data: pts,
        },
      ],
    };
  }

  const values = (chart.series[0]?.data || []) as number[];
  const isLineOrArea = chart.chart_type === 'line' || chart.chart_type === 'area';
  const hasLongLabels = chart.categories.some((c) => String(c).length > 12);
  const shouldRotate = chart.categories.length > (isCompact ? 3 : 6) || (hasLongLabels && chart.categories.length > 2);

  return {
    color: [
      chart.chart_type === 'histogram'
        ? PALETTE[2]
        : isLineOrArea
          ? PALETTE[1]
          : PALETTE[0],
    ],
    tooltip: baseTooltip,
    grid: {
      containLabel: true,
      left: isCompact ? 8 : 14,
      right: isCompact ? 10 : 16,
      top: 16,
      bottom: shouldRotate ? 14 : 10,
    },
    xAxis: {
      type: 'category',
      data: chart.categories,
      axisLabel: {
        color: textColor,
        fontSize: isCompact ? 10 : 11,
        rotate: shouldRotate ? (isCompact ? 30 : 22) : 0,
        overflow: 'truncate',
        width: shouldRotate ? (isCompact ? 76 : 110) : (isCompact ? 68 : 96),
        interval: chart.categories.length <= (isCompact ? 5 : 10) ? 0 : 'auto',
        hideOverlap: true,
      },
      axisLine: { lineStyle: { color: gridLineColor } },
    },
    yAxis: {
      type: 'value',
      splitNumber: isCompact ? 4 : 5,
      axisLabel: { color: textColor, fontSize: isCompact ? 10 : 11 },
      splitLine: { lineStyle: { color: gridLineColor } },
    },
    series: [
      {
        name: chart.series[0]?.name || 'Value',
        type: isLineOrArea ? 'line' : 'bar',
        smooth: isLineOrArea ? 0.25 : false,
        barMaxWidth: isCompact ? 26 : 38,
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
  height,
}: {
  chart: ComputedChart;
  theme: 'dark' | 'light';
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(600);

  const resolvedHeight = height ?? (containerWidth < 420 ? 235 : 290);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const existing = echarts.getInstanceByDom(el);
    if (existing) {
      existing.dispose();
    }

    const instance = echarts.init(el);
    instanceRef.current = instance;
    if (el.clientWidth > 0) {
      setContainerWidth(el.clientWidth);
    }

    const observer = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect?.width;
      if (typeof nextWidth === 'number' && nextWidth > 0) {
        setContainerWidth((prev) => {
          const prevCompact = prev < 420;
          const nextCompact = nextWidth < 420;
          return prevCompact === nextCompact ? prev : Math.round(nextWidth);
        });
      }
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
    instanceRef.current?.setOption(buildOption(chart, theme === 'dark', containerWidth), true);
    instanceRef.current?.resize();
  }, [chart, theme, containerWidth, resolvedHeight]);

  return (
    <div
      ref={containerRef}
      style={{ height: `${resolvedHeight}px`, width: '100%' }}
      className="min-w-0 max-w-full overflow-hidden touch-pan-y"
      role="img"
      aria-label={`${chart.title} ${chart.chart_type} chart`}
    />
  );
}
