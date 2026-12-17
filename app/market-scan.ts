import { liveFees } from "./live-fees.ts";
import { tape } from "./market-cache.ts";
import { indicators } from "./intelligence.ts";
import { validAsset } from "./markets.ts";
import {
  distribution,
  estimate,
  pressure,
  flowWindow,
} from "./market-signals.ts";
import { setTimeout as delay } from "node:timers/promises";

type Input = Record<string, unknown>;
export function symbols(input: Input) {
  const list = input.assets ?? [input.asset];
  if (
    !Array.isArray(list) ||
    !list.length ||
    list.length > 12 ||
    !list.every(validAsset) ||
    new Set(list).size !== list.length
  )
    throw Error("Supply 1–12 distinct base symbols");
  return list;
}
export async function scan(input: Input) {
  const assets = symbols(input);
  const { horizonSeconds = 300, notional = 1000 } = input;
  if (
    typeof horizonSeconds !== "number" ||
    ![30, 60, 300].includes(horizonSeconds) ||
    typeof notional !== "number" ||
    !(notional > 0 && notional <= 1e9)
  )
    throw Error("Invalid horizon or USDT notional");
  const tapes = await Promise.all(assets.map(tape));
  const asOf = Math.min(
    ...tapes.map((t) => Math.floor(t.book!.id / 1000) * 1000 - 1),
  );
  const minuteEnd = Math.min(
    Math.floor((asOf + 1) / 60000) * 60000 - 1,
    ...tapes.map((t) => t.minutes.at(-1)!.end),
  );
  const { feeBps } = liveFees();
  const markets = tapes.map((t, i) => {
    if (
      Date.now() - t.book!.received > 3000 ||
      Date.now() + t.offset - asOf > 4500
    )
      throw Error("Stale market data for " + assets[i]);
    const sec = t.seconds.filter(
        (b) => b.end <= asOf && b.time > (t.start ?? Infinity),
      ),
      min = t.minutes.filter((b) => b.end <= minuteEnd);
    if (min.at(-1)?.end !== minuteEnd) throw Error("Unaligned market data");
    function windowOf(rows: typeof sec, n: number) {
      const coverageSeconds = Math.min(rows.length, n);
      if (coverageSeconds < n)
        return {
          coverageSeconds,
          from: rows[0]?.time ?? null,
          to: asOf,
          buyShare: null,
          count: null,
          buy: null,
          sell: null,
          delta: null,
          returnBps: null,
          realizedVolBps: null,
        };
      return { coverageSeconds, ...flowWindow(rows, n) };
    }
    const flow = windowOf(sec, 15),
      prior = windowOf(sec.slice(0, -15), 15);
    const accelerationBps =
      flow.returnBps !== null && prior.returnBps !== null
        ? flow.returnBps - prior.returnBps
        : null;
    const long = estimate(t.book!, true, notional, feeBps),
      short = estimate(t.book!, false, notional, feeBps);
    const costs = { long: long.roundTripBps, short: short.roundTripBps };
    const detailed =
      input.op !== "scan_markets" && input.op !== "wait_for_market_event";
    const windows = Object.fromEntries(
      [1, 5, 15, 30, 60, 300].map((n) => {
        const f = windowOf(sec, n);
        return [
          n,
          detailed
            ? { ...f, ...pressure(t.history, n) }
            : {
                coverageSeconds: f.coverageSeconds,
                buyShare: f.buyShare,
                delta: f.delta,
                returnBps: f.returnBps,
                realizedVolBps: f.realizedVolBps,
              },
        ];
      }),
    );
    const model = indicators(min.slice(-120));
    return {
      asset: assets[i],
      interval: "1m",
      ...model,
      price: sec.at(-1)?.close ?? t.last!.price,
      flowCoverageSeconds: sec.length,
      vwapMethod: "HLC3 weighted by base volume (estimate)",
      flow,
      windows,
      accelerationBps,
      exhaustion:
        prior.returnBps !== null &&
        flow.returnBps !== null &&
        prior.delta !== null &&
        flow.delta !== null &&
        prior.returnBps * flow.returnBps > 0 &&
        Math.abs(flow.returnBps) < Math.abs(prior.returnBps) / 2 &&
        Math.abs(flow.delta) < Math.abs(prior.delta),
      publicDepth: { ...t.history.at(-1)!, ...pressure(t.history, 15) },
      long,
      short,
      outcomes: (input.op === "validate_signal"
        ? [30, 60, 300]
        : [horizonSeconds]
      ).map((h) => distribution(h === 30 ? sec : min, h, costs)),
      recent: detailed ? min.slice(-5) : undefined,
    };
  });
  const returns = markets
    .map((m) => m.windows[60].returnBps)
    .filter((x) => x !== null);
  return {
    asOf,
    notional,
    horizonSeconds,
    source:
      "Hyperliquid perps · flow from recent prints and WebSocket trades, null until complete. Minute analogues use returns and volatility only · closed seconds, 1m indicators and latest public depth (received on server). Flow and depth changes in base units. Net estimates include spread, impact and " +
      feeBps +
      " bps each way. Historical analogues are descriptive only.",
    breadth60s: {
      up: returns.filter((x) => x > 0).length,
      down: returns.filter((x) => x < 0).length,
      meanBps: returns.length
        ? returns.reduce((a, b) => a + b) / returns.length
        : null,
    },
    markets,
  };
}
type Market = Awaited<ReturnType<typeof scan>>["markets"][number];
type Mark = { agent: string; asset: string; id: number; pnl: number };
let marks: Mark[] = [],
  marked = 0;
export function updateMarks(rows: unknown) {
  marks = Array.isArray(rows)
    ? rows
        .slice(0, 500)
        .filter(
          (r) =>
            r &&
            typeof r.agent === "string" &&
            validAsset(r.asset) &&
            Number.isSafeInteger(r.id) &&
            Number.isFinite(r.pnl),
        )
    : [];
  marked = Date.now();
}
export const events = [
  "flow_reversal",
  "price_move",
  "volatility_expansion",
  "liquidity_drop",
  "regime_change",
  "profitability",
];
export function changes(a: Market, b: Market, priceBps: number) {
  const x = a.flow.buyShare,
    y = b.flow.buyShare;
  const depth = (m: Market) => m.publicDepth.asks + m.publicDepth.bids;
  const vol = (m: Market) => m.windows[30].realizedVolBps;
  return [
    x !== null &&
      y !== null &&
      ((x >= 0.6 && y <= 0.4) || (x <= 0.4 && y >= 0.6)),
    Math.abs(b.price / a.price - 1) * 10000 >= priceBps,
    vol(b) != null && vol(a) != null && vol(b)! >= Math.max(1, vol(a)! * 1.5),
    depth(b) <= depth(a) * 0.7,
    a.regime !== b.regime,
  ].flatMap((hit, i) => (hit ? [events[i]] : []));
}
export async function waitForEvent(
  input: Input,
  actor: string,
  signal: AbortSignal,
) {
  const { timeoutSeconds = 30, priceBps = 10, events: wanted = events } = input;
  if (
    typeof timeoutSeconds !== "number" ||
    !(timeoutSeconds >= 1 && timeoutSeconds <= 120) ||
    typeof priceBps !== "number" ||
    !(priceBps > 0 && priceBps <= 10000) ||
    !Array.isArray(wanted) ||
    !wanted.length ||
    !wanted.every((x) => events.includes(x))
  )
    throw Error("Invalid market event or threshold");
  const positions = () =>
    Date.now() - marked < 3000 ? marks.filter((m) => m.agent === actor) : [];
  const initial = await scan(input),
    baseline = positions();
  const until = Date.now() + timeoutSeconds * 1000;
  do {
    await delay(500, undefined, { signal });
    const current = await scan(input);
    const triggered = current.markets.flatMap((m, i) => {
      const hits = changes(initial.markets[i], m, priceBps);
      const crossed = positions().filter(
        (p) =>
          p.asset === m.asset &&
          baseline.some(
            (q) =>
              q.id === p.id && q.asset === p.asset && q.pnl > 0 !== p.pnl > 0,
          ),
      );
      if (crossed.length) hits.push("profitability");
      return hits
        .filter((x) => wanted.includes(x))
        .map((event) => ({
          asset: m.asset,
          event,
          positions: event === "profitability" ? crossed : undefined,
        }));
    });
    if (triggered.length) return { ...current, triggered, timedOut: false };
  } while (Date.now() < until);
  return { timedOut: true, triggered: [], markets: [] };
}
