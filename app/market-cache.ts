import {
  describeBook,
  type Observation,
  type Sample,
} from "./market-signals.ts";
import type { Depth } from "./liquidity.ts";

async function info(body: Record<string, unknown>) {
  const res = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (!res.ok) throw Error("Hyperliquid data unavailable (" + res.status + ")");
  return res.json();
}
type Candle = {
  t: number;
  T: number;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n: number;
};
export async function historyBars(
  coin: string,
  interval: string,
  step: number,
  endTime: number,
  limit: number,
) {
  const startTime = endTime + 1 - limit * step;
  const data: Candle[] = await info({
    type: "candleSnapshot",
    req: { coin, interval, startTime, endTime },
  });
  const bars = data
    .filter((r) => r.t >= startTime && r.T <= endTime)
    .map((r) => ({
      time: r.t,
      end: r.T,
      open: +r.o,
      high: +r.h,
      low: +r.l,
      close: +r.c,
      volume: +r.v,
      count: r.n,
      quoteVolume: ((+r.h + +r.l + +r.c) / 3) * +r.v,
    }));
  if (
    !bars.length ||
    bars.some(
      (r, i) =>
        !Object.values(r).every(Number.isFinite) ||
        r.low <= 0 ||
        r.end - r.time !== step - 1 ||
        (i && bars[i - 1].end + 1 !== r.time),
    )
  )
    throw Error("Incomplete Hyperliquid candles for " + coin);
  // Hyperliquid supplies base volume only. Mark absent signed volume explicitly.
  return bars.map((b) => ({ ...b, buy: NaN }));
}
type Trade = {
  coin: string;
  time: number;
  tid: number;
  px: string;
  sz: string;
  side: string;
};
export type TradePrint = {
  id: number;
  time: number;
  price: number;
  quantity: number;
  buyerMaker: boolean;
};
function parse(d: Trade): TradePrint {
  const row = {
    id: d.tid,
    time: d.time,
    price: +d.px,
    quantity: +d.sz,
    buyerMaker: d.side === "A",
  };
  if (
    !Number.isSafeInteger(row.id) ||
    !Number.isSafeInteger(row.time) ||
    !(
      row.price > 0 &&
      row.quantity > 0 &&
      Number.isFinite(row.price + row.quantity)
    ) ||
    !["A", "B"].includes(d.side)
  )
    throw Error("Invalid trade");
  return row;
}
export async function recentTrades(coin: string) {
  const rows: Trade[] = await info({ type: "recentTrades", coin });
  return rows
    .reverse()
    .map(parse)
    .sort((a, b) => a.time - b.time);
}
export type Tape = {
  last?: TradePrint;
  onTick?: (p?: TradePrint) => void;
  pinned?: () => boolean;
  seconds: Sample[];
  minutes: Sample[];
  book?: Depth;
  history: Observation[];
  used: number;
  loading?: Promise<void>;
  offset: number;
  buckets: Map<number, Sample>;
  seen: Map<number, number>;
  start?: number;
  sequence: number;
};
const cache = new Map<string, Tape>();
function trade(t: Tape, p: TradePrint, live: boolean) {
  if (t.seen.has(p.id)) return;
  t.seen.set(p.id, p.time);
  const time = Math.floor(p.time / 1000) * 1000;
  const row = t.buckets.get(time) ?? {
    time,
    end: time + 999,
    open: p.price,
    close: p.price,
    high: p.price,
    low: p.price,
    volume: 0,
    quoteVolume: 0,
    count: 0,
    buy: 0,
  };
  row.count++;
  row.volume += p.quantity;
  row.quoteVolume += p.quantity * p.price;
  if (!p.buyerMaker) row.buy += p.quantity;
  row.high = Math.max(row.high, p.price);
  row.low = Math.min(row.low, p.price);
  row.close = p.price;
  t.buckets.set(time, row);
  t.start = Math.min(t.start ?? Infinity, time);
  if (!t.last || p.time >= t.last.time) {
    // Hyperliquid trade IDs are unique but unordered. Match in receipt order.
    const print = { ...p, id: Math.max(p.time * 1000, t.sequence + 1) };
    t.sequence = print.id;
    t.last = print;
    if (live) t.onTick?.(print);
  }
}
type Book = {
  coin: string;
  time: number;
  levels: { px: string; sz: string }[][];
};
function depth(t: Tape, d: Book) {
  if (!Number.isSafeInteger(d.time) || (t.book && d.time <= t.book.id)) return;
  function side(rows: Book["levels"][number]): Depth["asks"] {
    if (!rows.length) throw Error("Empty book");
    return rows.map(({ px, sz }) => {
      if (!(+px > 0 && +sz > 0 && Number.isFinite(+px + +sz)))
        throw Error("Invalid depth");
      return [+px, +sz];
    });
  }
  const received = Date.now(),
    book = {
      id: d.time,
      received,
      bids: side(d.levels[0]),
      asks: side(d.levels[1]),
    };
  if (!(book.asks[0][0] > book.bids[0][0])) throw Error("Crossed depth");
  t.offset = d.time - received;
  if (received - (t.book?.received ?? 0) > 3500) t.history = [];
  t.book = book;
  t.history.push(describeBook(book));
  while (t.history[0].received < received - 300000) t.history.shift();
  roll(t);
  t.onTick?.();
}
function roll(t: Tape) {
  if (!t.book || t.start === undefined) return;
  const until = Math.floor(t.book.id / 1000) * 1000;
  if (t.seconds.at(-1)?.end === until - 1) return;
  const start = Math.max(until - 1000000, t.start);
  let last = t.seconds.find((x) => x.time === start - 1000)?.close;
  if (last === undefined)
    for (const [time, row] of t.buckets) if (time < start) last = row.close;
  const rows: Sample[] = [];
  for (let time = start; time < until; time += 1000) {
    const b = t.buckets.get(time);
    if (b) {
      rows.push(b);
      last = b.close;
    } else if (last !== undefined)
      rows.push({
        time,
        end: time + 999,
        open: last,
        high: last,
        low: last,
        close: last,
        volume: 0,
        count: 0,
        buy: 0,
        quoteVolume: 0,
      });
  }
  t.seconds = rows;
  for (const k of t.buckets.keys()) if (k < start) t.buckets.delete(k);
  for (const [id, time] of t.seen) if (time < until - 60000) t.seen.delete(id);
}
let socket: WebSocket | undefined;
function subscribe(coin: string, method = "subscribe") {
  if (socket?.readyState !== 1) return;
  for (const type of ["trades", "l2Book"])
    socket.send(JSON.stringify({ method, subscription: { type, coin } }));
}
function connect() {
  if (socket || !cache.size) return;
  const ws = (socket = new WebSocket("wss://api.hyperliquid.xyz/ws"));
  ws.onopen = () => {
    for (const key of cache.keys()) subscribe(key);
  };
  ws.onmessage = ({ data }) => {
    try {
      const msg = JSON.parse(data);
      if (msg.channel === "trades")
        for (const row of msg.data as Trade[]) {
          const t = cache.get(row.coin);
          if (t) trade(t, parse(row), true);
        }
      if (msg.channel === "l2Book") {
        const t = cache.get(msg.data.coin);
        if (t) depth(t, msg.data);
      }
    } catch {
      ws.close();
    }
  };
  ws.onclose = () => {
    socket = undefined;
    for (const t of cache.values()) {
      t.start = undefined;
      t.book = undefined;
      t.buckets.clear();
      t.seconds = [];
      t.seen.clear();
      t.history = [];
    }
    if (cache.size) setTimeout(connect, 1500).unref();
  };
  ws.onerror = () => ws.close();
}
function retire(key: string) {
  cache.delete(key);
  subscribe(key, "unsubscribe");
  if (!cache.size) socket?.close();
}
async function load(coin: string, t: Tape) {
  const now = Date.now() + t.offset,
    end = Math.floor(now / 60000) * 60000 - 1;
  const [bars, prints, book] = await Promise.all([
    !t.minutes.length || end > t.minutes.at(-1)!.end
      ? historyBars(coin, "1m", 60000, end, 1000)
      : undefined,
    !t.start || !t.book || Date.now() - t.book.received > 3000
      ? recentTrades(coin)
      : undefined,
    !t.book || Date.now() - t.book.received > 1500
      ? info({ type: "l2Book", coin })
      : undefined,
  ]);
  if (bars) t.minutes = bars;
  if (prints) {
    for (const p of prints) trade(t, p, false);
    t.seconds = [];
  }
  if (book) depth(t, book);
  roll(t);
  if (
    !t.last ||
    !t.book ||
    t.minutes.length < 35 ||
    Date.now() + t.offset - t.minutes.at(-1)!.end > 90000
  )
    throw Error("Hyperliquid market unavailable for " + coin);
}
export async function tape(asset: string) {
  let t = cache.get(asset);
  if (!t) {
    if (cache.size >= 24) {
      const idle = [...cache]
        .filter(([, v]) => !v.pinned?.())
        .sort((a, b) => a[1].used - b[1].used)[0];
      if (!idle || Date.now() - idle[1].used < 10000)
        throw Error("Market cache busy");
      retire(idle[0]);
    }
    t = {
      seconds: [],
      minutes: [],
      offset: 0,
      history: [],
      used: 0,
      seen: new Map(),
      buckets: new Map(),
      sequence: 0,
    };
    cache.set(asset, t);
    connect();
    subscribe(asset);
    const timer = setInterval(() => {
      if (cache.get(asset) !== t) clearInterval(timer);
      else if (!t!.pinned?.() && Date.now() - t!.used > 300000) {
        retire(asset);
        clearInterval(timer);
      }
    }, 30000);
    timer.unref();
  }
  t.used = Date.now();
  if (
    !t.book ||
    Date.now() - t.book.received > 1800 ||
    !t.last ||
    !t.minutes.length ||
    Date.now() + t.offset - t.minutes.at(-1)!.end > 64000 ||
    !t.start
  ) {
    t.loading ??= load(asset, t).finally(() => {
      t!.loading = undefined;
    });
    try {
      await t.loading;
    } catch (err) {
      if (!t.pinned?.() && cache.get(asset) === t) retire(asset);
      throw err;
    }
  }
  return t;
}
export async function executionTape(asset: string) {
  const t = cache.get(asset);
  if (
    t?.last &&
    t.book &&
    Date.now() - t.book.received < 1800 &&
    t.minutes.length
  )
    return t;
  return tape(asset);
}
