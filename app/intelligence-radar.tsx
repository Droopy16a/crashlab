import { useEffect, useRef, useState } from "react";
import type { opportunities } from "./intelligence-opportunities";
import { priceText, quoteText } from "./market";
type Data = Awaited<ReturnType<typeof opportunities>>;
const bps = (v?: number | null) => (v == null ? "—" : priceText(v) + " bps");
const pct = (v?: number | null) => (v == null ? "—" : priceText(v * 100) + "%");
export function Radar({ id, signals }: { id?: string; signals: boolean }) {
  const [data, set] = useState<Data>();
  const [error, warn] = useState("");
  const [busy, load] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  return (
    <>
      <form
        className="intel-radar"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          const list = String(fields.get("assets")).trim().toUpperCase();
          const next = new AbortController();
          ctrl.current = next;
          warn("");
          load(true);
          try {
            const res = await fetch("/api/live", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: next.signal,
              body: JSON.stringify({
                op: "opportunity_preview",
                assets: list ? list.split(/[,\s]+/) : undefined,
                horizonSeconds: Number(fields.get("time")),
                notional: Number(fields.get("size")),
                agent: id,
              }),
            });
            const d = await res.json();
            if (!res.ok) throw Error(d.error);
            set(d);
          } catch (err) {
            if (!next.signal.aborted)
              warn(err instanceof Error ? err.message : "Scan unavailable");
          } finally {
            if (!next.signal.aborted) load(false);
          }
        }}
      >
        <label>
          Live markets
          <input name="assets" placeholder="12 markets · or type BTC, ETH…" />
        </label>
        <label>
          Size · USDT
          <input
            name="size"
            type="number"
            defaultValue="1000"
            min=".01"
            max="1000000000"
            step=".01"
            required
          />
        </label>
        <label>
          Horizon
          <select name="time" defaultValue="300">
            <option value="30">30s</option>
            <option value="60">1m</option>
            <option value="300">5m</option>
          </select>
        </label>
        <button disabled={busy}>{busy ? "Scanning…" : "Scan live"}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!data ? (
        <p>
          Compare Binance Spot markets and cash after estimated execution costs.
          This live snapshot is independent of training.
        </p>
      ) : (
        <>
          <small>
            Snapshot · {new Date(data.asOf).toISOString().slice(11, 19)} UTC ·{" "}
            {priceText(data.notional)} USDT · {data.horizonSeconds}s
          </small>
          <p>
            {signals
              ? "Pressure across consecutive 15s windows and the strongest correlation over 60 one-minute returns."
              : "Ranked by historical mean after costs. Expand a direction for sample size and uncertainty."}
          </p>
          {signals && data.accuracy && (
            <p>
              Observed direction hits · Flow {data.accuracy.flow.hits}/
              {data.accuracy.flow.total} · EMA {data.accuracy.ema.hits}/
              {data.accuracy.ema.total}
            </p>
          )}
          <div className="intel-feed intel-results">
            {signals
              ? data.markets.map((m) => (
                  <details key={m.asset} className="intel-event">
                    <summary>
                      <strong>{m.asset}</strong> · {m.regime}
                      <small>
                        {pct(m.buyShare)} buys · {m.persistence.side} for{" "}
                        {m.persistence.seconds}s
                      </small>
                    </summary>
                    <small>
                      Relative 60s move {bps(m.relative60sBps)}{" "}
                      {m.peers[0] && m.peers[0].r != null
                        ? " · " +
                          m.peers[0].asset +
                          " correlation " +
                          priceText(m.peers[0].r)
                        : ""}
                    </small>
                    {Object.entries(m.levels).map(([time, l]) => (
                      <small key={time}>
                        {time} ·{" "}
                        {l
                          ? l.state +
                            " · " +
                            quoteText(l.support) +
                            " – " +
                            quoteText(l.resistance)
                          : "Unavailable"}
                      </small>
                    ))}
                    <small>
                      Forward test · {m.forward.n} windows · {m.forward.cash}{" "}
                      cash · {bps(m.forward.meanBps)} average
                    </small>
                  </details>
                ))
              : data.ranking.map((r, i) => {
                  const market = data.markets.find((m) => m.asset === r.asset);
                  const d = market?.directions.find((x) => x.side === r.side);
                  const row = (
                    <span className="intel-ranking">
                      <span>
                        {i + 1} · {d ? r.asset + " " + r.side : "Cash"}
                      </span>
                      <b>{bps(r.meanBps)}</b>
                    </span>
                  );
                  return d ? (
                    <details key={r.asset + r.side} className="intel-event">
                      <summary>{row}</summary>
                      <small>
                        {d.costBps == null
                          ? "Insufficient depth"
                          : "Round trip " + bps(d.costBps)}{" "}
                        · {d.n ?? 0} matches
                      </small>
                      <small>
                        Win share {pct(d.winShare)}{" "}
                        {d.winInterval95 &&
                          " · 95% interval " +
                            d.winInterval95.map(pct).join(" – ")}
                      </small>
                      {id && (
                        <small>
                          Same regime · {d.memory.exits} prior exits ·{" "}
                          {priceText(d.memory.net)} USDT
                        </small>
                      )}
                    </details>
                  ) : (
                    <div key="cash" className="intel-event">
                      {row}
                    </div>
                  );
                })}
          </div>
          <details>
            <summary>Method</summary>
            <p>{data.method}</p>
          </details>
        </>
      )}
    </>
  );
}
