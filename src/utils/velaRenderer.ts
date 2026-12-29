/**
 * OmniTrading - Vela Chart Renderer Resolution Helper
 *
 * Single lookup path for Vela's native renderer port used by chart overlays.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

export interface VelaChartRendererLike {
  renderFrame?: (...args: any[]) => any;
  animTick?: (...args: any[]) => any;
  drawingProjector?: {
    priceToY?: (price: number) => number;
    yToPrice?: (y: number) => number;
  };
  priceToY?: (price: number) => number;
  yToPrice?: (y: number) => number;
  getViewport?: () => any;
  getPriceScale?: () => any;
  [key: string]: any;
}

export function resolveChartRenderer(cell: any): VelaChartRendererLike | null {
  if (!cell) return null;
  const chart = cell.chart;
  if (!chart) return null;
  return (
    chart.rendererPort ||
    chart.renderer ||
    chart._renderer ||
    chart.chart?.rendererPort ||
    chart.chart?.renderer ||
    chart.core?.renderer ||
    null
  );
}
