import { readTrades } from "./archive.ts";
import { start, type Asset, type Candle } from "./market.ts";
import { historical, type Scenario } from "./scenarios.ts";

export type Tick = {
  us: number;
  id: number;
  price: number;
  quantity: number;
  buyerMaker: boolean;
};
export type Tape = {
  asset: Asset;
  rows: Tick[];
  from: number;
  to: number;
  hashes: string[];
};
export type Cursor = { us: number; index: number };
export const minuteUs = 60000000;

export function cursorAt(t: Tape, us: number): Cursor {
  let lo = 0,
    hi = t.rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (t.rows[mid].us <= us) lo = mid + 1;
    else hi = mid;
  }
  return { us, index: lo };
}
export function stepTick(t: Tape, c: Cursor): Cursor {
  const tick = t.rows[c.index];
  return tick
    ? { us: tick.us, index: c.index + 1 }
    : { us: t.to, index: t.rows.length };
}
export function tickTime(us: number) {
  return (
    new Date(Math.floor(us / 1000)).toISOString().slice(0, -1) +
    String(us % 1000).padStart(3, "0") +
    "Z"
  );
}
// Rebuild the forming candle solely from the already delivered prefix, including ties.
export function partialBar(t: Tape, c: Cursor) {
  const minute = Math.floor((c.us - t.from) / minuteUs),
    from = t.from + minute * minuteUs;
  const first = cursorAt(t, from - 1).index;
  if (first >= c.index) return;
  const open = t.rows[first].price;
  const bar: Candle = {
    time: start + minute,
    open,
    high: open,
    low: open,
    close: open,
    volume: 0,
  };
  for (let i = first; i < c.index; i++) {
    const row = t.rows[i];
    bar.high = Math.max(bar.high, row.price);
    bar.low = Math.min(bar.low, row.price);
    bar.close = row.price;
    bar.volume += row.quantity;
  }
  return bar;
}
export function verifyTape(t: Tape, bars: Candle[]) {
  let i = 0;
  for (let us = t.from; us < t.to; us += minuteUs) {
    const bar = bars[start + (us - t.from) / minuteUs];
    const first = i;
    let low = Infinity,
      high = 0,
      volume = 0;
    while (i < t.rows.length && t.rows[i].us < us + minuteUs) {
      const row = t.rows[i++];
      low = Math.min(low, row.price);
      high = Math.max(high, row.price);
      volume += row.quantity;
    }
    if (
      !bar ||
      Math.abs(volume - bar.volume) > Math.max(1e-8, bar.volume * 1e-9) ||
      (i > first &&
        (bar.open !== t.rows[first].price ||
          bar.close !== t.rows[i - 1].price ||
          bar.low !== low ||
          bar.high !== high))
    )
      throw Error(
        "Trades do not match Hyperliquid candles. Supply a complete chronological trade file for this interval.",
      );
  }
  if (i !== t.rows.length) throw Error("Trades outside the replay window.");
}
export async function loadTicks(
  s: Scenario,
  asset: Asset,
  signal: AbortSignal,
  file?: File,
) {
  const from = Date.parse(s.date + "Z");
  let json;
  if (file?.size) {
    if (file.size > 96 * 1024 * 1024)
      throw Error("Use a JSON trade file smaller than 96 MiB.");
    json = await readTrades(
      JSON.parse(await file.text()),
      asset,
      from,
      s.duration,
    );
    signal.throwIfAborted();
  } else {
    const response = await fetch(
      "/api/ticks?" +
        new URLSearchParams({
          asset,
          from: String(from),
          duration: String(s.duration),
        }),
      { signal },
    );
    json = await response.json();
    if (!response.ok) throw Error(json.error);
  }
  const tape: Tape = {
    ...json,
    asset,
    from: from * 1000,
    to: from * 1000 + s.duration * minuteUs,
  };
  const dataset = await historical(s, signal, [asset]);
  verifyTape(tape, dataset.prices[asset]);
  dataset.id += "-" + asset + "-" + tape.hashes.join("-");
  return { ...dataset, tape };
}
