import { Radar } from "./intelligence-radar";
import "./intelligence.css";
import { useEffect, useState } from "react";
import type { Client } from "./agent-monitor";
import type { journal, review } from "./journal";
import type { walkForward } from "./intelligence";
import { priceText, quoteText } from "./market";
import { IconActivity, IconChevronRight } from "@tabler/icons-react";

type Memory = ReturnType<typeof journal> & {
  review: ReturnType<typeof review>;
};
type Test = ReturnType<typeof walkForward>;
function Activity({ event }: { event: Memory["events"][number] }) {
  const d = event.detail;
  const facts = [
    d.error,
    d.flow?.buyShare != null &&
      "Buy share " + priceText(d.flow.buyShare * 100) + "%",
    d.publicDepth && "Spread " + quoteText(d.publicDepth.spread),
    d.immediateRoundTrip &&
      "Round trip " + priceText(d.immediateRoundTrip.net) + " USDT",
    d.source,
    d.returnPct != null && "Return " + priceText(d.returnPct) + "%",
    d.equity != null && "Equity " + priceText(d.equity),
    d.maxDrawdownPct != null && "Drawdown " + priceText(d.maxDrawdownPct) + "%",
    d.regime ?? d.context?.regime,
    d.strategy,
    d.positionId && "#" + d.positionId,
    d.action,
    d.result,
    d.entry != null
      ? "Entry " + quoteText(d.entry)
      : d.close != null
        ? "Close " + quoteText(d.close)
        : d.price != null
          ? "Price " + quoteText(d.price)
          : null,
    d.exit != null && "Exit " + quoteText(d.exit),
    d.pnl != null && "Net " + priceText(d.pnl) + " USDT",
    d.fees != null && "Fees " + priceText(d.fees),
    d.fillPct != null && "Fill " + priceText(d.fillPct) + "%",
    d.impactBps != null && "Impact " + priceText(d.impactBps) + " bps",
    d.breakEven != null && "Break-even " + quoteText(d.breakEven),
    d.confidence != null &&
      "Confidence " + Math.round(d.confidence * 100) + "%",
    d.rsi14 != null && "RSI " + priceText(d.rsi14),
    d.imbalance != null && "Imbalance " + priceText(d.imbalance * 100) + "%",
    d.pearson != null && d.other + " correlation " + priceText(d.pearson),
    d.buyShare != null && "Buy share " + priceText(d.buyShare * 100) + "%",
    d.grossNotional != null && "Exposure " + priceText(d.grossNotional),
    d.favorablePct != null && "Best move " + priceText(d.favorablePct) + "%",
    d.adversePct != null && "Worst move " + priceText(d.adversePct) + "%",
    d.net != null && "Test net " + priceText(d.net),
    d.reason,
  ].filter(Boolean);
  return (
    <div className="intel-event">
      <div>
        <strong>
          {event.asset} {event.action.replaceAll("_", " ")}
        </strong>
        <time title={new Date(event.at).toISOString()}>
          {new Date(event.at).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}
        </time>
      </div>
      {facts.length > 0 && <small>{facts.join(" · ")}</small>}
    </div>
  );
}
function Review({ data }: { data: Memory["review"] }) {
  const { trades, ema, flow, medianLatencyMs, estimated, previews, fees } =
    data;
  if (!trades.length && !data.missed.length)
    return (
      <p>
        Close a simulated agent position to review its signals and execution.
      </p>
    );
  const score = (s: typeof ema) => (s.total ? s.hits + " of " + s.total : "—");
  const seconds = (value?: number | null) =>
    value == null ? "—" : priceText(value / 1000) + " s";
  return (
    <>
      <div className="intel-stats">
        <div>
          <small>Flow hits</small>
          <strong>{score(flow)}</strong>
        </div>
        <div>
          <small>EMA hits</small>
          <strong>{score(ema)}</strong>
        </div>
        <div>
          <small>Median delay</small>
          <strong>{seconds(medianLatencyMs)}</strong>
        </div>
      </div>
      <div className="intel-event">
        <strong>Signal accuracy</strong>
        <small>
          How often buy or sell pressure and the EMA 9/21 trend matched the move
          from entry to exit. Ties and missing signals are excluded.
        </small>
      </div>
      <div className="intel-event">
        <strong>Decision latency</strong>
        <small>
          Time from the last observation within five minutes to order
          submission.
          {estimated > 0 &&
            " " +
              estimated +
              " older measurements include the browser response."}
        </small>
      </div>
      <div className="intel-event">
        <strong>Execution efficiency</strong>
        <small>
          {previews} of {trades.length} exits linked to a preview ·{" "}
          {priceText(fees)} USDT in fees
        </small>
      </div>
      <div className="intel-event">
        <strong>Post-trade analysis</strong>
        <small>Latest {trades.length} exits · Net in USDT</small>
      </div>
      <details className="intel-secondary">
        <summary>Missed opportunities · {data.missed.length}</summary>
        <small>
          Unentered positive estimates from agent scans with a later observation
          near the horizon. Includes losing outcomes. Entry costs use the
          original estimate.
        </small>
        {data.missed.map((m, i) => (
          <div className="intel-event" key={i}>
            {m.asset} {m.side} · {m.seconds}s · {priceText(m.netBps)} bps
          </div>
        ))}
      </details>
      <div className="intel-feed">
        {trades.map((t) => (
          <details key={t.seq} className="intel-event">
            <summary>
              <strong>
                {t.asset} {t.side} #{t.id}
              </strong>{" "}
              · {priceText(t.pnl)} USDT
              {t.notes.length > 0 && <small>{t.notes.join(" · ")}</small>}
            </summary>
            <small>
              {t.regime ?? "No regime"} ·{" "}
              {t.buyShare == null
                ? "No flow"
                : priceText(100 * t.buyShare) + "% buys"}{" "}
              · Delay {seconds(t.latencyMs)}
            </small>
            <small>
              Entry {quoteText(t.entry)} → Exit {quoteText(t.exit)} · Fees{" "}
              {priceText(t.fees)} USDT
            </small>
            {t.submissionToExecutionMs != null && (
              <small>
                Submission to execution {t.submissionToExecutionMs} ms ·
                Execution to first fill{" "}
                {t.executionToFillMs == null
                  ? "—"
                  : t.executionToFillMs + " ms"}
              </small>
            )}
            <small>
              Cash difference {priceText(t.cashDelta)} USDT · Opposite side{" "}
              {priceText(t.reversedApprox)} USDT assuming identical prices and
              fees
            </small>
            {t.requested != null && t.filled != null && (
              <small>
                Filled {priceText(t.filled)} of {priceText(t.requested)} USDT
              </small>
            )}
            {t.preview && t.entryDriftBps != null && (
              <small>
                Preview {priceText(t.preview.requested)} USDT at{" "}
                {quoteText(t.preview.entry)} ·{" "}
                {priceText(Math.abs(t.entryDriftBps))} bps{" "}
                {t.entryDriftBps > 0
                  ? "worse"
                  : t.entryDriftBps < 0
                    ? "better"
                    : "difference"}
              </small>
            )}
            {t.impactBps != null && t.exitImpactBps != null && (
              <small>
                Impact · Entry {priceText(t.impactBps)} bps · Exit{" "}
                {priceText(t.exitImpactBps)} bps
              </small>
            )}
          </details>
        ))}
      </div>
    </>
  );
}
function Timeline({ id, showReview }: { id: string; showReview: boolean }) {
  const [memory, set] = useState<Memory>();
  const [cursor, page] = useState<number>();
  const [offline, warn] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const res = await fetch(
          "/api/live?agent=" + id + (cursor ? "&before=" + cursor : ""),
          { signal: ctrl.signal, cache: "no-store" },
        );
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!ctrl.signal.aborted) {
          set(data);
          warn(false);
        }
      } catch {
        if (!ctrl.signal.aborted) warn(true);
      }
      if (!ctrl.signal.aborted) timer = window.setTimeout(refresh, 2000);
    }
    void refresh();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [id, cursor]);
  if (offline) return <p>Journal unavailable. Retrying…</p>;
  if (!memory) return <p>Loading journal…</p>;
  if (showReview) return <Review data={memory.review} />;
  return (
    <>
      <div className="intel-stats">
        {[
          ["Net · USDT", priceText(memory.net)],
          ["Fees · USDT", priceText(memory.fees)],
          [
            "Win rate",
            memory.winRate === null ? "—" : priceText(memory.winRate) + "%",
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <small>
        {memory.profile} · {memory.exits} live{" "}
        {memory.exits === 1 ? "exit" : "exits"} · Gross{" "}
        {priceText(Math.abs(memory.gross) < 0.005 ? 0 : memory.gross)} USDT
      </small>
      {memory.review.trades.length > 0 && (
        <p>
          Last {memory.review.trades.length} exits · {memory.review.previews}{" "}
          linked previews ·{" "}
          {
            memory.review.trades.filter((t) =>
              t.notes.includes("Partial entry"),
            ).length
          }{" "}
          with partial entries
        </p>
      )}
      {memory.costReversals > 0 && (
        <p>Fees turned {memory.costReversals} gross wins into net losses.</p>
      )}
      {memory.breakdown.length > 0 && (
        <details>
          <summary>Performance by market</summary>
          {memory.breakdown.map((row, i) => (
            <div className="intel-event" key={i}>
              <div>
                <strong>
                  {[row.asset, row.strategy, row.regime]
                    .filter(Boolean)
                    .join(" · ")}
                </strong>
                <span>{priceText(Number(row.net))} USDT</span>
              </div>
              <small>
                {Number(row.exits)} exits · Fees {priceText(Number(row.fees))}
              </small>
            </div>
          ))}
        </details>
      )}
      <h4>Journal</h4>
      <div className="intel-feed">
        {memory.events.map((event) => (
          <Activity key={event.seq} event={event} />
        ))}
        {!memory.events.length && (
          <p>Waiting for this agent’s first observation or trade.</p>
        )}
      </div>
      <div className="intel-row">
        {cursor && <button onClick={() => page(undefined)}>Latest</button>}
        {memory.next && (
          <button onClick={() => page(memory.next ?? undefined)}>
            Older <IconChevronRight size={14} />
          </button>
        )}
      </div>
    </>
  );
}
function Evaluation({ asset }: { asset: string }) {
  const [result, set] = useState<Test>();
  const [loading, busy] = useState(false);
  const [error, warn] = useState("");
  const [interval, period] = useState("1m");
  return (
    <>
      <div className="intel-row">
        <strong>{asset}/USDT</strong>
        <select
          aria-label="Test timeframe"
          value={interval}
          disabled={loading}
          onChange={(e) => {
            period(e.target.value);
            set(undefined);
          }}
        >
          {["1m", "5m", "15m", "1h", "4h", "1d"].map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <button
          disabled={loading}
          onClick={async () => {
            busy(true);
            warn("");
            set(undefined);
            try {
              const response = await fetch("/api/live", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ op: "evaluate", asset, interval }),
              });
              const data = await response.json();
              if (!response.ok) throw Error(data.error);
              set(data);
            } catch (e) {
              warn(e instanceof Error ? e.message : "History unavailable");
            } finally {
              busy(false);
            }
          }}
        >
          {loading ? "Testing…" : "Run test"}
        </button>
      </div>
      <p>
        Compare hold long, momentum and mean reversion on Hyperliquid history. Each
        round picks the best rule over 180 candles and tests it on the next 60.
      </p>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <strong>
            {priceText(result.net)} USDT net · {result.profitableWindows}/
            {result.windows.length} profitable windows
          </strong>
          <p>
            {result.model} · {result.slippageBps} bps slippage per side
          </p>
          {result.windows.map((w) => (
            <details key={w.start}>
              <summary>
                {new Date(w.start).toISOString().slice(0, 16).replace("T", " ")}{" "}
                UTC · {w.selected} · {priceText(w.outcome.realized)}
              </summary>
              {w.results.map((r) => (
                <div className="intel-event" key={r.name}>
                  <div>
                    <strong>{r.name}</strong>
                    <span>{priceText(r.realized)} USDT</span>
                  </div>
                  <small>
                    {r.trades} trades · Fees {priceText(r.fees)} · Drawdown{" "}
                    {priceText(r.maxDrawdownPct)}%
                  </small>
                </div>
              ))}
            </details>
          ))}
        </>
      )}
    </>
  );
}
export default function Intelligence({
  agents,
  asset,
}: {
  agents: Client[];
  asset: string;
}) {
  const [selected, select] = useState("");
  const [tab, selectTab] = useState("Overview");
  const current = agents.find((a) => a.id === selected) ?? agents[0];
  return (
    <div className="intelligence">
      <h3>
        <IconActivity size={19} />
        Agent Intelligence 3.0
      </h3>
      <div className="source-switch intel-tabs">
        {["Overview", "Opportunities", "Signals", "Review"].map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => selectTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {current && (
        <>
          <select
            aria-label="Agent journal"
            value={current.id}
            onChange={(e) => select(e.target.value)}
          >
            {agents.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name} · #{a.id.slice(0, 6)}
              </option>
            ))}
          </select>
        </>
      )}
      {tab === "Signals" || tab === "Opportunities" ? (
        <Radar key={current?.id} id={current?.id} signals={tab === "Signals"} />
      ) : current ? (
        <>
          <Timeline
            key={current.id}
            id={current.id}
            showReview={tab === "Review"}
          />
        </>
      ) : (
        <p>
          Connect an MCP agent to view its observations, fills and performance.
        </p>
      )}
      {tab === "Overview" && (
        <details className="intel-secondary">
          <summary>Walk-forward</summary>
          <Evaluation asset={asset} />
        </details>
      )}
    </div>
  );
}
