import { reconcile, freshBook, type Depth } from "./liquidity.ts";
import { epoch, type Candle } from "./market.ts";
import { applyPrint, mark, type Account } from "./trades.ts";

export type Print = {
  id: number;
  time: number;
  price: number;
  qty: number;
  buyerMaker?: boolean;
};
type Levels = [number, number][];
export type Book = {
  depth?: Depth;
  asks: Levels;
  bids: Levels;
  bid?: number;
  ask?: number;
};
export type Frame = {
  last?: Print;
  offset: number;
  failed: boolean;
  streaming: boolean;
  open: number;
  prints: Print[];
  book?: Book;
  candles: Map<string, { bar: Candle; id: number }>;
};
type Listener = (frame: Frame) => void;
const streams = new Map<string, ReturnType<typeof connect>>();
const positive = (n: number) => Number.isFinite(n) && n > 0;
export function validPrint(p: Print) {
  return (
    Number.isSafeInteger(p.id) &&
    p.id >= 0 &&
    positive(p.price) &&
    positive(p.qty) &&
    positive(p.time)
  );
}
export function advanceLive(
  a: Account,
  asset: string,
  frame: Frame,
  now: number,
) {
  const depth = frame.book?.depth,
    old = a.books?.[asset];
  let book =
    depth && depth !== old?.source && (!old || depth.id > old.id)
      ? reconcile(old, depth)
      : old;
  if (
    book &&
    !book.active &&
    depth === book.source &&
    !frame.failed &&
    now - book.received < 2000
  )
    book = { ...book, active: true };
  if (book && (!depth || frame.failed || !freshBook(book, now)) && book.active)
    book = { ...book, active: false };
  if (book === old && !frame.prints.length) return a;
  const next = applyPrints(
    { ...a, books: { ...a.books, [asset]: book } },
    asset,
    book?.active ? frame.prints : [],
  );
  if (
    book !== old &&
    book?.active &&
    frame.last &&
    !frame.prints.length &&
    next.positions.some((p) => p.asset === asset && (!p.entry || p.exitReason))
  ) {
    return mark(
      { ...next, clock: Math.max(next.clock, now + frame.offset) },
      asset,
      frame.last.price,
    );
  }
  return next;
}
export function applyPrints(account: Account, asset: string, prints: Print[]) {
  let next = account;
  for (const p of prints) {
    if (!next.positions.some((x) => x.asset === asset)) break;
    if (p.buyerMaker !== undefined)
      next = applyPrint(next, asset, {
        ...p,
        quantity: p.qty,
        buyerMaker: p.buyerMaker,
      });
    next = mark(
      { ...next, clock: Math.max(next.clock, p.time) },
      asset,
      p.price,
    );
  }
  return next;
}
export function appendPrint(bars: Candle[], minutes: number, p: Print) {
  const time = Math.floor(p.time / (minutes * 60000)) * minutes - epoch / 60000;
  const last = bars.at(-1)!;
  if (time < last.time) return bars;
  if (time > last.time)
    return [
      ...bars.slice(-259),
      {
        time,
        open: p.price,
        close: p.price,
        high: p.price,
        low: p.price,
        volume: p.qty,
      },
    ];
  return [
    ...bars.slice(0, -1),
    {
      ...last,
      close: p.price,
      high: Math.max(last.high, p.price),
      low: Math.min(last.low, p.price),
      volume: last.volume + p.qty,
    },
  ];
}
export async function request(
  body: Record<string, unknown>,
  signal: AbortSignal,
) {
  const res = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
  });
  if (!res.ok)
    throw new Error([418, 429].includes(res.status) ? "rate" : "offline");
  return res.json();
}
export function levels(data: { asks: string[][]; bids: string[][] }): Book {
  const parse = (rows: string[][]): Levels =>
    rows.slice(0, 20).map(([p, q]) => [+p, +q]);
  const asks = parse(data.asks),
    bids = parse(data.bids);
  if (
    !asks.length ||
    !bids.length ||
    ![...asks, ...bids].every(([p, q]) => positive(p) && positive(q)) ||
    asks[0][0] <= bids[0][0]
  )
    throw Error();
  if (
    asks.some(([p], i) => i && p <= asks[i - 1][0]) ||
    bids.some(([p], i) => i && p >= bids[i - 1][0])
  )
    throw Error();
  return { asks, bids };
}

export function listen(asset: string, fn: Listener) {
  let stream = streams.get(asset);
  if (!stream) {
    stream = connect(asset);
    streams.set(asset, stream);
  }
  const current = stream;
  current.listeners.add(fn);
  fn({ ...current.frame, prints: [] });
  return () => {
    current.listeners.delete(fn);
    queueMicrotask(() => {
      if (!current.listeners.size && streams.get(asset) === current) {
        current.stop();
        streams.delete(asset);
      }
    });
  };
}

type HLLevel = { px: string; sz: string };
export function readBook(data: {
  levels: [HLLevel[], HLLevel[]];
  time: number;
}) {
  const [bids, asks] = data.levels.map((side) =>
    side.map(({ px, sz }) => [px, sz]),
  );
  const book = levels({ bids, asks });
  if (
    !Number.isSafeInteger(data.time) ||
    Math.abs(data.time - Date.now()) > 30000
  )
    throw Error("Stale depth");
  book.depth = {
    bids: book.bids,
    asks: book.asks,
    received: Date.now(),
    id: data.time,
  };
  return book;
}
type Trade = {
  coin: string;
  time: number;
  side: string;
  tid: number;
  px: string;
  sz: string;
};
type CandleEvent = {
  s: string;
  i: string;
  t: number;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string;
};
export function readCandle(row: CandleEvent): Candle {
  return {
    time: (row.t - epoch) / 60000,
    open: +row.o,
    high: +row.h,
    low: +row.l,
    close: +row.c,
    volume: +row.v,
  };
}
// Multiplex all markets, including background holdings, on a single socket.
let socket: WebSocket | undefined,
  reconnect = 0,
  retries = 0,
  watchdog = 0;
function subscribe(coin: string, method = "subscribe") {
  if (socket?.readyState !== 1) return;
  const feeds = [
    { type: "trades" },
    { type: "activeAssetCtx" },
    { type: "l2Book" },
    ...["1m", "5m", "15m", "1h", "4h"].map((interval) => ({
      type: "candle",
      interval,
    })),
  ];
  for (const feed of feeds)
    socket.send(JSON.stringify({ method, subscription: { coin, ...feed } }));
}
function open() {
  if (socket) return;
  clearTimeout(reconnect);
  const ws = new WebSocket("wss://api.hyperliquid.xyz/ws");
  socket = ws;
  let last = Date.now();
  ws.onopen = () => {
    if (socket === ws) for (const coin of streams.keys()) subscribe(coin);
  };
  ws.onmessage = ({ data }) => {
    if (ws !== socket) return;
    try {
      const msg = JSON.parse(data),
        d = msg.data;
      last = Date.now();
      retries = 0;
      const coin = d?.coin ?? d?.s ?? d?.[0]?.coin;
      const stream = streams.get(coin);
      if (!stream) return;
      if (msg.channel === "trades") stream.accept(d, true);
      else if (msg.channel === "l2Book") stream.book(readBook(d));
      else if (msg.channel === "activeAssetCtx" && positive(+d.ctx.prevDayPx)) {
        stream.frame.open = +d.ctx.prevDayPx;
        stream.notify();
      } else if (msg.channel === "candle") stream.candle(d);
    } catch {
      /* Ignore invalid public snapshots. */
    }
  };
  ws.onerror = () => ws.close();
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = undefined;
    clearInterval(watchdog);
    for (const s of streams.values()) s.offline();
    if (streams.size)
      reconnect = window.setTimeout(
        open,
        Math.min(30000, 1000 * 2 ** retries++),
      );
  };
  watchdog = window.setInterval(() => {
    if (Date.now() - last > 15000) ws.close();
  }, 3000);
}
function connect(asset: string) {
  const listeners = new Set<Listener>();
  const frame: Frame = {
    offset: 0,
    failed: false,
    streaming: false,
    open: 0,
    prints: [],
    candles: new Map(),
  };
  const ctrl = new AbortController();
  let raf = 0,
    timer = 0,
    seq = 0,
    next = Date.now() + 2500,
    busy = false;
  const seen = new Set<string>();
  function publish() {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    raf = 0;
    const batch = { ...frame };
    frame.prints = [];
    for (const fn of listeners) fn(batch);
  }
  function notify() {
    if (!raf && !ctrl.signal.aborted) {
      raf = requestAnimationFrame(publish);
      timer = window.setTimeout(publish, 100);
    }
  }
  function accept(rows: Trade[], streaming: boolean) {
    // Trade IDs are hashes. Only time and the order in a batch establish chronology.
    for (const row of [...rows].sort((a, b) => a.time - b.time)) {
      const key = row.time + ":" + row.tid;
      const p = {
        id: seq + 1,
        time: row.time,
        price: +row.px,
        qty: +row.sz,
        buyerMaker: row.side === "A",
      };
      if (
        row.coin !== asset ||
        !Number.isSafeInteger(row.tid) ||
        !validPrint(p) ||
        p.time > Date.now() + 10000 ||
        p.time < (frame.last?.time ?? 0) ||
        seen.has(key)
      )
        continue;
      seen.add(key);
      if (seen.size > 4096) seen.delete(seen.values().next().value!);
      seq++;
      frame.last = p;
      frame.prints.push(p);
    }
    frame.streaming ||= streaming;
    frame.failed = !frame.last || Date.now() - frame.last.time > 30000;
    notify();
  }
  function candle(row: CandleEvent) {
    const bar = readCandle(row);
    if (!positive(bar.close) || !Object.values(bar).every(Number.isFinite))
      return;
    frame.candles.set(row.i, { bar, id: seq });
    notify();
  }
  function book(value: Book) {
    if (value.depth!.id <= (frame.book?.depth?.id ?? 0)) return;
    frame.book = value;
    notify();
  }
  async function recover() {
    if (busy || ctrl.signal.aborted || Date.now() < next) return;
    busy = true;
    next = Date.now() + 5000;
    try {
      const rows = await request(
        { type: "recentTrades", coin: asset },
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) accept(rows, false);
    } catch (e) {
      if (e instanceof Error && e.message === "rate") next = Date.now() + 60000;
      if (!frame.streaming) {
        frame.failed = true;
        notify();
      }
    } finally {
      busy = false;
    }
  }
  function offline() {
    frame.streaming = false;
    frame.failed = true;
    frame.book = undefined;
    frame.candles.clear();
    notify();
    void recover();
  }
  const check = window.setInterval(() => {
    if (!frame.last || Date.now() - frame.last.time > 30000) {
      if (!frame.failed && Date.now() >= next) {
        frame.failed = true;
        notify();
      }
      void recover();
    } else if (!frame.streaming) void recover();
  }, 1000);
  if (socket) subscribe(asset);
  else open();
  return {
    listeners,
    frame,
    notify,
    book,
    candle,
    accept,
    offline,
    stop() {
      ctrl.abort();
      clearInterval(check);
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (streams.size > 1) subscribe(asset, "unsubscribe");
      else {
        clearTimeout(reconnect);
        clearInterval(watchdog);
        const ws = socket;
        socket = undefined;
        ws?.close();
      }
    },
  };
}
