import { freshBook, sweep } from "./liquidity.ts";
import {
  available,
  executionAt,
  mark,
  place,
  validate,
  type Account,
  type Order,
} from "./trades.ts";
import { epoch } from "./market.ts";
export type Owner = { id: string; name: string };
export type Command = {
  key: string;
  agent: Owner;
  action: "watch" | "read" | "long" | "short" | "close";
  asset: string;
  id?: number;
  expires: number;
  margin?: number;
  leverage?: number;
  tp?: number;
  sl?: number;
};
export type Owners = Record<number, Owner>;
export type Activity = { asset: string; action: string; error?: string };
export function executeLive(
  account: Account,
  owners: Owners,
  c: Command,
  price: number,
  now: number,
  exchangeTime = now,
) {
  const holding = account.positions.find((p) => p.id === c.id);
  const closing = c.action === "close";
  const asset = closing ? holding?.asset : c.asset;
  const reject = (error: string) => ({ account, owners, result: { error } });
  if (now >= c.expires) return reject("Request expired");
  if (!asset || (closing && owners[holding!.id]?.id !== c.agent.id))
    return reject("You can only close your own open positions");
  if (!Number.isFinite(price) || price <= 0)
    return reject("Fresh Binance quote unavailable");
  if (
    account.books &&
    !freshBook(account.books[asset], now) &&
    !["watch", "read"].includes(c.action)
  )
    return reject("Waiting for fresh order book");
  let next = mark(
    { ...account, clock: Math.max(account.clock, exchangeTime) },
    asset,
    price,
  );
  if (closing) {
    if (next.positions.some((p) => p.id === c.id))
      next = mark(next, asset, price, c.id);
  } else if (c.action === "long" || c.action === "short") {
    const order: Order = {
      side: c.action === "long" ? "Long" : "Short",
      kind: "Market",
      asset,
      target: price,
      margin: c.margin ?? 0,
      leverage: c.leverage ?? 1,
      tp: c.tp,
      sl: c.sl,
    };
    const error = validate(order, price, available(next), executionAt(next));
    if (error) return { ...reject(error), account: next };
    if (
      next.books &&
      !sweep(
        next.books[asset],
        order.side === "Long",
        order.margin * order.leverage,
      ).quantity
    )
      return { ...reject("No visible liquidity"), account: next };
    owners = { ...owners, [next.nextId]: c.agent };
    next = place(next, order, price);
  }
  return {
    account: next,
    owners,
    result: {
      simulated: true,
      asset,
      price,
      currency: next.currency,
      balance: next.balance,
      available: available(next),
      positions: next.positions.map((p) => ({
        ...p,
        owner: owners[p.id]?.name ?? "You",
        mine: owners[p.id]?.id === c.agent.id,
      })),
      recent: next.history.slice(-5),
    },
  };
}
export function liveMarkers(
  account: Account,
  owners: Owners,
  id: string,
  asset: string,
) {
  const minute = (t: number) => Math.floor((t - epoch) / 60000);
  return [...account.positions, ...account.history]
    .filter(
      (p) =>
        owners[p.orderId ?? p.id]?.id === id && p.asset === asset && p.entry,
    )
    .flatMap((p) => [
      { time: minute(p.opened!), kind: p.side, price: p.entry!, id: p.id },
      ...("closed" in p
        ? [
            {
              time: minute(p.closed),
              kind: "Exit" as const,
              price: p.exit,
              id: p.id,
            },
          ]
        : []),
    ]);
}
