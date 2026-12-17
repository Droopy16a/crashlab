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
import { request } from "./market-cache.ts";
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
  const serverNow =
    op === "get_orderflow" ? Date.now() : (await request("time")).serverTime;
  if (!Number.isSafeInteger(serverNow))
    throw Error("Exchange clock unavailable");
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
    const data = await request(
      "klines?symbol=" +
        encodeURIComponent(base) +
        "USDT&interval=" +
        interval +
        "&limit=" +
        limit +
        "&endTime=" +
        boundary,
    );
    const bars: Bar[] = data.map(([time, o, h, l, c, v, end, q]: number[]) => ({
      time,
      end,
      open: +o,
      high: +h,
      low: +l,
      close: +c,
      volume: +v,
      quoteVolume: +q,
    }));
    if (
      !bars.length ||
      bars.some(
        (b, i) =>
          !Object.values(b).every(Number.isFinite) ||
          b.low <= 0 ||
          b.end > boundary ||
          b.end !== b.time + step - 1 ||
          (i > 0 && b.time - bars[i - 1].time !== step),
      )
    )
      throw Error("Incomplete Binance history");
    return bars;
  }
  async function flow() {
    const data = await request(
      "trades?symbol=" +
        encodeURIComponent(asset as string) +
        "USDT&limit=" +
        (snapshot ? 100 : limit),
    );
    if (!data.length) throw Error("No trades available");
    return orderFlow(
      data.map(
        (r: {
          price: string;
          qty: string;
          time: number;
          isBuyerMaker: boolean;
        }) => ({
          price: +r.price,
          quantity: +r.qty,
          time: r.time,
          buyerMaker: r.isBuyerMaker,
        }),
      ),
    );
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
  const metrics = indicators(bars);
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
