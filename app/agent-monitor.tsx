import { useEffect, useState } from "react";
import type { AgentActivity as Activity } from "./agents";
import type { Annotation } from "./agent-drawings";
type AgentActivity = Activity & { drawings?: Annotation[] };
import { dateAt, start, quoteText, priceText } from "./market";

import { Holding } from "./positions";
import {
  IconBriefcase,
  IconLayoutSidebarRightCollapse,
} from "@tabler/icons-react";
export type Client = { id: string; name: string; tool: string };
export function useAgentMonitor() {
  const [agent, setAgent] = useState<Client>();
  const [runs, setRuns] = useState<AgentActivity[] | null>();
  const [interval, period] = useState(1);
  const [selected, select] = useState("");
  const [offline, disconnect] = useState(false);
  function watch(next?: Client) {
    setAgent(next);
    setRuns(undefined);
    period(1);
    select("");
    disconnect(false);
  }
  useEffect(() => {
    if (!agent) return;
    const controller = new AbortController();
    let timer: number;
    async function poll(client: Client) {
      try {
        const options = {
          cache: "no-store" as const,
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        };
        const [response, presence] = await Promise.all([
          fetch(
            "/api/agents?agent=" + client.id + "&interval=" + interval,
            options,
          ),
          fetch("/api/mcp-presence", options),
        ]);
        if (!response.ok || !presence.ok) throw Error();
        const data: AgentActivity[] = await response.json();
        const { agents } = await presence.json();
        if (!controller.signal.aborted) {
          setRuns(data);
          disconnect(!agents.some((a: Client) => a.id === client.id));
          select((prev) =>
            data.some((r) => r.id === prev) ? prev : (data[0]?.id ?? ""),
          );
        }
      } catch {
        if (!controller.signal.aborted) setRuns(null);
      }
      if (!controller.signal.aborted)
        timer = window.setTimeout(() => poll(client), 1000);
    }
    void poll(agent);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [agent, interval]);
  const run = runs?.find((r) => r.id === selected);
  return { agent, runs, interval, period, run, watch, select, offline };
}

export function AgentControls({
  monitor,
}: {
  monitor: ReturnType<typeof useAgentMonitor>;
}) {
  const { agent, runs, run, select, watch, offline } = monitor;
  return (
    <footer className="agent-controls">
      <div className="glass dock">
        <div>
          <strong>{agent?.name}</strong>
          <small>
            {offline
              ? "Disconnected"
              : run
                ? run.state.done
                  ? "Complete"
                  : "Following · Read only"
                : "Read only"}
          </small>
        </div>
        {runs && runs.length > 1 && (
          <select
            aria-label="Training session"
            value={run?.id}
            onChange={(e) => select(e.target.value)}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.state.asset} · {r.id.slice(0, 6)}
              </option>
            ))}
          </select>
        )}
        {run && (
          <div className="agent-time">
            {run.state.clock - start} / {run.duration} min · {run.steps} steps
            <small>
              {dateAt(run.state.visible + run.offset)
                .toISOString()
                .slice(0, 16)
                .replace("T", " ")}{" "}
              UTC
            </small>
          </div>
        )}
        <button onClick={() => watch()}>Stop watching</button>
      </div>
    </footer>
  );
}

export function AgentPositions({ run }: { run?: AgentActivity }) {
  const [expanded, expand] = useState(
    () => !window.matchMedia("(max-width: 1000px)").matches,
  );
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 1000px)");
    const adapt = () => expand(!narrow.matches);
    narrow.addEventListener("change", adapt);
    return () => narrow.removeEventListener("change", adapt);
  }, []);
  const state = run?.state;
  const pnl = run ? run.state.equity - run.capital : 0;
  return (
    <article
      className="glass positions observer-positions"
      data-expanded={expanded}
      aria-label="Agent positions"
    >
      <div className="position-heading">
        {expanded && <h2>Positions</h2>}
        <button
          title={expanded ? "Collapse positions" : "Expand positions"}
          onClick={() => expand(!expanded)}
        >
          <IconLayoutSidebarRightCollapse />
        </button>
      </div>
      {!expanded ? (
        <button
          className="position-count"
          aria-label="Show agent positions"
          onClick={() => expand(true)}
        >
          <IconBriefcase />
          {!!run?.positions.length && <span>{run.positions.length}</span>}
        </button>
      ) : run && state ? (
        <>
          {" "}
          <div className="position-summary">
            Open {run.positions.filter((p) => p.entry).length} · Pending{" "}
            {run.positions.filter((p) => !p.entry).length}
          </div>
          {run.positions.map((p) => (
            <Holding
              key={run.id + p.id}
              p={p}
              quote={{ price: state.price, updated: null }}
              currency={run.currency}
              settings={run.settings}
              blocked
            />
          ))}
          {!run.positions.length && <p>No open positions</p>}
          {run.closed.length > 0 && (
            <details>
              <summary>Recent exits</summary>
              {run.closed.map((t) => (
                <div key={t.id} className="watch-close">
                  {t.side} #{t.id} · {t.reason}
                  <small>
                    {quoteText(t.entry)} → {quoteText(t.exit)} ·{" "}
                    {priceText(t.pnl)} {run.currency}
                  </small>
                </div>
              ))}
            </details>
          )}
          <div className="watch-account">
            <div>
              Balance
              <strong>
                {priceText(state.balance)} {run.currency}
              </strong>
            </div>
            <div>
              Equity
              <strong>
                {priceText(state.equity)} {run.currency}
              </strong>
            </div>
            <div>
              Available<strong>{priceText(state.available)}</strong>
            </div>
            <div>
              Net P&amp;L
              <strong>
                {pnl > 0 ? "+" : ""}
                {priceText(pnl)}
              </strong>
            </div>
            <div>
              Return<strong>{((100 * pnl) / run.capital).toFixed(3)}%</strong>
            </div>
          </div>
          <details>
            <summary>Recent actions</summary>
            {!run.steps ? (
              <p>Waiting for the first step.</p>
            ) : (
              <div className="lab-table">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Minute",
                        "Action",
                        "Result",
                        "Price",
                        "Reward",
                        "Equity",
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {run.recent.map((row) => (
                      <tr key={row.clock}>
                        <td>{row.clock - start}</td>
                        <td>
                          {row.action}
                          {(row.action === "long" || row.action === "short") &&
                            " · " +
                              Number((row.fraction * 100).toFixed(2)) +
                              "% · " +
                              row.leverage +
                              "×"}
                        </td>
                        <td>{row.result}</td>
                        <td>{quoteText(row.price)}</td>
                        <td>{priceText(row.reward)}</td>
                        <td>{priceText(row.equity)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>
        </>
      ) : (
        <p>Waiting for training data</p>
      )}
    </article>
  );
}
