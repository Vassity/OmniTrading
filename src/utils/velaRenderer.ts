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

interface RendererHookRecord {
  callbacks: Set<() => void>;
  origRenderFrame: ((...args: any[]) => any) | undefined;
  origAnimTick: ((...args: any[]) => any) | undefined;
}

const rendererHooks = new WeakMap<object, RendererHookRecord>();

/**
 * Subscribe safely to a renderer's `renderFrame` and `animTick` callbacks.
 * Multiple overlays share one wrapper per renderer so detaching one overlay
 * never clobbers another overlay's subscription.
 */
export function subscribeRendererFrame(renderer: VelaChartRendererLike | null, cb: () => void): () => void {
  if (!renderer || typeof renderer !== 'object') return () => {};

  let rec = rendererHooks.get(renderer);
  if (!rec) {
    const callbacks = new Set<() => void>();
    const origRenderFrame = typeof renderer.renderFrame === 'function' ? renderer.renderFrame : undefined;
    const origAnimTick = typeof renderer.animTick === 'function' ? renderer.animTick : undefined;
    rec = { callbacks, origRenderFrame, origAnimTick };
    rendererHooks.set(renderer, rec);

    if (origRenderFrame) {
      renderer.renderFrame = (...args: any[]) => {
        const out = origRenderFrame.apply(renderer, args);
        for (const fn of callbacks) {
          try { fn(); } catch {}
        }
        return out;
      };
    }
    if (origAnimTick) {
      renderer.animTick = (...args: any[]) => {
        const out = origAnimTick.apply(renderer, args);
        for (const fn of callbacks) {
          try { fn(); } catch {}
        }
        return out;
      };
    }
  }

  rec.callbacks.add(cb);

  return () => {
    const current = rendererHooks.get(renderer);
    if (!current) return;
    current.callbacks.delete(cb);
    if (current.callbacks.size === 0) {
      if (current.origRenderFrame) renderer.renderFrame = current.origRenderFrame;
      if (current.origAnimTick) renderer.animTick = current.origAnimTick;
      rendererHooks.delete(renderer);
    }
  };
}
