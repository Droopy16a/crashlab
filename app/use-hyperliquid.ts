import { useEffect, useState } from "react";
import { epoch, type Candle, type Asset } from "./market";
import {
  appendPrint,
  listen,
  request,
  readCandle,
  readBook,
  type Book,
  type Frame,
} from "./hyperliquid-stream";

type Snapshot = {
  asset: Asset;
  minutes: number;
  key: string;
  bars: Candle[];
  change: number;
  updated: number;
  streaming: boolean;
};
export function useHyperliquid(
  asset: Asset,
  minutes: number,
  enabled: boolean,
  following: boolean,
) {
  const symbol = asset,
    interval = minutes >= 60 ? minutes / 60 + "h" : minutes + "m",
    key = symbol + interval;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    let timer: number,
      bars: Candle[] | undefined,
      frame: Frame | undefined,
      seen = -1,
      loading = false;
    let lastKline: Candle | undefined, received: Candle | undefined;
    function refresh() {
      if (!bars || !frame?.last) return;
      const { last, open, streaming, candles } = frame;
      const candle = candles.get(interval);
      if (
        candle &&
        candle.bar !== lastKline &&
        candle.id >= seen &&
        candle.id <= last.id &&
        candle.bar.time >= bars.at(-1)!.time
      ) {
        lastKline = candle.bar;
        bars = [
          ...(lastKline.time === bars.at(-1)!.time
            ? bars.slice(0, -1)
            : bars.slice(-259)),
          lastKline,
        ];
        seen = candle.id;
      }
      for (const p of frame.prints) {
        if (p.id <= seen) continue;
        bars = appendPrint(bars, minutes, p);
        seen = p.id;
      }
      if (last.id > seen) {
        bars = appendPrint(bars, minutes, { ...last, qty: 0 });
        seen = last.id;
      }
      setSnapshot({
        asset,
        minutes,
        key,
        bars,
        change: open ? (last.price / open - 1) * 100 : 0,
        updated: last.time - frame.offset,
        streaming,
      });
      setFailed(frame.failed ? key : "");
    }
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const rows = await request(
          {
            type: "candleSnapshot",
            req: {
              coin: asset,
              interval,
              startTime: Date.now() - 260 * minutes * 60000,
              endTime: Date.now(),
            },
          },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        const next: Candle[] = rows.slice(-260).map(readCandle);
        if (
          !next.length ||
          next.some(
            (b, i) =>
              !Object.values(b).every(Number.isFinite) ||
              b.close <= 0 ||
              (i > 0 && b.time !== next[i - 1].time + minutes),
          ) ||
          Math.abs(
            Date.now() +
              (frame?.offset ?? 0) -
              (epoch + next.at(-1)!.time * 60000),
          ) >
            minutes * 60000 + 30000
        )
          throw Error();
        bars = next;
        seen = frame?.last?.id ?? -1;
        lastKline = undefined;
        refresh();
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setFailed(key);
          timer = window.setTimeout(
            load,
            e instanceof Error && e.message === "rate" ? 60000 : 5000,
          );
        }
      } finally {
        loading = false;
      }
    }
    void load();
    const off = listen(asset, (next) => {
      const previous = frame;
      frame = next;
      if (next.failed) setFailed(key);
      if (previous?.failed && !next.failed && bars) void load();
      if (
        previous &&
        previous.last === next.last &&
        previous.streaming === next.streaming &&
        previous.failed === next.failed &&
        previous.open === next.open &&
        received === next.candles.get(interval)?.bar
      )
        return;
      received = next.candles.get(interval)?.bar;
      refresh();
    });
    return () => {
      off();
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [asset, enabled, interval, key, minutes, symbol]);
  return {
    // Keep the entire previous chart, including its symbol, until the next
    // market has both a quote and a candle history.
    feed:
      enabled &&
      (snapshot?.key === key ||
        (following && failed !== key && snapshot?.minutes === minutes))
        ? snapshot
        : undefined,
    failed: failed === key,
  };
}

export function useBook(asset: string, enabled: boolean) {
  const [state, set] = useState<{
    asset: string;
    book?: Book;
    error?: boolean;
    streaming?: boolean;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    let current: Book | undefined, timer: number;
    async function fallback() {
      if (current || ctrl.signal.aborted) return;
      try {
        const data = await request(
          { type: "l2Book", coin: asset },
          ctrl.signal,
        );
        if (!current && !ctrl.signal.aborted)
          set({ asset, book: readBook(data) });
      } catch {
        if (!current && !ctrl.signal.aborted) set({ asset, error: true });
      }
      if (!current && !ctrl.signal.aborted)
        timer = window.setTimeout(fallback, 5000);
    }
    const off = listen(asset, ({ book }) => {
      if (current === book) return;
      current = book;
      clearTimeout(timer);
      if (book) set({ asset, book, streaming: true });
      else {
        set({ asset, error: true });
        void fallback();
      }
    });
    if (!current) void fallback();
    return () => {
      off();
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [asset, enabled]);
  return state?.asset === asset ? state : { asset };
}
