import { access, featureFor, type Access } from "./replay-access";
import Link from "next/link";
import { useBook } from "./use-hyperliquid";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  IconBook,
  IconFlask,
  IconRobot,
  IconChartPie,
  IconX,
  IconDownload,
  IconArrowRight,
  IconDeviceFloppy,
} from "@tabler/icons-react";
import MarketSearch from "./market-search";
import { IconSearch } from "@tabler/icons-react";
import {
  assets,
  quoteText,
  priceText as money,
  start,
  type Asset,
} from "./market";
import {
  engineVersion,
  report,
  executionAt,
  type Account,
  type Execution,
} from "./trades";
import {
  faults,
  marketEvents,
  synthetic,
  historical,
  type Scenario,
} from "./scenarios";
import {
  exportFile,
  listRuns,
  saveRun,
  restoreRun,
  sourceLabel,
  type LabState,
  type Run,
  type LabPage,
} from "./session";
import type { Quotes } from "./positions";
import { loadTicks, minuteUs, tickTime } from "./ticks";
import { type Client } from "./agent-monitor";
import "./lab.css";

type Input = { lab: LabState; account: Account; quotes: Quotes };
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Unable to complete the request.";
const symbols = {
  CrashLab: IconFlask,
  Sessions: IconDeviceFloppy,
  "Agent Lab": IconRobot,
  Portfolio: IconChartPie,
  Depth: IconBook,
};
const tabs: LabPage[] = [
  "CrashLab",
  "Sessions",
  "Agent Lab",
  "Portfolio",
  "Depth",
];
export default function Lab({ lab, account, quotes }: Input) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const { page, run, view } = lab;
  return (
    <dialog
      ref={dialog}
      className="lab"
      aria-label="Safewreck tools"
      onCancel={() => lab.show(null)}
      onClick={(e) => {
        if (e.target === e.currentTarget) lab.show(null);
      }}
    >
      <div className="lab-inner">
        <div className="lab-top">
          <div>
            {tabs.slice(run ? 0 : 2).map((tab) => {
              const SymbolIcon = symbols[tab];
              return (
                <button
                  key={tab}
                  title={tab}
                  aria-label={tab}
                  aria-pressed={page === tab}
                  onClick={() => lab.show(tab)}
                >
                  <SymbolIcon />
                  <span>{tab}</span>
                </button>
              );
            })}
          </div>
          <button title="Close tools" onClick={() => lab.show(null)}>
            <IconX />
          </button>
        </div>
        <div className="lab-body" key={page}>
          {run && page === "CrashLab" && <SetupForm run={run} lab={lab} />}
          {run && page === "Sessions" && (
            <Sessions run={run} lab={lab} account={account} />
          )}
          {page === "Agent Lab" && (
            <ExternalAgents live={!run} watch={lab.watch} />
          )}
          {page === "Portfolio" && (
            <Report account={account} lab={lab} quotes={quotes} />
          )}
          {page === "Depth" && (
            <Book
              key={view.asset}
              lab={lab}
              account={account}
              quotes={quotes}
            />
          )}
        </div>
      </div>
    </dialog>
  );
}

const stressOptions = [
  "None",
  "Liquidity shortage",
  "Spread widening",
  "Execution delay",
  "Partial fills",
  "Order rejection",
  "Delayed cancellation",
  "Exchange outage",
  "Fee increase",
  "Reduced depth",
];
function SetupForm({ run, lab }: { run: Run; lab: LabState }) {
  const { scenario: s, execution: x } = run;
  const [source, setSource] = useState<Scenario["source"]>(
    lab.requestedAsset ? "historical" : s.source,
  );
  const [market, setMarket] = useState(lab.requestedAsset ?? lab.view.asset);
  const [search, showSearch] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const [useTicks, setTicks] = useState(!!run.dataset.tape);
  const ticks = source === "historical" && useTicks;
  const unit = source === "historical" ? "USDC" : "USD";
  const [usage, setUsage] = useState<Access>();
  useEffect(() => {
    const controller = new AbortController();
    access(undefined, controller.signal)
      .then(setUsage)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function field(
    name: string,
    label: string,
    value: number,
    min: number,
    max: number,
    step = 1,
  ) {
    return (
      <label>
        {label}
        <input
          required
          name={name}
          type="number"
          defaultValue={value}
          min={min}
          max={max}
          step={step}
        />
      </label>
    );
  }
  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (key: string) => String(form.get(key));
    const n = (key: string) => Number(form.get(key));
    const scenario: Scenario = {
      source,
      date: text("date"),
      event: ticks ? "none" : (text("event") as Scenario["event"]),
      fault: ticks ? "none" : (text("fault") as Scenario["fault"]),
      duration: n("duration"),
      onset: n("onset"),
      length: n("length"),
      seed: n("seed"),
      volatility: source === "synthetic" ? n("volatility") : 1,
      intensity: n("intensity"),
    };
    const stress = n("stress");
    if (scenario.onset + scenario.length > scenario.duration) {
      if (stress || scenario.event !== "none" || scenario.fault !== "none") {
        setError(
          "The event must end within the replay. Reduce its start offset or length.",
        );
        return;
      }
      scenario.onset = 0;
      scenario.length = scenario.duration;
    }
    const execution: Partial<Execution> = {
      seed: scenario.seed,
      feeBps: n("fee"),
      spreadBps: n("spread"),
      slippageBps: n("slippage"),
      latency: n("latency") * (ticks ? 1000 : 1),
      depth: n("depth"),
      maxRiskPct: n("risk"),
      maxLeverage: n("maxLev"),
      cancelDelay: n("cancel") * (ticks ? 1000 : 1),
      rejectionPct: n("reject"),
    };
    if (stress) {
      const from = ticks
          ? Date.parse(scenario.date + "Z") * 1000 + scenario.onset * minuteUs
          : start + scenario.onset,
        to = from + scenario.length * (ticks ? minuteUs : 1),
        k = scenario.intensity;
      const overrides = [
        {},
        { depth: Math.max(1, n("depth") * (1 - k / 100)), slippageBps: k },
        { spreadBps: n("spread") + k * 2 },
        { latency: ticks ? k * 10000 : Math.ceil(k / 10) },
        { depth: Math.max(1, n("capital") * (1.01 - k / 100) * 0.1) },
        { rejectionPct: k },
        { cancelDelay: ticks ? k * 10000 : Math.ceil(k / 10) },
        { outageStart: from, outageEnd: to },
        { feeBps: n("fee") + k },
        { depth: Math.max(1, n("depth") * (1 - k / 100)) },
      ][stress];
      execution.stress = { start: from, end: to, overrides };
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const feature = featureFor(scenario, execution, n("capital"), stress);
      if (feature !== "preset" && usage?.plan?.toLowerCase() === "free")
        throw Error(
          "Custom scenarios and historical replays require Pro or higher.",
        );
      const dataset =
        source === "synthetic"
          ? synthetic(scenario)
          : ticks
            ? await loadTicks(
                scenario,
                text("asset") as Asset,
                controller.signal,
                form.get("trades") as File,
              )
            : await historical(
                scenario,
                controller.signal,
                assets.includes(market) ? assets : [market],
              );
      await access(feature, controller.signal);
      if (!controller.signal.aborted)
        lab.load({
          scenario,
          execution,
          capital: n("capital"),
          objective: n("objective"),
          asset: text("asset") as Asset,
          dataset,
          stress,
        });
    } catch (err) {
      if (!controller.signal.aborted) setError(message(err));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <form onSubmit={apply}>
      <h2>New replay</h2>
      <div className="lab-usage">
        <span>
          {usage
            ? usage.plan + " · " + usage.remaining + " simulations remaining"
            : "Simulation plan"}
        </span>
        <Link href="/pricing">View plans</Link>
      </div>
      {usage?.plan?.toLowerCase() === "free" && (
        <p>
          On Free, select a seeded market event with the default settings. Pro
          adds custom settings and historical replay.
        </p>
      )}
      <p>
        Start a new virtual account. Save the current run in Sessions first if
        you want to keep it.
      </p>
      <div className="source-switch">
        {(["synthetic", "historical"] as const).map((item) => (
          <button
            type="button"
            disabled={busy}
            key={item}
            aria-pressed={source === item}
            onClick={() => setSource(item)}
          >
            {item === "synthetic" ? "Seeded simulation" : "Hyperliquid history"}
          </button>
        ))}
      </div>
      {source === "historical" && (
        <>
          <div className="source-switch">
            {[false, true].map((value) => (
              <button
                disabled={busy}
                type="button"
                key={String(value)}
                aria-pressed={useTicks === value}
                onClick={() => setTicks(value)}
              >
                {value ? "Individual trades" : "Minute candles"}
              </button>
            ))}
          </div>
          {ticks && (
            <>
              <p>
                Import a chronological Hyperliquid trades JSON array for 1–60
                completed minutes. Up to 250,000 prints. Files stay in your
                browser and are checked against candle history. Without a file,
                only the latest ten prints are available.
              </p>
              <label>
                Trade file · JSON
                <input
                  type="file"
                  name="trades"
                  accept=".json,application/json"
                />
              </label>
            </>
          )}
        </>
      )}
      <div className="fields">
        {source === "synthetic" ? (
          <label>
            Starting market
            <select
              name="asset"
              defaultValue={assets.includes(market) ? market : "BTC"}
            >
              {assets.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
        ) : (
          <div className="setup-market">
            Starting market
            <input type="hidden" name="asset" value={market} />
            <button
              type="button"
              disabled={busy}
              onClick={() => showSearch(true)}
              title="Search crypto"
            >
              {market} perpetual
              <IconSearch />
            </button>
            {search && (
              <MarketSearch
                current={market}
                close={() => showSearch(false)}
                select={(a) => {
                  setMarket(a);
                  showSearch(false);
                }}
              />
            )}
          </div>
        )}
        <label>
          Start · UTC
          <input
            required
            name="date"
            type="datetime-local"
            key={source + String(ticks)}
            defaultValue={
              source === "historical" && s.source !== "historical"
                ? new Date(openedAt - (ticks ? 2 : 2882) * 60000)
                    .toISOString()
                    .slice(0, 16)
                : s.date
            }
          />
        </label>
        {field("capital", "Capital · " + unit, run.capital, 100, 100000000)}
        <div key={String(ticks)}>
          {field(
            "duration",
            "Duration · minutes",
            ticks ? (run.dataset.tape ? s.duration : 1) : s.duration,
            1,
            ticks ? 60 : 2880,
          )}
        </div>
        {field("seed", "Seed", s.seed, 1, 2147483647)}
        {field(
          "objective",
          "Return objective · %",
          run.objective,
          0,
          1000,
          0.1,
        )}
      </div>
      <h3>Stress window</h3>
      <div className="fields">
        <label>
          Market event
          <select
            key={String(ticks)}
            disabled={ticks}
            name="event"
            defaultValue={ticks ? "none" : s.event}
          >
            {Object.entries(marketEvents).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Execution event
          <select name="stress" defaultValue={run.stress ?? 0}>
            {stressOptions.map((v, i) => (
              <option key={v} value={i}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Feed event
          <select
            key={String(ticks)}
            disabled={ticks}
            name="fault"
            defaultValue={ticks ? "none" : s.fault}
          >
            {Object.entries(faults).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <div key={"onset" + ticks}>
          {field(
            "onset",
            "Start after · min",
            ticks && !run.dataset.tape ? 5 : s.onset,
            0,
            2879,
          )}
        </div>
        <div key={"length" + ticks}>
          {field(
            "length",
            "Length · min",
            ticks && !run.dataset.tape ? 5 : s.length,
            1,
            2880,
          )}
        </div>
        {field("intensity", "Intensity · %", s.intensity, 0, 100)}
      </div>
      <details>
        <summary>Execution and risk limits</summary>
        <div className="fields">
          {source === "synthetic" &&
            field(
              "volatility",
              "Synthetic volatility · ×",
              s.volatility,
              0,
              5,
              0.1,
            )}
          {field("fee", "Fee · bps", x.feeBps ?? 5, 0, 500, 0.1)}
          <div key={"spread" + ticks}>
            {field(
              "spread",
              "Spread · bps",
              ticks && !run.dataset.tape ? 0 : (x.spreadBps ?? 0),
              0,
              500,
              0.1,
            )}
          </div>
          <div key={"slippage" + ticks}>
            {field(
              "slippage",
              "Slippage · bps",
              ticks && !run.dataset.tape ? 0 : (x.slippageBps ?? 0),
              0,
              500,
              0.1,
            )}
          </div>
          {field(
            "depth",
            "Depth · " + unit + " / min",
            x.depth ?? 100000,
            1,
            100000000,
          )}
          <div key={"delay" + ticks}>
            {ticks
              ? field(
                  "latency",
                  "Latency · ms",
                  run.dataset.tape ? (x.latency ?? 0) / 1000 : 50,
                  0,
                  60000,
                )
              : field(
                  "latency",
                  "Latency · min",
                  run.dataset.tape ? 0 : (x.latency ?? 0),
                  0,
                  120,
                )}
          </div>
          <div key={"cancel" + ticks}>
            {ticks
              ? field(
                  "cancel",
                  "Cancel delay · ms",
                  run.dataset.tape ? (x.cancelDelay ?? 0) / 1000 : 50,
                  0,
                  60000,
                )
              : field(
                  "cancel",
                  "Cancel delay · min",
                  run.dataset.tape ? 0 : (x.cancelDelay ?? 0),
                  0,
                  120,
                )}
          </div>
          {field("reject", "Rejections · %", x.rejectionPct ?? 0, 0, 100)}
          {field("maxLev", "Max leverage · ×", x.maxLeverage ?? 20, 1, 20)}
          {field("risk", "Margin cap · %", x.maxRiskPct ?? 100, 1, 100)}
        </div>
      </details>
      {source === "historical" && !ticks && (
        <p>
          Uses Hyperliquid perpetual candles with a one-day warm-up. Choose a
          start within the last 59 hours. Market events modify history.
        </p>
      )}
      {error && (
        <p role="alert">
          {error} <Link href="/pricing">View plans</Link>
        </p>
      )}
      <button className="primary" disabled={busy}>
        {busy
          ? ticks
            ? "Verifying trades…"
            : "Loading candles…"
          : "Start replay"}
        <IconArrowRight />
      </button>
    </form>
  );
}

function Sessions({
  run,
  lab,
  account,
}: {
  run: Run;
  lab: LabState;
  account: Account;
}) {
  const [keys, setKeys] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [name, rename] = useState(sourceLabel(run) + " · " + lab.view.asset);
  useEffect(() => {
    listRuns()
      .then(setKeys)
      .catch((e) => setNotice(message(e)));
  }, []);
  return (
    <>
      <h2>Sessions</h2>
      <p>
        Checkpoints stay in this browser and include candles, open trades, chart
        drawings and the simulated clock.
      </p>
      <form
        className="save-row"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await saveRun(
              { ...lab.view, run, account, version: engineVersion },
              name,
            );
            setKeys(await listRuns());
            setNotice("Checkpoint saved.");
          } catch (err) {
            setNotice(message(err));
          }
        }}
      >
        <input
          aria-label="Session name"
          maxLength={70}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
        <button className="primary" disabled={!name.trim()}>
          <IconDeviceFloppy />
          Save
        </button>
      </form>
      <p role="status">{notice}</p>
      {keys.map((key) => (
        <button
          key={key}
          className="checkpoint"
          onClick={async () => {
            try {
              const saved = await restoreRun(key);
              lab.load(saved.run, saved);
            } catch (err) {
              setNotice(message(err));
            }
          }}
        >
          <span>
            {key.slice(27)}
            <small>{key.slice(0, 19).replace("T", " ")} UTC</small>
          </span>
          Restore
          <IconArrowRight />
        </button>
      ))}
    </>
  );
}

function ExternalAgents({
  live,
  watch,
}: {
  live: boolean;
  watch: LabState["watch"];
}) {
  const [agents, setAgents] = useState<Client[]>([]);
  const [hosted] = useState(
    () =>
      typeof window !== "undefined" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname),
  );

  const [count, setCount] = useState<number | null>();
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (hosted) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const response = await fetch("/api/mcp-presence", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) {
          setCount(data.count);
          setAgents(data.agents ?? []);

          setWaiting(data.waiting ?? 0);
        }
      } catch {
        if (!controller.signal.aborted) setCount(null);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 2000);
    }

    async function copyToClipboard(button: HTMLButtonElement): Promise<void> {
      const container = button.closest(".command-container");
      const command = container?.querySelector<HTMLElement>(".command");
      const copyIcon = button.querySelector<SVGElement>(".copy-icon");
      const checkIcon = button.querySelector<SVGElement>(".check-icon");

      if (!command || !copyIcon || !checkIcon) return;

      try {
        await navigator.clipboard.writeText(command.textContent?.trim() ?? "");

        copyIcon.classList.add("hidden");
        checkIcon.classList.remove("hidden");
        button.setAttribute("aria-label", "Copied");

        setTimeout(() => {
          copyIcon.classList.remove("hidden");
          checkIcon.classList.add("hidden");
          button.setAttribute("aria-label", "Copy command");
        }, 2000);
      } catch (error) {
        console.error("Failed to copy command:", error);
      }
    }

    document
      .querySelectorAll<HTMLButtonElement>(".copy-button")
      .forEach((button) => {
        button.addEventListener("click", () => copyToClipboard(button));
      });

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [hosted]);
  if (hosted)
    return (
      <>
        <h2>Agent Lab</h2>
        <p>The MCP bridge runs in the local Safewreck workspace.</p>
      </>
    );
  return (
    <div className="agent-presence">
      <div>
        <h2>External agents</h2>
        {live && (
          <p>
            Agents using the live tool share your simulated balance. Follow one
            to see its market and positions.
          </p>
        )}
        <div role="status" data-connected={!!count}>
          <strong>{count ?? "—"}</strong>
          <span>
            {count === undefined
              ? "Checking MCP…"
              : count === null
                ? "MCP status unavailable"
                : "connected via MCP"}
          </span>
        </div>
      </div>
      {count != null &&
        agents.map((agent) => (
          <div key={agent.id} className="agent-item">
            <div className="agent-line">
              <div>
                <h3>{agent.name}</h3>
                <small>
                  #{agent.id.slice(0, 6)} ·{" "}
                  {agent.tool ? "Last tool · " + agent.tool : "Connected"}
                </small>
              </div>
              <button onClick={() => watch(agent)}>
                {live ? "View agent" : "View activity"}
              </button>
            </div>
          </div>
        ))}

      {count != null && waiting > 0 && (
        <p>
          {waiting} {waiting === 1 ? "bridge" : "bridges"} waiting for an MCP
          client.
        </p>
      )}
      {count === 0 && !waiting && (
        <p>
          Start Safewreck from your MCP client. Running the script in a terminal
          alone leaves it waiting for a client.
        </p>
      )}
      <details>
        <summary>Connect an agent</summary>
        {/* <p>
          Open cmd
        </p> */}

        <div className="command-container">
          <code className="command">
            codex mcp add safewreck -- node scripts/agent-mcp.mjs
          </code>

          <button
            type="button"
            className="copy-button"
            aria-label="Copy command"
          >
            <svg
              className="copy-icon"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="1.5"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M16.5 8.25V6a2.25 2.25 0 00-2.25-2.25H6A2.25 2.25 0 003.75 6v8.25A2.25 2.25 0 006 16.5h2.25m8.25-8.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-7.5A2.25 2.25 0 018.25 18v-1.5m8.25-8.25h-6a2.25 2.25 0 00-2.25 2.25v6"
              />
            </svg>

            <svg
              className="check-icon hidden"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="1.5"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M4.5 12.75l6 6 9-13.5"
              />
            </svg>
          </button>
        </div>

        <p>
          For REST access, use POST /api/agents. See AGENTS-API.md for examples.
        </p>
      </details>
    </div>
  );
}

function Report({ lab, account, quotes }: Input) {
  const { run } = lab;
  const [denial, setDenial] = useState("");
  const [checking, setChecking] = useState(false);
  async function download(...args: Parameters<typeof exportFile>) {
    setChecking(true);
    setDenial("");
    try {
      await access("export");
      exportFile(...args);
    } catch (error) {
      setDenial(message(error));
    } finally {
      setChecking(false);
    }
  }
  const stats = report(
    account,
    Object.fromEntries(
      Object.keys(quotes).flatMap((a) =>
        quotes[a] ? [[a, quotes[a].price]] : [],
      ),
    ),
  );
  const history = account.history;
  const config = run
    ? {
        ...run,
        dataset:
          lab.visible === start + run.scenario.duration
            ? run.dataset.id
            : undefined,
        epoch: run.dataset.epoch,
        visible: lab.visible,
        cursor: lab.view.cursor,
      }
    : undefined;
  const stamp = (clock: number) =>
    run?.dataset.tape
      ? tickTime(clock)
      : new Date(run ? run.dataset.epoch + clock * 60000 : clock).toISOString();
  const csv = () =>
    download(
      "history",
      [
        "id,asset,side,kind,opened,closed,entry,exit,margin,leverage,fees,pnl,reason,orderId,entryTradeId,exitTradeId",
        ...history.map((t) =>
          [
            t.id,
            t.asset,
            t.side,
            t.kind,
            stamp(t.opened),
            stamp(t.closed),
            t.entry,
            t.exit,
            t.margin,
            t.leverage,
            t.fees,
            t.pnl,
            t.reason,
            t.orderId,
            t.entryTradeId,
            t.exitTradeId,
          ].join(","),
        ),
      ].join("\n"),
    );
  return (
    <>
      <h2>Portfolio</h2>
      <p>
        Simulated · {sourceLabel(run)} ·{" "}
        {account.currency === "USD" ? "USD" : "USDC"} · {engineVersion}
      </p>
      <div className="stats">
        {Object.entries({
          Equity: money(stats.equity),
          "Net return":
            stats.returnPct.toFixed(run?.dataset.tape ? 4 : 2) + "%",
          "Max drawdown":
            stats.maxDrawdownPct.toFixed(run?.dataset.tape ? 4 : 2) + "%",
          "Realized P&L": money(stats.realized),
          "Open P&L": money(stats.unrealized),
          Fees: money(stats.fees),
          "Win rate": stats.winRate.toFixed(1) + "%",
          "Closed trades": stats.trades,
          Rejected: stats.rejected,
        }).map(([key, v]) => (
          <div key={key}>
            {key}
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      {run && (
        <p>
          Return objective {run.objective}% ·{" "}
          {stats.returnPct >= run.objective
            ? "Reached"
            : lab.view.clock === start + run.scenario.duration
              ? "Missed"
              : "In progress"}{" "}
          ·{" "}
          {run.dataset.tape && lab.view.cursor
            ? ((lab.view.cursor.us - run.dataset.tape.from) / 1e6).toFixed(3) +
              " s"
            : lab.view.clock - start + " min"}{" "}
          elapsed
        </p>
      )}
      {run?.dataset.tape && (
        <>
          {lab.view.cursor?.us === run.dataset.tape.to && (
            <p>
              Replay complete. Remaining positions are marked to the final
              trade. No further fills are available.
            </p>
          )}
          {!!account.fills?.length && (
            <details>
              <summary>Execution fills · {account.fills.length}</summary>
              <div className="lab-table">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Order",
                        "UTC",
                        "Trade ID",
                        "Fill",
                        "Quantity",
                        "Price",
                      ].map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {account.fills
                      .slice(-100)
                      .reverse()
                      .map((f, i) => (
                        <tr key={i}>
                          <td>#{f.orderId}</td>
                          <td>{tickTime(f.us).slice(11, -1)}</td>
                          <td>{f.tradeId}</td>
                          <td>{f.action}</td>
                          <td>{Number(f.quantity.toFixed(10))}</td>
                          <td>{quoteText(f.price)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {account.fills.length > 100 && (
                <p>Latest 100 fills. The JSON report includes every fill.</p>
              )}
            </details>
          )}
        </>
      )}
      <h3>Trade history</h3>
      {history.length ? (
        <div className="lab-table">
          <table>
            <thead>
              <tr>
                {[
                  "Trade",
                  "Closed UTC",
                  "Entry",
                  "Exit",
                  "Fees",
                  "Net P&L",
                  "Reason",
                ].map((key) => (
                  <th key={key}>{key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history
                .slice()
                .reverse()
                .map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.asset} {t.side} #{t.id}
                    </td>
                    <td>
                      {stamp(t.closed)
                        .slice(0, run?.dataset.tape ? 26 : 19)
                        .replace("T", " ")}
                    </td>
                    <td>{quoteText(t.entry)}</td>
                    <td>{quoteText(t.exit)}</td>
                    <td>{money(t.fees)}</td>
                    <td>{money(t.pnl)}</td>
                    <td>{t.reason}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>Closed positions will appear here.</p>
      )}
      {denial && (
        <p role="alert">
          {denial} <Link href="/pricing">View plans</Link>
        </p>
      )}
      <fieldset disabled={checking} className="save-row">
        <button
          className="primary"
          onClick={() =>
            download("report", { engineVersion, config, stats, account })
          }
        >
          <IconDownload />
          Report JSON
        </button>
        <button disabled={!history.length} onClick={csv}>
          Trades CSV
        </button>
        {run && (
          <button
            onClick={() =>
              download("candles", {
                engineVersion,
                config,
                intervalMinutes: 1,
                prices: Object.fromEntries(
                  Object.keys(run.dataset.prices).map((asset) => [
                    asset,
                    run.dataset.prices[asset].slice(0, lab.visible),
                  ]),
                ),
              })
            }
          >
            Candles JSON
          </button>
        )}
        {run?.dataset.tape && lab.view.cursor && (
          <button
            onClick={() =>
              download("ticks", {
                engineVersion,
                config,
                asset: run.asset,
                trades: run.dataset.tape!.rows.slice(0, lab.view.cursor!.index),
              })
            }
          >
            Ticks JSON
          </button>
        )}
      </fieldset>
    </>
  );
}

type Levels = [number, number][];
function Book({ lab, account, quotes }: Input) {
  const asset = lab.view.asset;
  const { run } = lab;
  const { book, error, streaming } = useBook(asset, !run);
  const mid = quotes[asset]?.price;
  const settings = executionAt(account);
  const model = (side: number): Levels =>
    Array.from({ length: 10 }, (_, i) => {
      const price =
        (mid ?? 0) * (1 + (side * (settings.spreadBps / 2 + i)) / 10000);
      return [price, ((settings.depth || 100000) * (i + 1)) / 55 / price];
    });
  const data = run && mid ? { asks: model(1), bids: model(-1) } : book;
  return (
    <>
      <h2>{asset} depth</h2>
      <p>
        {run
          ? "Illustrative levels from the simulated spread and depth. Fills use aggregate capacity."
          : streaming
            ? "Hyperliquid Perps · Live depth"
            : "Hyperliquid Perps · REST depth"}
      </p>
      {error || lab.blocked ? (
        <p>Depth unavailable</p>
      ) : !data ? (
        <div role="status" aria-label="Loading depth">
          <div className="orderbook orderbook-skeleton" aria-hidden="true">
            {(["Bids", "Asks"] as const).map((side) => (
              <div key={side}>
                <h3>
                  {side} · {asset}
                </h3>
                {Array.from({ length: 10 }, (_, i) => (
                  <div key={i}>
                    <span />
                    <span />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <p aria-hidden="true">
            Spread <span className="spread-skeleton" />{" "}
            {account.currency === "USD" ? "USD" : "USDC"}
          </p>
        </div>
      ) : (
        <>
          <div className="orderbook">
            {(["bids", "asks"] as const).map((side) => {
              const max = Math.max(...data[side].map((row) => row[1]));
              return (
                <div key={side} className={side}>
                  <h3>
                    {side === "bids" ? "Bids" : "Asks"} · {asset}
                  </h3>
                  {data[side].slice(0, 10).map(([price, q], i) => (
                    <div
                      key={i}
                      style={{ backgroundSize: (q / max) * 100 + "% 100%" }}
                    >
                      <span>
                        {price.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 8,
                        })}
                      </span>
                      {q.toFixed(4)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <p>
            {!run && book?.bid && book.ask && (
              <>
                Bid {quoteText(book.bid)} · Ask {quoteText(book.ask)} ·{" "}
              </>
            )}{" "}
            Spread{" "}
            {quoteText(
              !run && book?.bid && book.ask
                ? book.ask - book.bid
                : data.asks[0][0] - data.bids[0][0],
            )}{" "}
            {account.currency === "USD" ? "USD" : "USDC"}
          </p>
        </>
      )}
    </>
  );
}
