import { aggregate, epoch, start, type Asset, type Candle } from "./market.ts";
import { cursorAt, minuteUs, type Tape } from "./ticks.ts";
import { observe, defaults, type Scenario } from "./scenarios.ts";
import {
  createAccount,
  executionAt,
  advanceTrades,
  advanceTicks,
  tickAccount,
  engineVersion,
  available,
  report,
  mark,
  place,
  cancel,
  type Execution,
} from "./trades.ts";

type Prices = Record<Asset, Candle[]>;
export type Action = "wait" | "long" | "short" | "flatten";
export const strategies = ["Hold long", "Momentum", "Mean reversion"] as const;
type Strategy = (typeof strategies)[number] | "External";

// Identification only. This never enters an agent observation or action rule.
function fingerprint(data: Candle[], stop: number) {
  let hash = 2166136261;
  for (let i = 0; i < stop; i++) {
    const c = data[i];
    for (const ch of [c.time, c.open, c.high, c.low, c.close, c.volume].join(
      ",",
    ) + ";")
      hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// Each closure owns one account and clock. The price tape stays private.
export function createRun(
  prices: Prices,
  asset: Asset,
  duration: number,
  capital: number,
  execution: Partial<Execution> = {},
  scenario: Scenario = { ...defaults, duration },
  trades?: Tape,
) {
  const tape = prices[asset],
    stop = start + duration;
  if (
    !Number.isInteger(duration) ||
    duration < 1 ||
    duration > 2880 ||
    tape.length < stop ||
    !Number.isFinite(capital) ||
    capital <= 0
  )
    throw new RangeError("Invalid benchmark bounds");
  let account = trades
    ? tickAccount(trades, capital, execution)
    : createAccount(
        capital,
        scenario.source === "historical" ? "USDT" : "USD",
        execution,
        start,
      );
  let clock = start;
  function state() {
    const signal = observe(scenario, clock);
    const visible = Math.min(clock, signal.clock);
    const price = tape[visible - 1].close;
    const equity = report(account, { [asset]: price }).equity;
    const active = account.positions.find((p) => p.entry);
    return {
      clock,
      visible,
      asset,
      price,
      status: signal.status,
      offline: signal.offline,
      duplicate: signal.duplicate,
      deliveries: signal.deliveries,
      equity,
      balance: account.balance,
      available: available(account),
      side: active?.side ?? null,
      pending: account.positions.some((p) => !p.entry),
      done: clock >= stop,
    };
  }
  type Observation = ReturnType<typeof state>;
  const trajectory: {
    state: Observation;
    action: Action;
    fraction: number;
    leverage: number;
    reward: number;
    next: Observation;
    done: boolean;
    result: string;
  }[] = [];
  function step(action: Action, minutes = 1, fraction = 0.1, leverage = 1) {
    if (clock >= stop) throw new Error("Session complete");
    if (
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 240 ||
      !Number.isFinite(fraction) ||
      fraction <= 0 ||
      fraction > 1 ||
      !Number.isInteger(leverage) ||
      leverage < 1 ||
      leverage > 20
    )
      throw new RangeError("Invalid step parameters");
    const before = state();
    const current = tape[clock - 1].close;
    let result = "wait";
    const previous = account;
    if (action !== "wait") {
      if (before.offline) result = "offline";
      else if (action === "flatten") {
        for (const p of previous.positions)
          account = p.entry
            ? mark(account, asset, current, p.id)
            : cancel(account, p.id);
        result = account === previous ? "unchanged" : "flatten requested";
      } else if (account.positions.length) result = "already allocated";
      else {
        const margin = Math.floor(available(account) * fraction * 100) / 100;
        account = place(
          account,
          {
            asset,
            kind: "Market",
            target: current,
            side: action === "long" ? "Long" : "Short",
            margin,
            leverage,
          },
          current,
        );
        result = account.positions.length
          ? "submitted"
          : account === previous
            ? "rejected"
            : (account.result ?? "rejected");
      }
    }
    const until = Math.min(stop, clock + minutes);
    if (trades) {
      const boundary = trades.from + (until - start) * minuteUs;
      // The next minute's first trade may be exactly on the boundary.
      account = advanceTicks(account, trades, {
        us: boundary,
        index: cursorAt(trades, boundary - 1).index,
      });
    } else account = advanceTrades(account, prices, clock, until);
    clock = until;
    const after = state();
    const row = {
      state: before,
      action,
      leverage,
      fraction,
      result,
      reward: after.equity - before.equity,
      next: after,
      done: after.done,
    };
    trajectory.push(row);
    return row;
  }
  function summary(strategy: Strategy = "External") {
    return {
      ...report(account, { [asset]: tape[clock - 1].close }),
      strategy,
      asset,
      capital,
      clock,
      engineVersion,
      scenario,
      currency: account.currency,
      execution: account.execution,
      dataset: fingerprint(tape, clock),
      resolution: trades ? "trades" : "minutes",
      history: account.history,
      fills: account.fills,
      positions: account.positions,
      trajectory: trajectory.slice(),
    };
  }
  function activity(interval = 1) {
    const observed = state();
    const offset =
      (Date.parse(
        scenario.date + (scenario.date.length === 10 ? "T00:00Z" : "Z"),
      ) -
        epoch) /
        60000 -
      start;
    const bars = aggregate(tape, observed.visible, interval, 259, offset);
    // Executions are priced on the close of the preceding minute.
    const markers: {
      time: number;
      price: number;
      kind: "Long" | "Short" | "Exit";
      id: number;
    }[] = [];
    for (const p of [...account.history, ...account.positions]) {
      if (
        p.opened !== undefined &&
        p.entry !== undefined &&
        p.opened <= observed.visible &&
        p.opened > bars[0].time
      )
        markers.push({
          time: p.opened - 1,
          price: p.entry,
          kind: p.side,
          id: p.id,
        });
      if (
        "closed" in p &&
        p.closed <= observed.visible &&
        p.closed > bars[0].time
      )
        markers.push({
          time: p.closed - 1,
          price: p.exit,
          kind: "Exit",
          id: p.id,
        });
    }
    return {
      state: observed,
      source: scenario.source,
      currency: account.currency,
      bars,
      markers,
      offset,
      interval,
      positions: account.positions.filter(
        (p) => p.opened === undefined || p.opened <= observed.visible,
      ),
      settings: executionAt(account),
      closed: account.history
        .filter((p) => p.closed <= observed.visible)
        .slice(-20)
        .reverse(),
      capital,
      duration,
      seed: scenario.seed,
      event: scenario.event,
      steps: trajectory.length,
      recent: trajectory
        .slice(-20)
        .reverse()
        .map(({ action, result, next, reward, leverage, fraction }) => ({
          action,
          result,
          reward,
          leverage,
          fraction,
          clock: next.clock,
          price: next.price,
          equity: next.equity,
        })),
    };
  }
  return { state, step, summary, activity };
}
export type AgentActivity = ReturnType<
  ReturnType<typeof createRun>["activity"]
> & { id: string };

export type Benchmark = ReturnType<ReturnType<typeof createRun>["summary"]>;

export function benchmark(
  prices: Prices,
  asset: Asset,
  duration: number,
  capital: number,
  execution: Partial<Execution> = {},
  scenario: Scenario = { ...defaults, duration },
  trades?: Tape,
): Benchmark[] {
  return strategies.map((strategy) => {
    const run = createRun(
      prices,
      asset,
      duration,
      capital,
      execution,
      scenario,
      trades,
    );
    while (!run.state().done) {
      const s = run.state();
      const prior = prices[asset][s.visible - 16].close;
      const rising = s.price >= prior;
      const long =
        strategy === "Hold long" ||
        (strategy === "Momentum" ? rising : !rising);
      let action: Action = "wait";
      if (!s.offline && !s.pending) {
        if (!s.side) action = long ? "long" : "short";
        else if ((s.side === "Long") !== long) action = "flatten";
      }
      run.step(action, Math.min(15, duration), 0.2);
    }
    return run.summary(strategy);
  });
}
