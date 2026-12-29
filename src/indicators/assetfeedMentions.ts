/**
 * OmniTrading - "AssetFeed mentions" indicator
 *
 * How many people mentioned the charted asset each day, as columns in a pane under
 * the chart. Data comes through the local server (server/assetfeed.mjs), so the API
 * key never reaches the browser. It is offered only when the server has a key.
 * It is not a price series or a trading signal.
 */

import {
  registerNativeIndicator,
  stableSeriesId,
  type InputValue,
  type NativeIndicator,
  type NativeIndicatorContext,
} from '@luxalgo/vela/plugin';

const TYPE = 'assetfeed.mentions';
const DAYS = ['3', '7', '14', '30', '90', '180', '365'];
// The counts run late: the newest one can be from the day before yesterday.
const DEFAULT_DAYS = '7';
// Daily bars open at a different hour per market; forex can open at 23:00 UTC the evening before.
const BAR_OPEN_SHIFT_MS = 2 * 60 * 60 * 1000;

interface Options {
  notify: (message: string) => void;
  fetchImpl?: (url: string) => Promise<Response>;
}

/** Adds the indicator to the picker only when the local server says it has a key. */
export async function registerAssetfeedMentionsIfEnabled(options: Options): Promise<boolean> {
  const request = options.fetchImpl ?? ((url: string) => fetch(url));
  try {
    const response = await request('/api/assetfeed/status');
    if (!response.ok || (await response.json()).enabled !== true) return false;
  } catch {
    return false;
  }
  registerAssetfeedMentions(options);
  return true;
}

export function registerAssetfeedMentions({ notify, fetchImpl }: Options): void {
  const request = fetchImpl ?? ((url: string) => fetch(url));

  const create = (): NativeIndicator => {
    let ctx: NativeIndicatorContext | null = null;
    let days = DEFAULT_DAYS;
    let counts = new Map<string, number>();
    let problem = ''; // why there is nothing to draw
    let loading = false;
    let generation = 0; // drops answers that arrive after a reload or removal

    const draw = () => {
      if (!ctx) return;
      let previous = '';
      const points = ctx.bars().map((bar) => {
        const day = new Date(bar.time + BAR_OPEN_SHIFT_MS).toISOString().slice(0, 10);
        // A live feed can add more than one bar for a day: count the day once.
        const value = day === previous ? null : (counts.get(day) ?? null);
        previous = day;
        return { time: bar.time, value };
      });
      const latest = [...points].reverse().find((point) => point.value !== null);
      let text = problem;
      if (!text && loading) text = 'Loading AssetFeed mentions...';
      else if (!text && !counts.size) text = 'AssetFeed returned no counts for this period.';
      else if (!text && !latest) text = 'No AssetFeed counts fall on these candles.';
      else if (!text && latest) {
        const day = new Date(latest.time + BAR_OPEN_SHIFT_MS).toISOString().slice(0, 10);
        text = `Latest count: ${latest.value!.toLocaleString('en-US')} on ${day}. Counts run late.`;
      }
      ctx.emit({
        // Written inside the pane: the last candles have no value, and a toast does not last.
        tables: [
          {
            id: `${TYPE}.note`,
            paneId: '',
            position: 'bottom_center',
            columns: 1,
            rows: 1,
            frameWidth: 0,
            borderWidth: 0,
            cells: [[{ text, hAlign: 'left', vAlign: 'center', textSize: 'small', fontFamily: 'default', bold: false, italic: false }]],
            merges: [],
          },
        ],
        series: [
          {
            id: stableSeriesId({ instanceId: TYPE, kind: 'columns', title: 'Mentions', ordinal: 0 }),
            title: 'Mentions',
            paneId: '',
            kind: 'columns',
            points,
            style: { color: '#7c6cf0', width: 1, lineStyle: 'solid' },
          },
        ],
      });
    };

    const load = async () => {
      const current = ++generation;
      const target = ctx;
      if (!target) return;
      counts = new Map();
      problem = '';
      loading = false;

      // One value per day cannot be split over intraday bars without showing the future.
      if (!/^1?D$/.test(target.timeframe)) {
        problem = 'AssetFeed mentions are daily: switch the chart to 1D.';
        notify(problem);
        draw();
        return;
      }

      target.setStatus('loading');
      loading = true;
      let error = '';
      let loaded = new Map<string, number>();
      try {
        const response = await request(`/api/assetfeed/mentions?symbol=${encodeURIComponent(target.symbol)}&days=${days}`);
        const body = await response.json();
        if (response.ok) {
          loaded = new Map(
            (body.series as Array<{ date: string; value: number | null }>)
              .filter((point) => typeof point.value === 'number')
              .map((point) => [point.date, point.value as number]),
          );
        } else {
          error = body.error || `AssetFeed mentions: HTTP ${response.status}`;
        }
      } catch {
        error = 'AssetFeed mentions: the local server did not answer.';
      }
      if (current !== generation) return;

      loading = false;
      counts = loaded;
      problem = error;
      if (error) notify(error);
      draw();
      target.setStatus('idle');
    };

    const read = (inputs: Record<string, InputValue>) => {
      days = DAYS.includes(String(inputs.days)) ? String(inputs.days) : DEFAULT_DAYS;
    };

    return {
      start: (context, inputs) => {
        ctx = context;
        read(inputs);
        void load();
      },
      onBars: draw,
      onViewport: () => {},
      setInputs: (inputs) => {
        read(inputs);
        void load();
      },
      suspend: () => {},
      resume: draw,
      stop: () => {
        generation++;
        ctx = null;
      },
    };
  };

  registerNativeIndicator({
    type: TYPE,
    title: 'AssetFeed mentions',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [{ key: 'days', title: 'Days to request', type: 'string', defval: DEFAULT_DAYS, options: DAYS }],
    defaultInputs: () => ({ days: DEFAULT_DAYS }),
    create,
  });
}
