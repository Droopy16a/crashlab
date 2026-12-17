import { createAccount, mark, place, report } from "./trades.ts";
import { strategies } from "./agents.ts";

export type Bar = {
  time: number;
  end: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
};
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => sum(values) / values.length;
function ema(values: number[], period: number) {
  const alpha = 2 / (period + 1);
  let value = values[0];
  return values.map((x) => (value += alpha * (x - value)));
}
function wilder(values: number[]) {
  return values
    .slice(14)
    .reduce((a, b) => (13 * a + b) / 14, mean(values.slice(0, 14)));
}
export function indicators(bars: Bar[]) {
  if (bars.length < 35) throw new Error("Need at least 35 completed candles");
  const prices = bars.map((b) => b.close);
  const changes = prices.slice(1).map((v, i) => v - prices[i]);
  const gain = wilder(changes.map((x) => Math.max(0, x))),
    loss = wilder(changes.map((x) => Math.max(0, -x)));
  const atr = wilder(
    bars
      .slice(1)
      .map((b, i) => Math.max(b.high, prices[i]) - Math.min(b.low, prices[i])),
  );
  const slow = ema(prices, 26);
  const macd = ema(prices, 12).map((x, i) => x - slow[i]);
  const signal = ema(macd, 9).at(-1)!;
  const returns = changes.map((v, i) => v / prices[i]).slice(-30);
  const avg = mean(returns);
  const volatilityPct =
    100 * Math.sqrt(mean(returns.map((r) => (r - avg) ** 2)));
  const recent = bars.slice(-20);
  const volume = sum(recent.map((b) => b.volume));
  const fast = ema(prices, 9).at(-1)!,
    trend = ema(prices, 21).at(-1)!;
  const regime =
    volatilityPct >= 1
      ? "High volatility"
      : Math.abs(fast - trend) <= atr * 0.5
        ? "Range"
        : fast > trend
          ? "Uptrend"
          : "Downtrend";
  return {
    asOf: bars.at(-1)!.end,
    close: prices.at(-1)!,
    rsi14: gain + loss ? (100 * gain) / (gain + loss) : 50,
    atr14: atr,
    ema9: fast,
    ema21: trend,
    vwap20: volume ? sum(recent.map((b) => b.quoteVolume)) / volume : null,
    macd: macd.at(-1)!,
    signal9: signal,
    histogram: macd.at(-1)! - signal,
    volatilityPct,
    regime,
  };
}

export function correlation(a: Bar[], b: Bar[]) {
  const aligned = new Map(b.map((x) => [x.time, x.close]));
  const pairs = a
    .filter((x) => aligned.has(x.time))
    .map((x) => [x.close, aligned.get(x.time)!]);
  if (pairs.length < 3) throw Error("Insufficient overlapping history");
  const series = [0, 1].map((k) => {
    const r = pairs.slice(1).map((p, i) => p[k] / pairs[i][k] - 1);
    const avg = mean(r);
    return r.map((v) => v - avg);
  });
  const [x, y] = series;
  const norm = Math.sqrt(sum(x.map((v) => v * v)) * sum(y.map((v) => v * v)));
  return {
    observations: x.length,
    pearson: norm ? sum(x.map((v, i) => v * y[i])) / norm : null,
  };
}

export function orderFlow(
  rows: {
    price: number;
    quantity: number;
    buyerMaker: boolean;
    time: number;
  }[],
) {
  const buy = sum(rows.filter((r) => !r.buyerMaker).map((r) => r.quantity));
  const sell = sum(rows.filter((r) => r.buyerMaker).map((r) => r.quantity));
  return {
    from: rows[0].time,
    to: rows.at(-1)!.time,
    buy,
    sell,
    delta: buy - sell,
    buyShare: buy / (buy + sell),
    trades: rows,
  };
}

// Select on the trailing training window. Signals use closed bars and
// execute at the next open. Each test starts flat and closes at its end.
export function walkForward(
  bars: Bar[],
  asset: string,
  train: number,
  test: number,
  costBps: number,
) {
  if (train < 30 || test < 5 || bars.length < train + test + 16)
    throw Error("Insufficient candles for walk-forward windows");
  function evaluate(
    name: (typeof strategies)[number],
    start: number,
    end: number,
  ) {
    let account = createAccount(10000, "USDT", { slippageBps: costBps });
    for (let i = start; i < end; i++) {
      const bar = bars[i];
      account = mark({ ...account, clock: bar.time }, asset, bar.open);
      if ((i - start) % 15 === 0) {
        const rising = bars[i - 1].close >= bars[i - 16].close;
        const side =
          name === "Hold long" || (name === "Momentum" ? rising : !rising)
            ? "Long"
            : "Short";
        const active = account.positions[0];
        if (active && active.side !== side)
          account = mark(account, asset, bar.open, active.id);
        if (!account.positions.length)
          account = place(
            account,
            {
              asset,
              kind: "Market",
              side,
              target: bar.open,
              margin: account.balance * 0.2,
              leverage: 1,
            },
            bar.open,
          );
      }
      account = mark(
        { ...account, clock: bar.end },
        asset,
        bar.close,
        i === end - 1 ? account.positions[0]?.id : undefined,
      );
    }
    const { realized, fees, maxDrawdownPct, trades, winRate, returnPct } =
      report(account);
    return { name, realized, fees, maxDrawdownPct, trades, winRate, returnPct };
  }
  const windows = [];
  for (let i = train + 16; i + test <= bars.length; i += test) {
    const training = strategies
      .map((s) => evaluate(s, i - train, i))
      .sort((a, b) => b.realized - a.realized);
    const results = strategies.map((s) => evaluate(s, i, i + test));
    windows.push({
      trainStart: bars[i - train].time,
      trainEnd: bars[i - 1].end,
      start: bars[i].time,
      end: bars[i + test - 1].end,
      training,
      selected: training[0].name,
      results,
      outcome: results.find((r) => r.name === training[0].name)!,
    });
  }
  const outcomes = windows.map((w) => w.outcome);
  return {
    asset,
    model:
      "Historical candles · 10,000 USDT per window · 20% margin · 1x · 5 bps fees per side · signal every 15 bars",
    slippageBps: costBps,
    net: sum(outcomes.map((o) => o.realized)),
    fees: sum(outcomes.map((o) => o.fees)),
    profitableWindows: outcomes.filter((o) => o.realized > 0).length,
    windows,
  };
}
