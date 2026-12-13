import { useEffect, useState } from "react";
import { epoch, type Candle, type Asset } from "./market";

type Snapshot = {
  key: string;
  bars: Candle[];
  change: number;
  updated: number;
};

export function useBinance(asset: Asset, minutes: number, enabled: boolean) {
  const symbol = asset + "USDT";
  const interval = minutes >= 60 ? minutes / 60 + "h" : minutes + "m";
  const key = symbol + interval;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState("");
  // Never reuse an earlier subscription when a market becomes active again.
  const subscription = enabled ? key : "";
  const [previous, remember] = useState(subscription);
  if (previous !== subscription) {
    remember(subscription);
    setSnapshot(undefined);
    setFailed("");
  }
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      let delay = 5000;
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(8000),
      ]);
      async function request(path: string) {
        const res = await fetch(
          "https://data-api.binance.vision/api/v3/" + path,
          { signal, cache: "no-store" },
        );
        if (!res.ok) {
          if ([418, 429].includes(res.status))
            delay = Math.max(
              60000,
              Number(res.headers.get("Retry-After") || 0) * 1000,
            );
          throw new Error("Market unavailable");
        }
        return res.json();
      }
      try {
        const [rows, ticker] = await Promise.all([
          request(
            "klines?symbol=" + symbol + "&interval=" + interval + "&limit=260",
          ),
          request("ticker/24hr?symbol=" + symbol),
        ]);
        const bars: Candle[] = rows.map(([t, o, h, l, c, v]: number[]) => ({
          time: (Number(t) - epoch) / 60000,
          open: Number(o),
          high: Number(h),
          low: Number(l),
          close: Number(c),
          volume: Number(v),
        }));
        const change = Number(ticker.priceChangePercent);
        const updated = Number(ticker.closeTime);
        const last = bars.at(-1);
        if (
          !last ||
          ticker.symbol !== symbol ||
          !Number.isFinite(change + updated) ||
          Math.abs(Date.now() - updated) > 30000 ||
          Math.abs(updated - (epoch + last.time * 60000)) >
            minutes * 60000 + 10000 ||
          bars.some(
            (b, i) =>
              !Object.values(b).every(Number.isFinite) ||
              (i > 0 && b.time !== bars[i - 1].time + minutes),
          )
        )
          throw new Error("Invalid or delayed snapshot");
        if (!controller.signal.aborted) {
          setSnapshot({ key, bars, change, updated });
          setFailed("");
        }
      } catch {
        if (!controller.signal.aborted) setFailed(key);
        delay = Math.max(delay, 10000);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, delay);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, key, minutes, symbol, interval]);
  return {
    feed: snapshot?.key === key ? snapshot : undefined,
    failed: failed === key,
  };
}
