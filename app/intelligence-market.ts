import { validAsset } from "./markets.ts";
import {
  correlation,
  indicators,
  orderFlow,
  walkForward,
  type Bar,
} from "./intelligence.ts";
const periods = new Map([
  ["1m", 1],
  ["5m", 5],
  ["15m", 15],
  ["1h", 60],
  ["4h", 240],
  ["1d", 1440],
]);
export const marketTools = [
  "market_snapshot",
  "get_candles",
  "get_orderflow",
  "get_indicators",
  "get_correlations",
  "get_market_regime",
  "walk_forward",
];
function integer(v: unknown, min: number, max: number) {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
    throw Error("Invalid numeric bounds");
  return v;
}
import { historyBars, recentTrades } from "./market-cache.ts";
import { scan } from "./market-scan.ts";
export async function analyze(input: Record<string, unknown>) {
  const { op, asset, interval = "1m" } = input;
  if (
    !validAsset(asset) ||
    typeof interval !== "string" ||
    !periods.has(interval)
  )
    throw Error("Invalid asset or interval");
  const step = periods.get(interval)! * 60000;
  const snapshot = op === "market_snapshot";
  const historical = op === "walk_forward";
  const serverNow = Date.now();
  const until =
    historical && input.end !== undefined
      ? integer(input.end, 1, serverNow)
      : serverNow;
  const boundary = Math.floor(until / step) * step - 1;
  const limit = integer(
    input.limit ?? (historical ? 556 : 120),
    historical ? 50 : 1,
    1000,
  );
  async function candles(base: string) {
    const bars: Bar[] = await historyBars(
      base,
      interval as string,
      step,
      boundary,
      limit,
    );
    return bars;
  }
  async function flow() {
    const trades = await recentTrades(asset as string);
    if (!trades.length) throw Error("No trades available");
    return orderFlow(trades.slice(-limit));
  }
  if (op === "get_orderflow") return { asset, ...(await flow()) };
  if (op === "get_correlations") {
    if (!validAsset(input.other)) throw Error("Supply a second asset");
    const [a, b] = await Promise.all([candles(asset), candles(input.other)]);
    return { asset, other: input.other, interval, ...correlation(a, b) };
  }
  const [bars, activity, snapshotData] = await Promise.all([
    candles(asset),
    snapshot ? flow() : undefined,
    snapshot ? scan({ asset, op }) : undefined,
  ]);
  if (op === "get_candles") return { asset, interval, bars };
  if (historical) {
    const train = integer(input.train ?? 180, 30, 800),
      test = integer(input.test ?? 60, 10, 500);
    if (Math.floor((bars.length - train - 16) / test) > 20)
      throw Error("Use at most 20 test windows");
    return {
      interval,
      ...walkForward(
        bars,
        asset,
        train,
        test,
        integer(input.slippageBps ?? 2, 0, 100),
      ),
    };
  }
  const metrics = {
    ...indicators(bars),
    vwapMethod: "HLC3 weighted by base volume (estimate)",
  };
  if (activity && snapshotData)
    return {
      ...snapshotData.markets[0],
      ...metrics,
      interval,
      lastTrade: activity.trades.at(-1),
      recent: bars.slice(-5),
    };
  return { asset, interval, ...metrics };
}
