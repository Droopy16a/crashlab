import type { Bar } from "./intelligence.ts";
import type { Sample } from "./market-signals.ts";
export function aggregate(bars: Bar[], minutes: number) {
  const size = minutes * 60000,
    grouped: Bar[] = [];
  let current: Bar | undefined;
  for (const b of bars) {
    if (b.time % size === 0) current = { ...b };
    else if (current && b.time === current.end + 1) {
      current.high = Math.max(current.high, b.high);
      current.low = Math.min(current.low, b.low);
      current.close = b.close;
      current.volume += b.volume;
      current.quoteVolume += b.quoteVolume;
      current.end = b.end;
    } else current = undefined;
    if (current && current.end === current.time + size - 1)
      grouped.push(current);
  }
  return grouped;
}
export function structure(bars: Bar[]) {
  if (bars.length < 21) return null;
  const last = bars.at(-1)!,
    prior = bars.slice(-21, -1);
  const support = Math.min(...prior.map((b) => b.low)),
    resistance = Math.max(...prior.map((b) => b.high));
  const state =
    last.close > resistance
      ? "Breakout"
      : last.close < support
        ? "Breakdown"
        : last.high > resistance && last.low < support
          ? "Both levels rejected"
          : last.high > resistance
            ? "Failed breakout"
            : last.low < support
              ? "Failed breakdown"
              : "Inside range";
  return {
    end: last.end,
    support,
    resistance,
    state,
    changeBps: (last.close / prior[0].close - 1) * 10000,
  };
}
export function streak(bars: Sample[]) {
  let direction = 0,
    windows = 0;
  for (let i = bars.length; i >= 15 && windows < 20; i -= 15) {
    const delta = bars
      .slice(i - 15, i)
      .reduce((sum, b) => sum + 2 * b.buy - b.volume, 0);
    const side = Math.sign(delta);
    if (!side || (direction && direction !== side)) break;
    direction = side;
    windows++;
  }
  return {
    side: direction > 0 ? "Buy" : direction < 0 ? "Sell" : "Neutral",
    seconds: 15 * windows,
  };
}
function key(rows: Sample[], i: number, n: number) {
  const slice = rows.slice(i - n, i);
  return (
    Math.sign(slice.at(-1)!.close - slice[0].open) +
    "/" +
    (slice.every((x) => Number.isFinite(x.buy))
      ? Math.sign(slice.reduce((s, b) => s + 2 * b.buy - b.volume, 0))
      : "unknown")
  );
}
export function stats(moves: number[]) {
  const n = moves.length;
  if (!n) return { n, meanBps: null, winShare: null, winInterval95: null };
  const p = moves.filter((x) => x > 0).length / n,
    z = 1.96,
    scale = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / scale,
    width = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / scale;
  return {
    n,
    meanBps: moves.reduce((a, b) => a + b) / n,
    winShare: p,
    winInterval95: [Math.max(0, center - width), Math.min(1, center + width)],
  };
}
// Each test uses only observations settled before its feature window.
// The current cost is a constant stress assumption across this comparison.
export function evaluate(
  rows: Sample[],
  seconds: number,
  long: number | null,
  short: number | null,
) {
  const h = seconds === 30 ? 30 : seconds / 60,
    n = seconds === 30 ? 30 : 5;
  if (rows.length < n)
    return {
      long: stats([]),
      short: stats([]),
      forward: { ...stats([]), cash: 0 },
    };
  const target = key(rows, rows.length, n);
  const samples = new Map<string, { end: number; move: number }[]>();
  const tests: number[] = [];
  for (let i = n; i + h <= rows.length - n; i += h) {
    const k = key(rows, i, n),
      list = samples.get(k) ?? [];
    const move = (rows[i + h - 1].close / rows[i - 1].close - 1) * 10000;
    if (i >= rows.length * 0.7) {
      const train = list.filter((x) => x.end <= i - n);
      if (train.length >= 5) {
        const avg = train.reduce((s, x) => s + x.move, 0) / train.length;
        tests.push(
          long != null && avg > long
            ? move - long
            : short != null && -avg > short
              ? -move - short
              : 0,
        );
      }
    }
    list.push({ end: i + h, move });
    samples.set(k, list);
  }
  const moves = (samples.get(target) ?? []).map((x) => x.move);
  return {
    long: long == null ? stats([]) : stats(moves.map((x) => x - long)),
    short: short == null ? stats([]) : stats(moves.map((x) => -x - short)),
    forward: { ...stats(tests), cash: tests.filter((x) => x === 0).length },
  };
}
