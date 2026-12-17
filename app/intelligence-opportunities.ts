import { tape, request } from "./market-cache.ts";
import { scan, symbols } from "./market-scan.ts";
import {
  aggregate,
  structure,
  evaluate,
  streak,
} from "./intelligence-model.ts";
import { correlation, type Bar } from "./intelligence.ts";
import { recordEvent, review } from "./journal.ts";

const hour = 3600000;
const hourly = new Map<string, { boundary: number; bars: Promise<Bar[]> }>();
function history(asset: string, asOf: number) {
  const boundary = Math.floor((asOf + 1) / hour) * hour;
  const cached = hourly.get(asset);
  if (cached?.boundary === boundary) return cached.bars;
  if (hourly.size >= 48) hourly.delete(hourly.keys().next().value!);
  const bars = request(
    "klines?symbol=" +
      encodeURIComponent(asset) +
      "USDT&interval=1h&limit=100&endTime=" +
      (boundary - 1),
  )
    .then((raw: number[][]) => {
      const rows = raw.map(([time, o, h, l, c, v, end, q]) => ({
        time,
        open: +o,
        high: +h,
        low: +l,
        close: +c,
        volume: +v,
        end,
        quoteVolume: +q,
      }));
      if (
        rows.at(-1)?.end !== boundary - 1 ||
        rows.some(
          (r, i) =>
            !Object.values(r).every(Number.isFinite) ||
            r.end !== r.time + hour - 1 ||
            r.low <= 0 ||
            (i > 0 && r.time !== rows[i - 1].time + hour),
        )
      )
        throw Error("Incomplete hourly history");
      return rows;
    })
    .catch(() => {
      hourly.delete(asset);
      return [];
    });
  hourly.set(asset, { bars, boundary });
  return bars;
}
export const universe = [
  "BTC",
  "ETH",
  "SOL",
  "BNB",
  "XRP",
  "DOGE",
  "ADA",
  "AVAX",
  "LINK",
  "LTC",
  "BCH",
  "DOT",
];
export async function opportunities(
  input: Record<string, unknown>,
  agent: string,
  log: boolean,
) {
  const assets = symbols({ assets: input.assets ?? universe });
  if (
    input.horizonSeconds !== undefined &&
    ![30, 60, 300].includes(input.horizonSeconds as number)
  )
    throw Error("Invalid horizon");
  if (
    input.notional !== undefined &&
    (typeof input.notional !== "number" ||
      !(input.notional > 0 && input.notional <= 1e9))
  )
    throw Error("Invalid notional");
  const params = {
    assets,
    horizonSeconds: input.horizonSeconds,
    notional: input.notional,
    feeBps: input.feeBps,
    op: "scan_markets",
  };
  const tapes = await Promise.all(assets.map(tape));
  const boundary = Math.min(...tapes.map((t) => t.minutes.at(-1)!.end));
  const hours = await Promise.all(
    assets.map((asset) => history(asset, boundary)),
  );
  const snapshot = await scan(params);
  const { horizonSeconds, asOf, notional } = snapshot;
  const series = tapes.map((t) =>
    t.minutes.filter((x) => x.end <= snapshot.markets[0].asOf),
  );
  const profile = agent ? review(agent) : undefined;
  const memory = profile?.trades ?? [];
  const markets = snapshot.markets.map((m, i) => {
    const minutes = series[i],
      seconds = tapes[i].seconds.filter((x) => x.end <= asOf);
    const higher = hours[i].filter((x) => x.end <= m.asOf);
    const levels = {
      "1m": structure(minutes),
      "5m": structure(aggregate(minutes, 5)),
      "15m": structure(aggregate(minutes, 15)),
      "1h": structure(higher),
      "4h": structure(aggregate(higher, 240)),
    };
    const peers = series
      .flatMap((rows, j) =>
        j === i
          ? []
          : [
              {
                asset: assets[j],
                r: correlation(minutes.slice(-61), rows.slice(-61)).pearson,
              },
            ],
      )
      .sort((a, b) => Math.abs(b.r ?? 0) - Math.abs(a.r ?? 0));
    const costs = { long: m.long.roundTripBps, short: m.short.roundTripBps };
    const analysis = evaluate(
      horizonSeconds === 30 ? seconds : minutes,
      horizonSeconds,
      costs.long,
      costs.short,
    );
    const prior = memory.filter(
      (x) => x.asset === m.asset && x.regime === m.regime,
    );
    const directions = (["long", "short"] as const).map((key) => {
      const side = key === "long" ? "Long" : "Short";
      const before = prior.filter((x) => x.side === side);
      return {
        asset: m.asset,
        side,
        costBps: costs[key],
        ...analysis[key],
        memory: {
          exits: before.length,
          net: before.reduce((s, x) => s + x.pnl, 0),
        },
      };
    });
    const candidate = directions.find((d) => (d.meanBps ?? 0) > 0);
    const {
      asset,
      regime,
      ema9,
      ema21,
      interval,
      price,
      flow,
      publicDepth,
      rsi14,
      volatilityPct,
    } = m;
    if (log)
      recordEvent(agent, "scan_opportunities", asset, {
        asset,
        regime,
        ema9,
        ema21,
        interval,
        price,
        flow,
        publicDepth,
        rsi14,
        volatilityPct,
        asOf: m.asOf,
        horizonSeconds,
        candidate,
        notional,
      });
    return {
      asset,
      regime,
      price,
      buyShare: flow.buyShare,
      persistence: streak(seconds),
      levels,
      relative60sBps: m.windows[60].returnBps - snapshot.breadth60s.meanBps,
      peers,
      forward: analysis.forward,
      directions,
    };
  });
  const cash = { asset: "USDT", side: "Cash", meanBps: 0, costBps: 0 };
  const ranking = [
    cash,
    ...markets.flatMap((m) =>
      m.directions.map((d) => ({
        asset: d.asset,
        side: d.side,
        meanBps: d.meanBps ?? null,
        costBps: d.costBps,
      })),
    ),
  ].sort((a, b) => (b.meanBps ?? -Infinity) - (a.meanBps ?? -Infinity));
  return {
    asOf,
    horizonSeconds,
    notional,
    ranking,
    accuracy: profile ? { flow: profile.flow, ema: profile.ema } : undefined,
    markets,
    method:
      "Historical means after current public round-trip cost. Match signs of momentum and taker delta over 30s for 30s forecasts or 5m otherwise. Wilson 95% win intervals assume independent trials. Forward uses trailing 30% with expanding training and cash when both means are negative. Memory covers last 50 profile exits. Estimates only.",
  };
}
