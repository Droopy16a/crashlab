import type { Bar } from "./intelligence.ts";
import { sweep, reconcile, type Depth } from "./liquidity.ts";
export type Sample = Bar & { buy: number; count: number };
const bps = (a: number, b: number) => 10000 * (a / b - 1);
export function flowWindow(rows: Sample[], n: number) {
  const bars = rows.slice(-n);
  if (bars.length !== n) throw Error("Insufficient flow history");
  let volume = 0,
    buy = 0,
    count = 0,
    squares = 0,
    prev = rows.at(-n - 1)?.close ?? bars[0].open;
  const start = prev;
  for (const b of bars) {
    volume += b.volume;
    buy += b.buy;
    count += b.count;
    squares += bps(b.close, prev) ** 2;
    prev = b.close;
  }
  return {
    from: bars[0].time,
    to: bars.at(-1)!.end,
    count,
    buy,
    sell: volume - buy,
    delta: 2 * buy - volume,
    buyShare: volume ? buy / volume : null,
    returnBps: bps(prev, start),
    realizedVolBps: Math.sqrt(squares),
  };
}
export function describeBook(d: Depth) {
  const [bid, b] = d.bids[0],
    [ask, a] = d.asks[0];
  const size = (rows: number[][]) => rows.reduce((s, r) => s + r[1], 0);
  const bids = size(d.bids),
    asks = size(d.asks);
  return {
    received: d.received,
    updateId: d.id,
    bid,
    ask,
    bids,
    asks,
    spread: ask - bid,
    spreadBps: bps(ask, bid),
    imbalance: (bids - asks) / (bids + asks),
    microprice: (ask * b + bid * a) / (a + b),
  };
}
export type Observation = ReturnType<typeof describeBook>;
export function pressure(history: Observation[], seconds: number) {
  const last = history.at(-1)!;
  const rows = history.filter(
    (x) => x.received >= last.received - seconds * 1000,
  );
  let bidAdds = 0,
    askAdds = 0,
    bidDrops = 0,
    askDrops = 0,
    persistent = 0;
  for (let i = 1; i < rows.length; i++) {
    const x = rows[i],
      p = rows[i - 1];
    bidAdds += Math.max(0, x.bids - p.bids);
    askAdds += Math.max(0, x.asks - p.asks);
    bidDrops += Math.max(0, p.bids - x.bids);
    askDrops += Math.max(0, p.asks - x.asks);
    if (p.imbalance * last.imbalance > 0) persistent += x.received - p.received;
  }
  const coveredMs = last.received - rows[0].received;
  return {
    coveredMs,
    imbalancePersistence:
      coveredMs && last.imbalance ? persistent / coveredMs : null,
    spreadChangeBps: last.spreadBps - rows[0].spreadBps,
    bidAdds,
    bidDrops,
    askAdds,
    askDrops,
  };
}
export function estimate(
  depth: Depth,
  long: boolean,
  notional: number,
  feeBps = 5,
) {
  const book = reconcile(undefined, depth),
    entry = sweep(book, long, notional),
    exit = sweep(book, !long, entry.quantity, true);
  const complete =
    entry.cost >= notional * (1 - 1e-9) &&
    exit.quantity >= entry.quantity * (1 - 1e-9);
  const fees = (entry.cost + exit.cost) * (feeBps / 10000);
  return {
    complete,
    filled: entry.cost,
    entry: entry.average,
    entryImpactBps: entry.impact,
    exitImpactBps: exit.impact,
    roundTripBps: complete
      ? (((long ? 1 : -1) * (entry.cost - exit.cost) + fees) / entry.cost) *
        10000
      : null,
  };
}
// Match trailing flow, momentum and volatility. Separate outcomes by a full
// horizon and finish all of them before the current feature window starts.
export function distribution(
  bars: Sample[],
  horizonSeconds: number,
  costs: { long: number | null; short: number | null },
) {
  const step = horizonSeconds === 30 ? 1 : 60,
    h = horizonSeconds / step,
    n = step === 1 ? 30 : 5;
  const now = bars.length >= n ? flowWindow(bars, n) : null;
  const candidates = [];
  for (let i = bars.length - n - h; i > n; i -= h) {
    const prior = flowWindow(bars.slice(i - n - 1, i), n);
    if (!now) continue;
    const signed =
      Number.isFinite(now.buyShare) && Number.isFinite(prior.buyShare);
    if (step === 1 && !signed) continue;
    const distance = Math.hypot(
      signed ? (prior.buyShare! - now.buyShare!) / 0.2 : 0,
      (prior.returnBps - now.returnBps) / Math.max(1, now.realizedVolBps),
      Math.log((1 + prior.realizedVolBps) / (1 + now.realizedVolBps)),
    );
    if (distance <= 2)
      candidates.push({
        distance,
        move: bps(bars[i + h - 1].close, bars[i - 1].close),
      });
  }
  const moves = candidates
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 40)
    .map((x) => x.move)
    .sort((a, b) => a - b);
  const matches = moves.length,
    mean = matches ? moves.reduce((s, x) => s + x, 0) / matches : null;
  const net = (cost: number | null, sign: number) =>
    cost === null || mean === null
      ? null
      : {
          meanBps: mean * sign - cost,
          positiveShare: moves.filter((x) => sign * x > cost).length / matches,
        };
  return {
    horizonSeconds,
    asOf: bars.at(-1)?.end ?? null,
    lookbackSeconds: n * step,
    matches,
    meanBps: mean,
    medianBps: matches
      ? (moves[Math.floor(matches / 2)] + moves[Math.ceil(matches / 2) - 1]) / 2
      : null,
    p10Bps: moves[Math.floor(matches * 0.1)] ?? null,
    p90Bps: moves[Math.floor(matches * 0.9)] ?? null,
    longNet: net(costs.long, 1),
    shortNet: net(costs.short, -1),
  };
}
