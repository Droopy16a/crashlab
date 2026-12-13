import type { Asset } from "./market";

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
export type Position = Order & { id: number; entry?: number };
export type Account = {
  currency: "USD" | "USDT";
  balance: number;
  positions: Position[];
  nextId: number;
  result?: string;
};
export function available(a: Account) {
  return Math.max(
    0,
    a.balance - a.positions.reduce((sum, p) => sum + p.margin, 0),
  );
}
export const initial: Account = {
  currency: "USDT",
  balance: 10000,
  positions: [],
  nextId: 1,
};
const direction = (o: Order) => (o.side === "Long" ? 1 : -1);

export function validate(o: Order, price: number, balance: number) {
  const d = direction(o);
  if (!Number.isFinite(price) || price <= 0) return "Waiting for a fresh price";
  if (!Number.isFinite(o.margin) || o.margin < 1 || o.margin > balance)
    return "Margin must be at least 1 and cannot exceed the available balance.";
  if (!Number.isInteger(o.leverage) || o.leverage < 1 || o.leverage > 20)
    return "Choose leverage from 1× to 20×.";
  if (!Number.isFinite(o.target) || o.target <= 0)
    return "Enter a valid entry price.";
  const above = o.kind === "Stop" ? d === 1 : d === -1;
  if (o.kind !== "Market" && (above ? o.target <= price : o.target >= price))
    return (
      o.kind + " price must be " + (above ? "above" : "below") + " market."
    );
  for (const [name, value, sign] of [
    ["Stop loss", o.sl, -1],
    ["Take profit", o.tp, 1],
  ] as const) {
    if (
      value !== undefined &&
      (!Number.isFinite(value) ||
        value <= 0 ||
        (value - o.target) * d * sign <= 0)
    )
      return (
        name + " must be " + (d * sign > 0 ? "above" : "below") + " entry."
      );
  }
  if (
    o.sl !== undefined &&
    profit({ ...o, entry: o.target }, o.sl) <= -o.margin
  )
    return "Stop loss must trigger before liquidation.";
}

export function liquidation(o: Order, entry: number) {
  const d = direction(o);
  return Math.max(0, (entry * (d + fee - 1 / o.leverage)) / (d - fee));
}

// Margin includes both fees. Isolated losses cannot exceed the reserved margin.
export function profit(p: Order & { entry?: number }, price: number) {
  if (!p.entry) return 0;
  const units = (p.margin * p.leverage) / p.entry;
  return Math.max(
    -p.margin,
    units * ((price - p.entry) * direction(p) - fee * (p.entry + price)),
  );
}

export function mark(
  account: Account,
  asset: Asset,
  price: number,
  closeId?: number,
): Account {
  if (!Number.isFinite(price) || price <= 0) return account;
  let balance = account.balance;
  const results: string[] = [];
  let changed = false;
  const positions: Position[] = [];
  for (const original of account.positions) {
    let p = original;
    if (
      p.asset !== asset ||
      (closeId !== undefined && (p.id !== closeId || !p.entry))
    ) {
      positions.push(p);
      continue;
    }
    const d = direction(p);
    if (!p.entry) {
      const distance = (price - p.target) * d;
      if (
        (p.kind === "Limit" && distance > 0) ||
        (p.kind === "Stop" && distance < 0)
      ) {
        positions.push(p);
        continue;
      }
      p = { ...p, entry: price };
      changed = true;
    }
    const pnl = profit(p, price);
    const reason =
      pnl <= -p.margin
        ? "Liquidated"
        : p.sl !== undefined && (price - p.sl) * d <= 0
          ? "Stop loss"
          : p.tp !== undefined && (price - p.tp) * d >= 0
            ? "Take profit"
            : closeId === p.id
              ? "Closed"
              : "";
    if (!reason) {
      positions.push(p);
      continue;
    }
    changed = true;
    balance += pnl;
    results.push(
      "#" +
        p.id +
        " " +
        p.asset +
        " " +
        p.side +
        " · " +
        reason +
        " · " +
        (pnl > 0 ? "+" : "") +
        pnl.toFixed(2) +
        " " +
        account.currency,
    );
  }
  if (!changed) return account;
  return {
    ...account,
    positions,
    balance: Math.max(0, balance),
    result:
      results.length > 1
        ? results.length +
          " positions closed · " +
          (balance - account.balance).toFixed(2) +
          " " +
          account.currency
        : results[0],
  };
}

export function place(account: Account, order: Order, price: number): Account {
  if (validate(order, price, available(account))) return account;
  const position = {
    ...order,
    id: account.nextId,
    entry: order.kind === "Market" ? price : undefined,
  };
  return {
    ...account,
    nextId: account.nextId + 1,
    positions: [position, ...account.positions],
    result: undefined,
  };
}

export function cancel(account: Account, id: number): Account {
  const positions = account.positions.filter(
    (p) => p.id !== id || p.entry !== undefined,
  );
  return positions.length === account.positions.length
    ? account
    : { ...account, positions, result: "Order #" + id + " cancelled" };
}

export type Exits = Pick<Order, "sl" | "tp">;
export function exitError(p: Position, exits: Exits, price?: number) {
  if (!p.entry || !price) return "Waiting for a market price";
  const d = direction(p);
  if (
    exits.tp !== undefined &&
    (!Number.isFinite(exits.tp) || exits.tp <= 0 || (exits.tp - price) * d <= 0)
  )
    return "Take profit must be " + (d > 0 ? "above" : "below") + " market.";
  if (
    exits.sl !== undefined &&
    (!Number.isFinite(exits.sl) ||
      exits.sl <= 0 ||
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
  return {
    ...a,
    positions: a.positions.map((p) =>
      p.id === id ? { ...p, sl: exits.sl, tp: exits.tp } : p,
    ),
  };
}

export type ReplayPrices = Record<Asset, readonly { close: number }[]>;

// The clock points one minute beyond the last revealed candle. Sample each
// intervening minute close, even when playback skips several hours at once.
export function advanceTrades(
  account: Account,
  prices: ReplayPrices,
  from: number,
  clock: number,
): Account {
  const symbols = new Set(account.positions.map((p) => p.asset));
  let next = account;
  for (let minute = from; minute < clock && next.positions.length; minute++) {
    for (const asset of symbols) {
      next = mark(next, asset, prices[asset][minute].close);
    }
  }
  return next;
}
