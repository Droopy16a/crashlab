import {
  describeBook,
  type Observation,
  type Sample,
} from "./market-signals.ts";
import type { Depth } from "./liquidity.ts";

export async function request(path: string) {
  const response = await fetch(
    "https://data-api.binance.vision/api/v3/" + path,
    {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    },
  );
  if (!response.ok)
    throw Error("Binance data unavailable (" + response.status + ")");
  return response.json();
}
function candle(
  [time, o, h, l, c, v, end, q, count, buy]: number[],
  step: number,
): Sample {
  const row = {
    time,
    open: +o,
    high: +h,
    low: +l,
    close: +c,
    volume: +v,
    end,
    quoteVolume: +q,
    count,
    buy: +buy,
  };
  if (
    !Object.values(row).every(Number.isFinite) ||
    time % step !== 0 ||
    end !== time + step - 1 ||
    row.low <= 0 ||
    row.close <= 0 ||
    row.buy < 0 ||
    row.buy > row.volume
  )
    throw Error("Invalid Binance candle");
  return row;
}
export type TradePrint = {
  id: number;
  time: number;
  price: number;
  quantity: number;
  buyerMaker: boolean;
};
export type Tape = {
  last?: TradePrint;
  onTick?: (print?: TradePrint) => void;
  pinned?: () => boolean;
  seconds: Sample[];
  minutes: Sample[];
  book?: Depth;
  history: Observation[];
  used: number;
  loading?: Promise<void>;
  socket?: WebSocket;
  offset: number;
  streamTime?: number;
  retry: number;
};
const cache = new Map<string, Tape>();
function depth(
  t: Tape,
  d: { lastUpdateId: number; asks: string[][]; bids: string[][] },
) {
  if (t.book && d.lastUpdateId < t.book.id) return;
  function side(rows: string[][]): Depth["asks"] {
    if (!rows.length) throw Error("Empty book");
    return rows.map(([p, q]) => {
      if (!(+p > 0 && +q > 0 && Number.isFinite(+p + +q)))
        throw Error("Invalid depth");
      return [+p, +q];
    });
  }
  const received = Date.now();
  const book = {
    received,
    id: d.lastUpdateId,
    asks: side(d.asks),
    bids: side(d.bids),
  };
  if (!(book.asks[0][0] > book.bids[0][0])) throw Error("Crossed depth");
  if (received - (t.book?.received ?? 0) > 3000) t.history = [];
  t.book = book;
  t.history.push(describeBook(book));
  while (t.history[0].received < received - 300000 || t.history.length > 3300)
    t.history.shift();
}
function insert(rows: Sample[], row: Sample) {
  if (row.time <= (rows.at(-1)?.time ?? 0)) return;
  rows.push(row);
  if (rows.length > 1000) rows.shift();
}
function connect(asset: string, t: Tape) {
  const base = encodeURIComponent(asset.toLowerCase()) + "usdt@";
  const ws = new WebSocket(
    "wss://data-stream.binance.vision/stream?streams=" +
      ["trade", "kline_1s", "kline_1m", "depth20@100ms"]
        .map((x) => base + x)
        .join("/"),
  );
  t.socket = ws;
  ws.onmessage = ({ data }) => {
    try {
      const d = JSON.parse(data).data,
        k = d.k;
      if (cache.get(asset) !== t) return;
      if (Number.isSafeInteger(d.E)) t.streamTime = d.E - Date.now();
      if (d.e === "trade") {
        const print = {
          id: d.t,
          time: d.T,
          price: +d.p,
          quantity: +d.q,
          buyerMaker: d.m,
        };
        if (
          !Number.isSafeInteger(print.id) ||
          print.id <= (t.last?.id ?? -1) ||
          !Number.isSafeInteger(print.time) ||
          typeof d.m !== "boolean" ||
          !(
            print.price > 0 &&
            print.quantity > 0 &&
            Number.isFinite(print.price + print.quantity)
          )
        )
          return;
        t.last = print;
        t.onTick?.(print);
      } else if (k?.x) {
        const second = k.i === "1s";
        insert(
          second ? t.seconds : t.minutes,
          candle(
            [k.t, k.o, k.h, k.l, k.c, k.v, k.T, k.q, k.n, k.V],
            second ? 1000 : 60000,
          ),
        );
        t.retry = 0;
        // A delayed socket handshake or reconnect can leave missing candles.
        // Repair proactively so a later agent read can stay in memory.
        if (
          !t.loading &&
          t.book &&
          (!contiguous(t.seconds, 1000) || !contiguous(t.minutes, 60000)) &&
          cache.get(asset) === t
        ) {
          void tape(asset).catch(() => {
            /* The next read starts a clean subscription. */
          });
        }
      } else if (d.lastUpdateId) {
        depth(t, d);
        t.onTick?.();
      }
    } catch {
      ws.close();
    }
  };
  ws.onclose = () => {
    if (cache.get(asset) !== t) return;
    t.retry = Math.min(30000, t.retry * 2 || 1000);
    setTimeout(() => {
      if (cache.get(asset) === t) connect(asset, t);
    }, t.retry).unref();
  };
  ws.onerror = () => ws.close();
}
function contiguous(rows: Sample[], step: number) {
  return (
    rows.length >= 301 &&
    rows.at(-1)!.time - rows[0].time === (rows.length - 1) * step
  );
}
// Limit simultaneous REST connections during large scans. Warm symbols
// never enter this queue. Use one exchange clock sample per batch.
let clockRequest: Promise<number> | undefined;
function clockOffset() {
  if (!clockRequest)
    clockRequest = request("time")
      .then((d) => d.serverTime - Date.now())
      .finally(() => {
        clockRequest = undefined;
      });
  return clockRequest;
}
const waiting: (() => void)[] = [];
let slots = 8;
async function historyRequest(path: string) {
  if (slots) slots--;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await request(path);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else slots++;
  }
}
async function refill(asset: string, t: Tape) {
  const symbol = encodeURIComponent(asset) + "USDT";
  const [clock, sec, min] = await Promise.all([
    clockOffset(),
    ...(["1s", "1m"] as const).map((interval) =>
      historyRequest(
        "klines?symbol=" + symbol + "&interval=" + interval + "&limit=1000",
      ),
    ),
  ]);
  if (!Number.isFinite(clock)) throw Error("Clock unavailable");
  t.offset = t.streamTime ?? clock;
  function merge(raw: number[][], step: number, updates: Sample[]) {
    const now = Date.now() + t.offset;
    const rows = raw.map((r) => candle(r, step)).filter((r) => r.end < now);
    for (const row of updates) insert(rows, row);
    if (!contiguous(rows, step))
      throw Error("Incomplete Binance history for " + asset);
    return rows;
  }
  // Backfill the socket handshake interval with completed REST bars only.
  // The last unbounded REST candle may still have been open.
  const completed = sec.slice(0, -1);
  const baseline = completed.at(-1)?.[0];
  if (
    baseline !== undefined &&
    t.seconds.some(
      (b, i) =>
        b.time > baseline + 1000 &&
        (i === 0 || t.seconds[i - 1].time !== b.time - 1000),
    )
  ) {
    const end = t.seconds.at(-1)!.end;
    const patch = await request(
      "klines?symbol=" +
        symbol +
        "&interval=1s&limit=1000&startTime=" +
        (baseline + 1000) +
        "&endTime=" +
        end,
    );
    if (
      patch.length &&
      patch[0][0] === baseline + 1000 &&
      patch.at(-1)[6] === end
    ) {
      completed.push(...patch);
    }
  }
  t.seconds = merge(completed.slice(-1000), 1000, t.seconds);
  t.minutes = merge(min.slice(0, -1), 60000, t.minutes);
  if (!t.book || Date.now() - t.book.received > 1500)
    depth(t, await historyRequest("depth?symbol=" + symbol + "&limit=20"));
}
function retire(key: string) {
  const t = cache.get(key);
  cache.delete(key);
  t?.socket?.close();
}
// An open account can still use fresh depth and prints while a missing
// historical candle is being repaired for the analytics tools.
export async function executionTape(asset: string) {
  const t = cache.get(asset),
    now = Date.now();
  if (
    t?.book &&
    t.seconds.length &&
    t.last &&
    now - t.book.received < 1900 &&
    Math.abs(now + t.offset - t.last.time) < 2000
  ) {
    t.used = now;
    return t;
  }
  return tape(asset);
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
      history: [],
      used: Date.now(),
      offset: 0,
      retry: 0,
    };
    cache.set(asset, t);
    connect(asset, t);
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
  function fresh(s: Tape) {
    const now = Date.now();
    return (
      s.book &&
      now - s.book.received < 2500 &&
      contiguous(s.seconds, 1000) &&
      contiguous(s.minutes, 60000) &&
      now + s.offset - s.seconds.at(-1)!.end < 3500 &&
      now + s.offset - s.minutes.at(-1)!.end < 64000
    );
  }
  if (!fresh(t)) {
    t.loading ??= refill(asset, t)
      .then(
        () => {
          if (!fresh(t!)) return refill(asset, t!);
        },
        (err) => {
          if (
            !String(err).includes("Incomplete") &&
            err?.name !== "TimeoutError"
          )
            throw err;
          return refill(asset, t!);
        },
      )
      .finally(() => {
        t!.loading = undefined;
      });
    try {
      await t.loading;
      if (!fresh(t)) throw Error("Stale data for " + asset);
    } catch (e) {
      if (cache.get(asset) === t) retire(asset);
      throw e;
    }
  }
  return t;
}
