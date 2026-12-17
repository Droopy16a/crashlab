type Row = [number, number];
export type Depth = { asks: Row[]; bids: Row[]; id: number; received: number };
export type Liquidity = Depth & { source: Depth; active: boolean };

// The exchange never sees simulated orders. Carry their consumption across
// snapshots until displayed quantity falls, then allow new size to replenish.
export function reconcile(old: Liquidity | undefined, depth: Depth): Liquidity {
  function side(key: "asks" | "bids") {
    const prior = new Map(old?.[key]);
    const shown = new Map(old?.source[key]);
    return depth[key].map(([price, size]): Row => {
      const consumed = (shown.get(price) ?? 0) - (prior.get(price) ?? 0);
      return [price, Math.max(0, size - consumed)];
    });
  }
  return {
    ...depth,
    source: depth,
    active: true,
    asks: side("asks"),
    bids: side("bids"),
  };
}
export function freshBook(book: Liquidity | undefined, now: number) {
  return !!book?.active && now >= book.received && now - book.received < 2000;
}

// Entries spend quote currency. Exits sell or buy back a fixed base quantity.
export function sweep(
  book: Liquidity | undefined,
  buy: boolean,
  amount: number,
  base = false,
  limit?: number,
) {
  const key = buy ? "asks" : "bids";
  let quantity = 0,
    cost = 0;
  const levels = book?.active ? book[key] : [];
  const fills: Row[] = [];
  const rows = levels.map(([price, size]): Row => {
    if (limit !== undefined && (buy ? price > limit : price < limit))
      return [price, size];
    const remaining = base ? amount - quantity : (amount - cost) / price;
    const take = Math.max(0, Math.min(size, remaining));
    if (take > 0) fills.push([price, take]);
    cost += take * price;
    quantity += take;
    return [price, size - take];
  });
  const average = quantity ? cost / quantity : 0;
  const best = levels[0]?.[0];
  return {
    fills,
    quantity,
    cost,
    average,
    impact: average && best ? Math.abs(average / best - 1) * 10000 : 0,
    book: book && quantity ? { ...book, [key]: rows } : book,
  };
}
