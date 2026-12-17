import { freshBook, sweep } from "./liquidity.ts";
import {
  available,
  bookError,
  cancel,
  exitError,
  updateExits,
  report,
  executionAt,
  mark,
  profit,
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
  action:
    | "watch"
    | "read"
    | "long"
    | "short"
    | "close"
    | "cancel"
    | "modify"
    | "simulate_order"
    | "get_orderbook"
    | "get_risk";
  kind?: Order["kind"];
  target?: number;
  postOnly?: boolean;
  timeInForce?: Order["timeInForce"];
  clearSl?: boolean;
  clearTp?: boolean;
  side?: "long" | "short";
  strategy?: string;
  confidence?: number;
  asset: string;
  id?: number;
  expires: number;
  margin?: number;
  leverage?: number;
  tp?: number;
  sl?: number;
};
export type Owners = Record<number, Owner>;
export type Scan = { id: string; assets: string[]; at: number };
export type Activity = {
  at?: number;
  asset: string;
  action: string;
  error?: string;
  scan?: Scan;
};

export function positionMarks(
  account: Account,
  owners: Owners,
  quotes: Partial<
    Record<string, { price: number; updated: number | null } | undefined>
  >,
  now: number,
) {
  const settings = executionAt(account);
  return account.positions.flatMap((p) => {
    const owner = owners[p.orderId ?? p.id];
    const q = quotes[p.asset];
    if (
      !p.entry ||
      !owner ||
      !q?.updated ||
      !(q.price > 0) ||
      Math.abs(now - q.updated) >= 30000
    )
      return [];
    return [
      {
        agent: owner.id,
        id: p.id,
        asset: p.asset,
        pnl: profit(p, q.price, settings),
      },
    ];
  });
}
export function executeLive(
  account: Account,
  owners: Owners,
  c: Command,
  price: number,
  now: number,
  exchangeTime = now,
) {
  if (c.action === "get_risk") {
    const exposure = account.positions.map((p) => ({
      asset: p.asset,
      id: p.id,
      side: p.side,
      margin: p.margin,
      notional: p.margin * p.leverage,
      mine: owners[p.orderId ?? p.id]?.id === c.agent.id,
      stop: p.sl,
    }));
    return {
      account,
      owners,
      result: {
        ...report(account),
        exposure,
        grossNotional: exposure.reduce((n, p) => n + p.notional, 0),
        netNotional: exposure.reduce(
          (n, p) => n + p.notional * (p.side === "Long" ? 1 : -1),
          0,
        ),
        isolatedMarginAtRisk: exposure.reduce((n, p) => n + p.margin, 0),
      },
    };
  }
  const holding = account.positions.find((p) => p.id === c.id);
  const closing = c.action === "close";
  const changing = c.action === "modify" || c.action === "cancel";
  const manual = c.agent.id === "manual";
  const owner = holding && owners[holding.orderId ?? holding.id];
  const asset = closing || changing ? holding?.asset : c.asset;
  const reject = (error: string) => ({ account, owners, result: { error } });
  if (now >= c.expires) return reject("Request expired");
  if (!asset || ((closing || changing) && !manual && owner?.id !== c.agent.id))
    return reject("You can only manage your own positions");
  if (c.action === "cancel") {
    if (holding?.entry) return reject("Only pending orders can be cancelled");
    const next = cancel(account, c.id!);
    return {
      account: next,
      owners,
      result: {
        simulated: true,
        asset,
        available: available(next),
        status: next.result,
        id: c.id,
      },
    };
  }
  if (closing && !holding?.entry)
    return reject("Cancel a pending order instead");
  const intent = (side: Order["side"], previous?: Order): Order => {
    const kind = c.kind ?? previous?.kind ?? "Market";
    return {
      side,
      asset,
      kind,
      target: kind === "Market" ? price : (c.target ?? previous?.target ?? 0),
      margin: c.margin ?? previous?.margin ?? 0,
      leverage: c.leverage ?? previous?.leverage ?? 1,
      tp: c.clearTp ? undefined : (c.tp ?? previous?.tp),
      sl: c.clearSl ? undefined : (c.sl ?? previous?.sl),
      timeInForce: c.timeInForce ?? previous?.timeInForce,
      postOnly: c.postOnly ?? previous?.postOnly,
    };
  };
  if (!Number.isFinite(price) || price <= 0)
    return reject("Fresh Hyperliquid quote unavailable");
  if (
    account.books &&
    !freshBook(account.books[asset], now) &&
    !["watch", "read"].includes(c.action)
  )
    return reject("Waiting for fresh order book");
  if (c.action === "get_orderbook" || c.action === "simulate_order") {
    const book = account.books?.[asset];
    if (!book || !freshBook(book, now))
      return reject("Waiting for fresh depth");
    if (c.action === "get_orderbook") {
      const total = (rows: number[][]) =>
        rows.reduce((n, [, size]) => n + size, 0);
      const bidSize = total(book.bids),
        askSize = total(book.asks);
      return {
        account,
        owners,
        result: {
          asset,
          updateId: book.id,
          received: book.received,
          asks: book.asks,
          bids: book.bids,
          raw: { asks: book.source.asks, bids: book.source.bids },
          imbalance:
            bidSize + askSize
              ? (bidSize - askSize) / (bidSize + askSize)
              : null,
        },
      };
    }
    const settings = executionAt(account);
    if (c.side !== "long" && c.side !== "short")
      return reject("Choose long or short");
    const buy = c.side === "long",
      margin = c.margin ?? 0,
      leverage = c.leverage ?? 1;
    const order = intent(buy ? "Long" : "Short");
    const error =
      validate(order, price, available(account), settings, true) ??
      bookError(account, order);
    if (error) return reject(error);
    const requested = margin * leverage;
    const entry = sweep(
      book,
      buy,
      requested,
      false,
      order.kind === "Limit" ? order.target : undefined,
    );
    if (!entry.quantity || order.kind === "Stop") {
      const rests = order.kind === "Limit" && order.timeInForce !== "IOC";
      return {
        account,
        owners,
        result: {
          asset,
          side: c.side,
          requested,
          filled: 0,
          fillPct: 0,
          immediateRoundTrip: null,
          status: rests
            ? "Resting"
            : order.kind === "Stop"
              ? "Waiting for trigger"
              : "IOC unfilled",
          queueAhead: rests
            ? (book[buy ? "bids" : "asks"].find(
                ([price]) => price === order.target,
              )?.[1] ?? 0)
            : undefined,
          makerFeeBps: settings.makerFeeBps ?? settings.feeBps,
          takerFeeBps: settings.feeBps,
        },
      };
    }
    const exit = sweep(entry.book, !buy, entry.quantity, true);
    const rate = settings.feeBps / 10000,
      sign = buy ? 1 : -1;
    const breakEven = (entry.average * (1 + sign * rate)) / (1 - sign * rate);
    const fees = (entry.cost + exit.cost) * rate;
    return {
      account,
      owners,
      result: {
        asset,
        side: c.side,
        requested,
        filled: entry.cost,
        fillPct: (100 * entry.cost) / requested,
        entry: entry.average,
        impactBps: entry.impact,
        entryFee: entry.cost * rate,
        entryLevels: entry.fills,
        breakEven,
        breakEvenMoveBps: sign * 10000 * (breakEven / price - 1),
        exitQuantity: exit.quantity,
        exitAverage: exit.average,
        immediateRoundTrip:
          exit.quantity >= entry.quantity * (1 - 1e-10)
            ? { fees, net: sign * (exit.cost - entry.cost) - fees }
            : null,
        updateId: book.id,
      },
    };
  }
  let next = mark(
    { ...account, clock: Math.max(account.clock, exchangeTime) },
    asset,
    price,
  );
  let orderId: number | undefined;
  const current = next.positions.find((p) => p.id === c.id);
  if (closing) {
    if (current) next = mark(next, asset, price, c.id);
  } else if (changing && (!current || !!current.entry !== !!holding?.entry)) {
    return { ...reject("Position changed before modification"), account: next };
  } else if (changing && current?.entry) {
    if (
      [c.margin, c.target, c.leverage, c.kind, c.timeInForce, c.postOnly].some(
        (v) => v !== undefined,
      )
    )
      return {
        ...reject("Only TP/SL can change after execution"),
        account: next,
      };
    const exits = intent(current.side, current);
    const reason = exitError(current, exits, price);
    if (reason) return { ...reject(reason), account: next };
    next = updateExits(next, current.id, exits, price);
  } else if (c.action === "long" || c.action === "short" || changing) {
    const source = changing ? current : undefined;
    const order = intent(
      source?.side ?? (c.action === "long" ? "Long" : "Short"),
      source,
    );
    const candidate = source ? cancel(next, source.id) : next;
    if (source && candidate.positions.some((p) => p.id === source.id))
      return {
        ...reject("Replacement unavailable during cancellation delay"),
        account: next,
      };
    const error =
      validate(
        order,
        price,
        available(candidate),
        executionAt(candidate),
        !!candidate.books,
      ) ?? (candidate.books ? bookError(candidate, order) : undefined);
    if (error) return { ...reject(error), account: next };
    const replaced = place(candidate, order, price);
    if (
      replaced.rejected > candidate.rejected ||
      replaced.nextId === candidate.nextId
    )
      return { ...reject(replaced.result ?? "Order rejected"), account: next };
    orderId = candidate.nextId;
    const responsible = source ? owner : manual ? undefined : c.agent;
    if (responsible) owners = { ...owners, [orderId]: responsible };
    next = replaced;
  }
  return {
    account: next,
    owners,
    result: {
      simulated: true,
      orderId,
      status: next.result,
      makerFeeBps: next.execution.makerFeeBps ?? next.execution.feeBps,
      takerFeeBps: next.execution.feeBps,
      asset,
      price,
      currency: next.currency,
      balance: next.balance,
      available: available(next),
      positions: next.positions.map((p) => ({
        ...p,
        owner: owners[p.orderId ?? p.id]?.name ?? "You",
        mine: owners[p.orderId ?? p.id]?.id === c.agent.id,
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
