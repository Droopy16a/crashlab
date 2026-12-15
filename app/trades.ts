import { sweep, type Liquidity } from "./liquidity.ts";
import type { Cursor, Tape, Tick } from "./ticks.ts";
import type { Asset } from "./market";

export const engineVersion = "1.0.0";
export const fee = 0.0005;
export type Order = {
  asset: Asset;
  side: "Long" | "Short";
  kind: "Market" | "Limit" | "Stop";
  target: number;
  margin: number;
  leverage: number;
  sl?: number;
  tp?: number;
};

// Delays are minutes in candle mode and microseconds in trade mode. Depth is quote notional shared by
// new entries for one instrument in a minute. Zero means uncapped depth.
export const defaultExecution = {
  feeBps: 5,
  spreadBps: 0,
  slippageBps: 0,
  depth: 0,
  latency: 0,
  cancelDelay: 0,
  rejectionPct: 0,
  maxLeverage: 20,
  maxRiskPct: 100,
  seed: 1,
  outageStart: 0,
  outageEnd: 0,
};
export type ExecutionSettings = typeof defaultExecution;
export type Execution = ExecutionSettings & {
  stress?: {
    start: number;
    end: number;
    overrides: Partial<ExecutionSettings>;
  };
};

export type Position = Order & {
  id: number;
  entry?: number;
  requestedMargin?: number;
  impactBps?: number;
  opened?: number;
  readyAt?: number;
  cancelAt?: number;
  closeAt?: number;
  triggered?: boolean;
  exitReason?: string;
  orderId?: number;
  entryTradeId?: number;
  entryFeeBps?: number;
  execution?: ExecutionSettings;
};
export type TradeRecord = Pick<
  Order,
  "asset" | "side" | "margin" | "kind" | "leverage"
> & {
  id: number;
  entry: number;
  exit: number;
  opened: number;
  closed: number;
  impactBps?: number;
  pnl: number;
  fees: number;
  reason: string;
  entryTradeId?: number;
  exitTradeId?: number;
  orderId?: number;
};
type Prices = Partial<Record<Asset, number>>;
export type TickFill = {
  orderId: number;
  tradeId: number;
  us: number;
  price: number;
  quantity: number;
  action: "entry" | "exit";
};
export type Account = {
  books?: Record<string, Liquidity | undefined>;
  fills?: TickFill[];
  tick?: { index: number; asset: Asset };
  currency: "USD" | "USDT";
  capital: number;
  balance: number;
  positions: Position[];
  nextId: number;
  result?: string;
  history: TradeRecord[];
  clock: number;
  execution: Execution;
  rejected: number;
  peak: number;
  maxDrawdownPct: number;
  used: Prices;
  marks: Prices;
};

function checkSettings(s: ExecutionSettings) {
  if (
    (Object.keys(defaultExecution) as (keyof ExecutionSettings)[]).some(
      (key) =>
        !Number.isFinite(s[key]) || Math.abs(s[key]) > Number.MAX_SAFE_INTEGER,
    ) ||
    s.feeBps < 0 ||
    s.feeBps >= 10000 ||
    s.spreadBps < 0 ||
    s.slippageBps < 0 ||
    s.spreadBps / 2 + s.slippageBps >= 10000 ||
    s.depth < 0 ||
    ![s.latency, s.cancelDelay, s.outageStart, s.outageEnd].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !Number.isInteger(s.maxLeverage) ||
    s.maxLeverage < 1 ||
    s.maxLeverage > 20 ||
    s.maxRiskPct <= 0 ||
    s.maxRiskPct > 100 ||
    s.rejectionPct < 0 ||
    s.rejectionPct > 100 ||
    !Number.isSafeInteger(s.seed)
  )
    throw new Error("Invalid execution settings");
}

export function createAccount(
  capital: number,
  currency: Account["currency"],
  execution: Partial<Execution> = {},
  clock = 0,
): Account {
  if (
    !Number.isFinite(capital) ||
    capital <= 0 ||
    !Number.isSafeInteger(clock) ||
    clock < 0
  )
    throw new Error("Invalid account capital or time");
  const config = { ...defaultExecution, ...execution };
  checkSettings(config);
  if (config.stress) {
    const { start, end, overrides } = config.stress;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end <= start
    )
      throw new Error("Invalid stress window");
    checkSettings({ ...config, ...overrides });
    config.stress = { start, end, overrides: { ...overrides } };
  }
  return {
    capital,
    balance: capital,
    currency,
    clock,
    execution: config,
    nextId: 1,
    history: [],
    positions: [],
    rejected: 0,
    peak: capital,
    maxDrawdownPct: 0,
    used: {},
    marks: {},
  };
}
export const initial = createAccount(10000, "USDT");
export function executionAt(a: Account): ExecutionSettings {
  const { stress, ...base } = a.execution;
  return stress && a.clock >= stress.start && a.clock < stress.end
    ? { ...base, ...stress.overrides }
    : base;
}

export function available(a: Account) {
  const limit = Math.min(
    a.balance,
    (a.capital * executionAt(a).maxRiskPct) / 100,
  );
  return Math.max(0, limit - a.positions.reduce((sum, p) => sum + p.margin, 0));
}

const direction = (o: Order) => (o.side === "Long" ? 1 : -1);
const offline = (s: ExecutionSettings, clock: number) =>
  clock >= s.outageStart && clock < s.outageEnd;
const validPrice = (p: number) => Number.isFinite(p) && p > 0;

// Seeded per order rather than per render or quote. Rejected orders consume
// their id so a retry is a different, but still reproducible, experiment.
function draw(seed: number, id: number) {
  let x = (seed ^ Math.imul(id, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export function validate(
  o: Order,
  price: number,
  balance: number,
  s: ExecutionSettings = defaultExecution,
) {
  const d = direction(o);
  if (!validPrice(price)) return "Waiting for a fresh price";
  if (
    !["Long", "Short"].includes(o.side) ||
    !["Limit", "Stop", "Market"].includes(o.kind)
  )
    return "Unknown order type.";
  if (!Number.isFinite(o.margin) || o.margin < 1 || o.margin > balance)
    return "Margin must be at least 1 and cannot exceed the available balance.";
  if (
    !Number.isInteger(o.leverage) ||
    o.leverage < 1 ||
    o.leverage > s.maxLeverage
  )
    return "Choose leverage from 1× to " + s.maxLeverage + "×.";
  if (!validPrice(o.target)) return "Enter a valid entry price.";
  const target = o.kind === "Market" ? price : o.target;
  const above = o.kind === "Stop" ? d === 1 : d === -1;
  if (o.kind !== "Market" && (above ? target <= price : target >= price))
    return (
      o.kind + " price must be " + (above ? "above" : "below") + " market."
    );
  for (const [name, value, sign] of [
    ["Stop loss", o.sl, -1],
    ["Take profit", o.tp, 1],
  ] as const) {
    if (
      value !== undefined &&
      (!validPrice(value) || (value - target) * d * sign <= 0)
    )
      return (
        name + " must be " + (d * sign > 0 ? "above" : "below") + " entry."
      );
  }
  const entry = o.kind === "Market" ? executionPrice(price, d, s) : target;
  const p = { ...o, entry };
  if (profit(p, target, s) <= -o.margin)
    return "Execution costs exceed isolated margin.";
  if (o.sl !== undefined && profit(p, o.sl, s) <= -o.margin)
    return "Stop loss must trigger before liquidation.";
}

type Valuation = Order &
  Pick<Position, "entry" | "entryFeeBps" | "execution" | "exitReason">;
export function executionPrice(
  mid: number,
  direction: number,
  s: ExecutionSettings,
) {
  return mid * (1 + (direction * (s.spreadBps / 2 + s.slippageBps)) / 10000);
}
export function liquidation(
  o: Valuation,
  entry: number,
  s = o.execution ?? defaultExecution,
) {
  const d = direction(o);
  const entryRate = (o.entryFeeBps ?? s.feeBps) / 10000;
  const exitRate = s.feeBps / 10000;
  return Math.max(
    0,
    (entry * (d + entryRate - 1 / o.leverage)) /
      ((d - exitRate) * executionPrice(1, -d, s)),
  );
}

// Entry and estimated exit fees are charged together on settlement. Isolated
// losses are capped at margin, including gaps and both sides of commission.
export function profit(
  p: Valuation,
  price: number,
  s = p.execution ?? defaultExecution,
) {
  if (!p.entry) return 0;
  if (p.exitReason === "Liquidated") return -p.margin;
  const d = direction(p);
  const units = (p.margin * p.leverage) / p.entry;
  const exit = executionPrice(price, -d, s);
  const costs =
    ((p.entryFeeBps ?? s.feeBps) * p.entry + s.feeBps * exit) / 10000;
  return Math.max(-p.margin, units * ((exit - p.entry) * d - costs));
}

function valuation(a: Account, prices: Prices) {
  const settings = executionAt(a);
  let unrealized = 0;
  for (const p of a.positions)
    if (p.entry)
      unrealized += profit(
        p,
        prices[p.asset] ?? a.marks[p.asset] ?? p.entry,
        settings,
      );
  const equity = a.balance + unrealized;
  const peak = Math.max(a.peak, equity);
  const maxDrawdownPct = Math.max(
    a.maxDrawdownPct,
    ((peak - equity) * 100) / peak,
  );
  return { unrealized, equity, peak, maxDrawdownPct };
}
function snapshot(a: Account, prices: Prices) {
  const { peak, maxDrawdownPct } = valuation(a, prices);
  return { ...a, marks: { ...a.marks, ...prices }, peak, maxDrawdownPct };
}
export function report(a: Account, prices: Prices = {}) {
  const stats = valuation(a, prices);
  const wins = a.history.filter((t) => t.pnl > 0).length;
  const trades = a.history.length;
  const fees =
    a.history.reduce((sum, t) => sum + t.fees, 0) +
    a.positions.reduce(
      (sum, p) =>
        sum +
        (p.entry ? (p.margin * p.leverage * (p.entryFeeBps ?? 0)) / 10000 : 0),
      0,
    );
  return {
    ...stats,
    realized: a.balance - a.capital,
    returnPct: ((stats.equity - a.capital) * 100) / a.capital,
    fees,
    trades,
    wins,
    winRate: trades ? (wins * 100) / trades : 0,
    available: available(a),
    rejected: a.rejected,
  };
}

function reject(a: Account, reason: string) {
  return {
    ...a,
    nextId: a.nextId + 1,
    rejected: a.rejected + 1,
    result: "Order rejected · " + reason,
  };
}

export function place(a: Account, o: Order, price: number): Account {
  const s = executionAt(a);
  if (a.tick && o.asset !== a.tick.asset) return a;
  if (validate(o, price, available(a), s)) return a;
  if (offline(s, a.clock)) return reject(a, "Exchange unavailable");
  if (draw(s.seed, a.nextId) < s.rejectionPct / 100)
    return reject(a, "Simulated rejection");
  // Only accept order intent; execution state is always assigned here.
  const { asset, side, kind, margin, leverage, target, sl, tp } = o;
  const order: Position = {
    asset,
    side,
    kind,
    margin,
    leverage,
    target,
    sl,
    tp,
    id: a.nextId,
    readyAt: a.clock + s.latency,
  };
  const next = {
    ...a,
    nextId: a.nextId + 1,
    positions: [order, ...a.positions],
    result: undefined,
  };
  if (a.tick || o.kind !== "Market" || s.latency) return next;
  return snapshot(processQuote(next, o.asset, price), { [o.asset]: price });
}

function closeRecord(
  p: Position,
  price: number,
  s: ExecutionSettings,
  closed: number,
  reason: string,
): TradeRecord {
  const entry = p.entry!;
  const exit = executionPrice(price, -direction(p), s);
  const fees =
    (p.margin *
      p.leverage *
      ((p.entryFeeBps ?? s.feeBps) + (s.feeBps * exit) / entry)) /
    10000;
  return {
    id: p.id,
    asset: p.asset,
    side: p.side,
    kind: p.kind,
    margin: p.margin,
    leverage: p.leverage,
    opened: p.opened!,
    closed,
    entry,
    exit,
    fees,
    reason,
    pnl: profit(p, price, s),
  };
}

// Merge only unchanged slices of the same parent order. Notional divided by
// acquired base units is the volume-weighted price, including modeled impact.
function combineEntries(lots: Position[]) {
  const grouped: Position[] = [],
    index = new Map<number, number>();
  for (const p of lots) {
    if (
      !p.entry ||
      p.orderId === undefined ||
      p.closeAt !== undefined ||
      p.exitReason
    ) {
      grouped.push(p);
      continue;
    }
    const i = index.get(p.orderId);
    if (i === undefined) {
      index.set(p.orderId, grouped.length);
      grouped.push(p);
      continue;
    }
    const prior = grouped[i];
    if (prior.sl !== p.sl || prior.tp !== p.tp) {
      grouped.push(p);
      continue;
    }
    const margin = prior.margin + p.margin;
    grouped[i] = {
      ...p,
      margin,
      entry: margin / (prior.margin / prior.entry! + p.margin / p.entry),
      entryFeeBps:
        ((prior.entryFeeBps ?? 0) * prior.margin +
          (p.entryFeeBps ?? 0) * p.margin) /
        margin,
    };
  }
  return grouped;
}

// Entries consume shared depth FIFO. Each partial fill becomes its own
// isolated lot in candle mode. Trade mode shares print volume with exits.
function processQuote(
  a: Account,
  asset: Asset,
  price: number,
  closeId?: number,
  tick?: Tick,
  fills?: TickFill[],
): Account {
  if (!validPrice(price)) return a;
  const s = executionAt(a);
  if (offline(s, a.clock))
    return closeId === undefined ? a : { ...a, result: "Exchange unavailable" };
  let balance = a.balance,
    nextId = a.nextId,
    used = a.used[asset] ?? 0;
  let book = a.books?.[asset];
  let remaining = tick?.quantity ?? Infinity;
  let changed = false;
  let result: string | undefined;
  const positions: Position[] = [];
  const closed: TradeRecord[] = [];
  for (let i = a.positions.length - 1; i >= 0; i--) {
    let p = a.positions[i];
    if (
      p.asset !== asset ||
      (closeId !== undefined && (closeId !== p.id || !p.entry))
    ) {
      positions.push(p);
      continue;
    }
    const d = direction(p);
    if (!p.entry) {
      if (p.cancelAt !== undefined && a.clock >= p.cancelAt) {
        changed = true;
        result = "Order #" + p.id + " cancelled";
        continue;
      }
      const passive = tick && p.kind === "Limit";
      let fill = passive ? p.target : executionPrice(price, d, s);
      if (
        (p.readyAt ?? 0) > a.clock ||
        (!a.books &&
          p.kind === "Limit" &&
          ((passive ? price : fill) - p.target) * d > 0) ||
        (p.kind === "Stop" && !p.triggered && (price - p.target) * d < 0)
      ) {
        positions.push(p);
        continue;
      }
      if (tick && p.kind === "Stop" && !p.triggered && s.latency) {
        positions.push({ ...p, triggered: true, readyAt: a.clock + s.latency });
        changed = true;
        continue;
      }
      // Resting buys need a sell aggressor. Market buys consume buy-side prints.
      const eligible =
        !tick || tick.buyerMaker === (passive ? d === 1 : d === -1);
      let capacity = eligible
        ? Math.min(
            remaining * fill,
            s.depth ? Math.max(0, s.depth - used) : Infinity,
          )
        : 0;
      if (a.books) {
        const match = sweep(
          book,
          d === 1,
          p.margin * p.leverage,
          false,
          p.kind === "Limit" ? p.target : undefined,
        );
        capacity = match.cost;
        if (capacity > 1e-8) {
          book = match.book;
          fill = match.average;
          p = { ...p, impactBps: match.impact, requestedMargin: p.margin };
        } else if (p.kind === "Market") {
          changed = true;
          result = "No executable depth · order cancelled";
          continue;
        }
      }
      if (capacity <= 1e-8) {
        if (p.kind === "Stop" && !p.triggered) {
          changed = true;
          p = { ...p, triggered: true };
        }
        positions.push(p);
        continue;
      }
      const margin = Math.min(p.margin, capacity / p.leverage);
      used += margin * p.leverage;
      remaining = Math.max(0, remaining - (margin * p.leverage) / fill);
      changed = true;
      const orderId = p.id;
      if (a.books && p.kind !== "Limit" && p.margin - margin > 1e-10) {
        p = { ...p, margin };
        result =
          "Partial fill · " +
          (margin * p.leverage).toFixed(2) +
          " USDT filled · remainder cancelled";
      } else if (p.margin - margin > 1e-10) {
        positions.push({
          ...p,
          ...(a.books
            ? { impactBps: undefined, requestedMargin: undefined }
            : {}),
          margin: p.margin - margin,
          triggered: true,
        });
        p = { ...p, margin, id: nextId++ };
        result = "Partial fill · remainder pending";
      }
      p = {
        ...p,
        entry: fill,
        ...(tick ? { entryTradeId: tick.id, orderId } : {}),
        opened: a.clock,
        entryFeeBps: s.feeBps,
        execution: s,
        cancelAt: undefined,
      };
      if (tick)
        fills?.push({
          action: "entry",
          us: tick.us,
          tradeId: tick.id,
          orderId,
          price: fill,
          quantity: (margin * p.leverage) / fill,
        });
    }
    // Keep the entry rate fixed, but revalue open lots when fees or
    // executable spreads change during a stress window.
    if (
      p.execution?.feeBps !== s.feeBps ||
      p.execution.spreadBps !== s.spreadBps ||
      p.execution.slippageBps !== s.slippageBps
    ) {
      p = { ...p, execution: s };
      changed = true;
    }
    if (closeId === p.id && s.latency && p.closeAt === undefined) {
      p = { ...p, closeAt: a.clock + s.latency };
      result = "Close requested";
      changed = true;
    }
    const pnl = profit(p, price, s);
    const reason =
      pnl <= -p.margin
        ? "Liquidated"
        : (p.exitReason ??
          (p.sl !== undefined && (price - p.sl) * d <= 0
            ? "Stop loss"
            : p.tp !== undefined && (price - p.tp) * d >= 0
              ? "Take profit"
              : (closeId === p.id && p.closeAt === undefined) ||
                  (p.closeAt !== undefined && p.closeAt <= a.clock)
                ? "Closed"
                : ""));
    if (!reason) {
      positions.push(p);
      continue;
    }
    changed = true;
    if (tick) {
      if (
        reason !== "Liquidated" &&
        reason !== "Closed" &&
        s.latency &&
        !p.exitReason
      ) {
        positions.push({
          ...p,
          exitReason: reason,
          closeAt: a.clock + s.latency,
        });
        continue;
      }
      if (
        p.exitReason &&
        reason !== "Liquidated" &&
        p.closeAt !== undefined &&
        p.closeAt > a.clock
      ) {
        positions.push(p);
        continue;
      }
      // Once triggered, keep working the exit even if price recovers.
      const requested = (p.margin * p.leverage) / p.entry!;
      const volume =
        tick.buyerMaker === (d === 1) ? Math.min(requested, remaining) : 0;
      if (volume < requested - 1e-12) {
        const margin = (p.margin * volume) / requested;
        positions.push({ ...p, margin: p.margin - margin, exitReason: reason });
        if (!volume) continue;
        p = { ...p, id: nextId++, margin };
      }
      remaining = Math.max(0, remaining - volume);
    }
    let exit = price,
      impact: number | undefined;
    if (a.books) {
      const requested = (p.margin * p.leverage) / p.entry!;
      const match = sweep(book, d === -1, requested, true);
      if (!match.quantity) {
        positions.push({ ...p, exitReason: reason });
        result = "Exit pending · waiting for liquidity";
        continue;
      }
      book = match.book;
      exit = match.average;
      impact = match.impact;
      if (match.quantity < requested * (1 - 1e-10)) {
        const margin = (p.margin * match.quantity) / requested;
        positions.push({ ...p, margin: p.margin - margin, exitReason: reason });
        p = { ...p, margin, orderId: p.orderId ?? p.id, id: nextId++ };
      }
    }
    const record = closeRecord(p, exit, s, a.clock, reason);
    if (a.books) {
      record.impactBps = impact;
      record.orderId = p.orderId ?? p.id;
    }
    if (tick) {
      record.entryTradeId = p.entryTradeId;
      record.exitTradeId = tick.id;
      record.orderId = p.orderId;
      fills?.push({
        action: "exit",
        us: tick.us,
        tradeId: tick.id,
        orderId: p.orderId!,
        price: record.exit,
        quantity: (p.margin * p.leverage) / p.entry!,
      });
    }
    balance += record.pnl;
    closed.push(record);
    result =
      (a.books && p.orderId !== undefined ? "Partial exit · " : "#") +
      p.id +
      " " +
      p.asset +
      " " +
      p.side +
      " · " +
      reason +
      " · " +
      (record.pnl > 0 ? "+" : "") +
      record.pnl.toFixed(2) +
      " " +
      a.currency;
  }
  if (!changed) return a;
  if (closed.length > 1)
    result =
      closed.length +
      " positions closed · " +
      (balance - a.balance).toFixed(2) +
      " " +
      a.currency;
  return {
    ...a,
    ...(a.books ? { books: { ...a.books, [asset]: book } } : {}),
    positions: (tick ? combineEntries(positions) : positions).reverse(),
    nextId,
    used: { ...a.used, [asset]: used },
    balance: Math.max(0, balance),
    history: closed.length ? [...a.history, ...closed] : a.history,
    result,
  };
}

export function mark(
  a: Account,
  asset: Asset,
  price: number,
  closeId?: number,
): Account {
  if (a.tick) {
    if (closeId === undefined) return a;
    const s = executionAt(a);
    if (offline(s, a.clock)) return { ...a, result: "Exchange unavailable" };
    return {
      ...a,
      positions: a.positions.map((p) =>
        p.id === closeId &&
        p.asset === asset &&
        p.entry &&
        p.closeAt === undefined
          ? { ...p, closeAt: a.clock + s.latency }
          : p,
      ),
      result: "Close requested",
    };
  }
  const next = processQuote(a, asset, price, closeId);
  if (
    next === a &&
    !a.positions.some(
      (p) => p.asset === asset && p.entry && a.marks[asset] !== price,
    )
  )
    return a;
  if (!validPrice(price)) return a;
  return snapshot(next, { [asset]: price });
}

export function cancel(a: Account, id: number): Account {
  const p = a.positions.find((p) => p.id === id);
  if (!p || p.entry || p.cancelAt !== undefined) return a;
  const s = executionAt(a);
  if (offline(s, a.clock)) return { ...a, result: "Exchange unavailable" };
  if (s.cancelDelay)
    return {
      ...a,
      positions: a.positions.map((t) =>
        t.id === id ? { ...t, cancelAt: a.clock + s.cancelDelay } : t,
      ),
      result: "Cancellation requested",
    };
  return {
    ...a,
    positions: a.positions.filter((t) => t.id !== id),
    result: "Order #" + id + " cancelled",
  };
}

export type Exits = Pick<Order, "sl" | "tp">;
export function exitError(p: Position, exits: Exits, price?: number) {
  if (!p.entry || !price) return "Waiting for a market price";
  const d = direction(p);
  if (
    exits.tp !== undefined &&
    (!validPrice(exits.tp) || (exits.tp - price) * d <= 0)
  )
    return "Take profit must be " + (d > 0 ? "above" : "below") + " market.";
  if (
    exits.sl !== undefined &&
    (!validPrice(exits.sl) ||
      (price - exits.sl) * d <= 0 ||
      profit(p, exits.sl) <= -p.margin)
  )
    return "Stop loss must be between market and liquidation.";
}
export function updateExits(
  a: Account,
  id: number,
  exits: Exits,
  price: number,
): Account {
  const position = a.positions.find((p) => p.id === id);
  if (!position || exitError(position, exits, price)) return a;
  if (offline(executionAt(a), a.clock))
    return { ...a, result: "Exchange unavailable" };
  return {
    ...a,
    positions: a.positions.map((p) =>
      p.id === id ? { ...p, sl: exits.sl, tp: exits.tp } : p,
    ),
  };
}

export type ReplayPrices = Record<Asset, readonly { close: number }[]>;

// The cursor points one minute beyond the last revealed candle. Value all
// instruments together so asset iteration order cannot distort drawdown.
export function advanceTrades(
  a: Account,
  prices: ReplayPrices,
  from: number,
  clock: number,
): Account {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(clock) || from < 0)
    throw new Error("Invalid replay cursor");
  // Retried and overlapping batches cannot replenish liquidity or replay
  // already settled quotes. A rewind requires restoring a checkpoint.
  const first = Math.max(a.clock, from);
  if (clock <= first) return a;
  let next = a;
  for (let minute = first; minute < clock; minute++) {
    if (!next.positions.length) return { ...next, clock, used: {} };
    next = { ...next, clock: minute + 1, used: {} };
    const marks: Prices = {};
    for (const asset of new Set(next.positions.map((p) => p.asset))) {
      const price = prices[asset]?.[minute]?.close;
      if (!validPrice(price)) continue;
      marks[asset] = price;
      next = processQuote(next, asset, price);
    }
    next = snapshot(next, marks);
  }
  return next;
}

// In trade replay, account times and execution delays use integer microseconds.
// The independent cursor separates trades with identical exchange timestamps.
export function tickAccount(
  t: Tape,
  capital: number,
  execution: Partial<Execution> = {},
): Account {
  return {
    ...createAccount(capital, "USDT", execution, t.from),
    tick: { asset: t.asset, index: 0 },
  };
}
export function advanceTicks(a: Account, t: Tape, c: Cursor): Account {
  if (
    !a.tick ||
    t.asset !== a.tick.asset ||
    !Number.isSafeInteger(c.us) ||
    !Number.isInteger(c.index) ||
    c.index < a.tick.index ||
    c.index > t.rows.length ||
    c.us < a.clock ||
    c.us > t.to ||
    t.rows[c.index - 1]?.us > c.us ||
    t.rows[c.index]?.us < c.us
  )
    throw Error("Invalid trade cursor");
  if (a.tick.index === c.index && a.clock === c.us) return a;
  let next = a;
  const fills: TickFill[] = [];
  for (let i = a.tick.index; i < c.index && next.positions.length; i++) {
    const row = t.rows[i];
    const used =
      Math.floor(row.us / 60000000) === Math.floor(next.clock / 60000000)
        ? next.used
        : {};
    next = processQuote(
      { ...next, clock: row.us, used },
      t.asset,
      row.price,
      undefined,
      row,
      fills,
    );
    next = snapshot(next, { [t.asset]: row.price });
  }
  return {
    ...next,
    fills: fills.length ? [...(a.fills ?? []), ...fills] : a.fills,
    clock: c.us,
    tick: { asset: t.asset, index: c.index },
    used:
      Math.floor(c.us / 60000000) === Math.floor(next.clock / 60000000)
        ? next.used
        : {},
  };
}
