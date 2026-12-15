import { reconcile, freshBook, type Depth } from "./liquidity.ts";
import { epoch, type Candle } from "./market.ts";
import { mark, type Account } from "./trades.ts";

export type Print = { id: number; time: number; price: number; qty: number };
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
    frame.prints,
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
export async function request(path: string, signal: AbortSignal) {
  const res = await fetch("https://data-api.binance.vision/api/v3/" + path, {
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

function connect(asset: string) {
  const symbol = asset + "USDT",
    pair = symbol.toLowerCase();
  const listeners = new Set<Listener>();
  const frame: Frame = {
    offset: 0,
    failed: false,
    streaming: false,
    open: 0,
    prints: [],
    candles: new Map(),
  };
  const controller = new AbortController(),
    { signal } = controller;
  let socket: WebSocket | undefined,
    retry = 0,
    reconnect = 0,
    raf = 0,
    timeout = 0,
    lastMessage = Date.now(),
    lastTrade = 0;
  let recovering = false,
    nextCheck = 0,
    bookId = 0,
    topId = 0;
  let buffered: Print[] = [];
  function publish() {
    cancelAnimationFrame(raf);
    clearTimeout(timeout);
    raf = 0;
    const batch = { ...frame, prints: frame.prints };
    frame.prints = [];
    for (const fn of listeners) fn(batch);
  }
  function notify() {
    if (raf || signal.aborted) return;
    raf = requestAnimationFrame(publish);
    timeout = window.setTimeout(publish, 100);
  }
  function accept(p: Print) {
    if (
      !validPrint(p) ||
      p.time > Date.now() + frame.offset + 10000 ||
      (frame.last && p.id <= frame.last.id)
    )
      return;
    frame.last = p;
    frame.prints.push(p);
  }
  // Recover raw trades by ID. For longer gaps use Binance aggregates, which
  // group consecutive executions at one price, before the raw tail.
  async function recover() {
    if (recovering || Date.now() < nextCheck || signal.aborted) return;
    recovering = true;
    const previous = frame.last;
    try {
      if (!previous) {
        const ticker = await request("ticker/24hr?symbol=" + symbol, signal);
        if (Math.abs(Date.now() - ticker.closeTime) > 5000) {
          const start = Date.now();
          const { serverTime } = await request("time", signal);
          if (!positive(serverTime)) throw Error();
          frame.offset = serverTime - (start + Date.now()) / 2;
        }
        if (
          ticker.symbol !== symbol ||
          Math.abs(Date.now() + frame.offset - ticker.closeTime) > 30000
        )
          throw Error();
        if (!positive(+ticker.openPrice)) throw Error();
        frame.open = +ticker.openPrice;
        const seed = {
          id: +ticker.lastId,
          time: +ticker.closeTime,
          price: +ticker.lastPrice,
          qty: 1,
        };
        if (!validPrint(seed)) throw Error();
        frame.last = seed;
      } else {
        const rows = await request(
          "trades?symbol=" + symbol + "&limit=1000",
          signal,
        );
        if (!Array.isArray(rows) || !rows.length) throw Error();
        if (rows[0].id > previous.id + 1) {
          let query = "startTime=" + Math.max(0, previous.time - 1000);
          for (
            let page = 0;
            page < 10 && frame.last!.id + 1 < rows[0].id;
            page++
          ) {
            const groups = await request(
              "aggTrades?symbol=" + symbol + "&limit=1000&" + query,
              signal,
            );
            if (!groups.length) throw Error();
            for (const g of groups) {
              if (g.l <= frame.last!.id) continue;
              if (g.f > frame.last!.id + 1) throw Error();
              accept({ id: g.l, price: +g.p, time: g.T, qty: +g.q });
            }
            query = "fromId=" + (groups.at(-1).a + 1);
          }
        }
        for (const r of rows) {
          if (r.id > frame.last!.id + 1) throw Error();
          accept({ id: r.id, price: +r.price, time: r.time, qty: +r.qty });
        }
      }
      for (const p of buffered) {
        if (p.id > frame.last!.id + 1) throw Error();
        accept(p);
      }
      buffered = [];
      frame.failed =
        !frame.last || Date.now() + frame.offset - frame.last.time > 30000;
      nextCheck = Date.now() + 2000;
    } catch (e) {
      frame.failed = true;
      nextCheck =
        Date.now() +
        (e instanceof Error && e.message === "rate"
          ? 60000
          : !previous && frame.last
            ? 250
            : 3000);
    } finally {
      recovering = false;
      notify();
    }
  }
  function trade(p: Print) {
    if (
      !validPrint(p) ||
      (frame.last && p.time > Date.now() + frame.offset + 10000)
    )
      return;
    lastTrade = Date.now();
    frame.streaming = true;
    if (frame.last && p.id <= frame.last.id) return;
    if (
      recovering ||
      !frame.last ||
      buffered.length ||
      p.id !== frame.last.id + 1
    ) {
      buffered.push(p);
      if (buffered.length > 20000) buffered = buffered.slice(-10000);
      if (frame.last && !recovering) {
        frame.failed = true;
        void recover();
        notify();
      }
      return;
    }
    accept(p);
    frame.failed = Date.now() + frame.offset - p.time > 30000;
    notify();
  }
  function open() {
    if (signal.aborted) return;
    const channels = [
      "trade",
      "bookTicker",
      "depth20@100ms",
      "ticker",
      ...["1m", "5m", "15m", "1h", "4h"].map((i) => "kline_" + i),
    ];
    const ws = new WebSocket(
      "wss://data-stream.binance.vision/stream?streams=" +
        channels.map((c) => pair + "@" + c).join("/"),
    );
    socket = ws;
    lastMessage = Date.now();
    ws.onopen = () => {
      if (frame.last) void recover();
    };
    ws.onmessage = (e) => {
      if (signal.aborted || ws !== socket) return;
      try {
        const { stream, data: d } = JSON.parse(e.data);
        if (!stream.startsWith(pair + "@") || (d.s && d.s !== symbol)) return;
        lastMessage = Date.now();
        retry = 0;
        if (d.e === "trade")
          trade({ id: d.t, time: d.T, price: +d.p, qty: +d.q });
        else if (d.e === "24hrTicker" && positive(+d.o)) frame.open = +d.o;
        else if (d.e === "kline") {
          const k = d.k;
          const bar = {
            time: (k.t - epoch) / 60000,
            open: +k.o,
            high: +k.h,
            low: +k.l,
            close: +k.c,
            volume: +k.v,
          };
          if (
            Object.values(bar).every(Number.isFinite) &&
            positive(bar.close) &&
            k.L >= 0
          ) {
            frame.candles.set(k.i, { bar, id: k.L });
            notify();
          }
        } else if (d.lastUpdateId > bookId) {
          const book = levels(d);
          bookId = d.lastUpdateId;
          book.depth = {
            asks: book.asks,
            bids: book.bids,
            id: bookId,
            received: Date.now(),
          };
          frame.book =
            topId > bookId
              ? { ...book, bid: frame.book?.bid, ask: frame.book?.ask }
              : book;
          notify();
        } else if (
          d.u > Math.max(topId, bookId) &&
          frame.book &&
          +d.a > +d.b &&
          positive(+d.b)
        ) {
          topId = d.u;
          frame.book = { ...frame.book, bid: +d.b, ask: +d.a };
          notify();
        }
      } catch {
        /* Ignore malformed market events. */
      }
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      if (signal.aborted) return;
      frame.streaming = false;
      frame.candles.clear();
      frame.book = undefined;
      bookId = topId = 0;
      frame.failed = true;
      notify();
      void recover();
      reconnect = window.setTimeout(open, Math.min(30000, 1000 * 2 ** retry++));
    };
  }
  open();
  void recover();
  const watchdog = window.setInterval(() => {
    const now = Date.now();
    if (now - lastMessage > 12000) socket?.close();
    if (
      frame.last &&
      now + frame.offset - frame.last.time > 30000 &&
      !frame.failed
    ) {
      frame.failed = true;
      notify();
    }
    if (
      !frame.streaming ||
      !frame.last ||
      frame.failed ||
      now - lastTrade > 10000
    )
      void recover();
  }, 1000);
  return {
    frame,
    listeners,
    stop() {
      controller.abort();
      socket?.close();
      clearTimeout(reconnect);
      clearInterval(watchdog);
      cancelAnimationFrame(raf);
      clearTimeout(timeout);
    },
  };
}
