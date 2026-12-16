import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, ScatterChart, CustomChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, AriaComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';

echarts.use([BarChart, LineChart, ScatterChart, CustomChart, GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, AriaComponent, CanvasRenderer]);

export function Chart({ option, height = 280, label }: { option: EChartsOption; height?: number; label: string }) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    if (!element.current) return;
    instance.current = echarts.init(element.current, undefined, { renderer: 'canvas' });
    const observer = new ResizeObserver(() => instance.current?.resize());
    observer.observe(element.current);
    return () => { observer.disconnect(); instance.current?.dispose(); instance.current = null; };
  }, []);
  useEffect(() => {
    instance.current?.setOption({
      animationDuration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300,
      textStyle: { fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif', color: '#6e7c86', fontSize: 11 },
      aria: { enabled: true, description: label },
      ...option,
    }, true);
  }, [option, label]);
  return <div ref={element} className="chart" style={{ height }} role="img" aria-label={label} />;
}
