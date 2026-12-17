"use client";

import { useEffect, useRef, useState } from "react";
import {
  IconActivity,
  IconFlask,
  IconRobot,
  IconX,
  IconChartPie,
  IconBook,
  IconArrowUp,
  IconSparkles,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBrush,
  IconChartCandle,
  IconChartLine,
  IconCheck,
  IconChevronDown,
  IconFocus2,
  IconLine,
  IconLineDashed,
  IconMaximize,
  IconMinimize,
  IconPlayerPlayFilled,
  IconPlayerPauseFilled,
  IconPlayerSkipForwardFilled,
  IconRestore,
  IconSettings,
  IconSquare,
  IconTrash,
  IconTrendingUp,
  IconTrendingDown,
  IconWaveSine,
} from "@tabler/icons-react";
import { useLiveDrawings } from "./chart-annotations";
import Chart, { type Drawing } from "./chart";
import {
  epoch,
  priceText,
  quoteText,
  start,
  type Candle,
  type Asset,
} from "./market";

const tools = [
  ["Crosshair", IconFocus2],
  ["Trend line", IconLine],
  ["Horizontal line", IconLineDashed],
  ["Brush", IconBrush],
  ["Rectangle", IconSquare],
] as const;
const intervals = { "1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240 };
import MarketSearch from "./market-search";
import { CoinLogo } from "./coin-logo";
import type { palette } from "./palette";

import {
  defaultRun,
  sourceLabel,
  at,
  type Run,
  type LabState,
  type Snapshot,
  type LabPage,
} from "./session";
import { observe, marketEvents } from "./scenarios";
import type { Client } from "./agent-monitor";
import type { Activity, liveMarkers, Scan } from "./live";
import { useExitValue } from "./use-exit-value";
import TradeDock from "./trade-dock";
import { askContext } from "./ask";
function AskAI({
  account,
  owners,
  bars,
  asset,
  interval,
}: {
  account: import("./trades").Account;
  owners: import("./live").Owners;
  bars?: Candle[];
  asset: Asset;
  interval: number;
}) {
  const [question, setQuestion] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function clear() {
    request.current?.abort();
    setNotice("");
  }
  return (
    <form
      className="dock glass ask-ai"
      onSubmit={async (event) => {
        event.preventDefault();
        clear();
        if (!question.trim()) return;
        const controller = new AbortController();
        request.current = controller;
        setNotice("Reviewing your simulation…");
        try {
          const response = await fetch("/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              askContext(question, asset, interval, bars, account, owners),
            ),
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(50000),
            ]),
          });
          const data = await response.json();
          if (!controller.signal.aborted)
            setNotice(data.answer ?? data.error ?? "Ask AI unavailable.");
        } catch {
          if (!controller.signal.aborted)
            setNotice("Ask AI unavailable. Try again.");
        }
      }}
    >
      <IconSparkles size={21} stroke={1.6} aria-hidden="true" />
      <input
        aria-label="Ask AI"
        placeholder="Ask AI"
        maxLength={1000}
        value={question}
        onChange={(event) => {
          setQuestion(event.target.value);
          clear();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") clear();
        }}
      />
      <button aria-label="Submit question" disabled={!question.trim()}>
        <IconArrowUp />
      </button>
      {notice && <output onClick={() => clear()}>{notice}</output>}
    </form>
  );
}

function AmbientMesh() {
  const mesh = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = mesh.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    function follow(event: PointerEvent) {
      if (reduced.matches || event.pointerType === "touch") return;
      const x = event.clientX / window.innerWidth - 0.5;
      const y = event.clientY / window.innerHeight - 0.5;
      layer.style.setProperty("--drag-x", `${x * 5}vw`);
      layer.style.setProperty("--drag-y", `${y * 5}vh`);
    }
    window.addEventListener("pointermove", follow, { passive: true });
    return () => window.removeEventListener("pointermove", follow);
  }, []);

  return (
    <div className="ambient" aria-hidden="true">
      <div className="mesh" ref={mesh}>
        <div className="node node-1" />
        <div className="node node-2" />
        <div className="node node-3" />
        <div className="node node-4" />
      </div>
    </div>
  );
}

import Link from "next/link";
import {
  cursorAt,
  minuteUs,
  partialBar,
  stepTick,
  tickTime,
  type Cursor,
} from "./ticks";
import {
  AgentControls,
  AgentPositions,
  useAgentMonitor,
} from "./agent-monitor";
import { useHyperliquid } from "./use-hyperliquid";
const botColors = [
  "ff8066",
  "ffb454",
  "e1cf55",
  "a0d867",
  "54d69c",
  "48cfc6",
  "51c6ed",
  "739cff",
  "a18aff",
  "cc83fa",
  "ee7cca",
  "fa7596",
];

function agentColor(id: string) {
  return botColors[parseInt(id.slice(0, 4), 16) % botColors.length];
}

function useFollowMarket(
  live: boolean,
  ownAsset: Asset,
  interval: number,
  event?: Activity,
) {
  const incoming = event?.scan;
  const [{ scan, index, done }, setVisit] = useState<{
    scan?: Scan;
    index: number;
    done?: boolean;
  }>({ scan: incoming, index: 0 });
  // Repeated reads of the same basket shouldn't restart the animation.
  if (
    incoming !== scan &&
    (!scan ||
      scan.id !== incoming?.id ||
      scan.assets.join(",") !== incoming.assets.join(",") ||
      done)
  ) {
    setVisit({ scan: incoming, index: 0 });
  }
  const requested = scan?.assets[index] ?? event?.asset ?? ownAsset;
  const { feed, failed } = useHyperliquid(requested, interval, live, !!event);
  const switching = !!feed && feed.asset !== requested;
  const ready = !!feed && !switching;
  useEffect(() => {
    if (
      !scan ||
      done ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    // Pacing is local to the viewer. A new action interrupts immediately.
    const timer = window.setTimeout(
      () =>
        setVisit(
          index === scan.assets.length - 1
            ? { scan, index, done: true }
            : { scan, index: index + 1 },
        ),
      ready ? 1600 : failed ? 500 : 5000,
    );
    return () => window.clearTimeout(timer);
  }, [scan, index, ready, failed, done]);
  return {
    asset: feed?.asset ?? requested,
    feed,
    failed,
    switching,
    action: scan
      ? "Scan · " + requested + " " + (index + 1) + "/" + scan.assets.length
      : event?.action,
  };
}

export default function Workspace({ live }: { live: boolean }) {
  const [ownAsset, setAsset] = useState<Asset>("BTC");
  const [focus, follow] = useState<Client>();
  const [clients, connect] = useState<Client[]>([]);
  const [events, publish] = useState<Record<string, Activity>>({});
  const [frame, markers] = useState<{
    agent: string;
    asset: string;
    points: ReturnType<typeof liveMarkers>;
  }>();
  const [issue, setIssue] = useState("");
  const tabAgent = useExitValue(focus ?? null);

  const notes = useLiveDrawings(focus?.id);
  const lastNote = notes?.at(-1);
  const activity = tabAgent ? events[tabAgent.id] : undefined;
  const event: Activity | undefined =
    lastNote && lastNote.at > (activity?.at ?? activity?.scan?.at ?? 0)
      ? { asset: lastNote.asset, action: "Drawing · " + lastNote.asset }
      : activity;
  const [showNotes, toggleNotes] = useState(true);

  useEffect(() => {
    if (
      !live ||
      !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    )
      return;
    let stopped = false,
      timer: number;
    async function refresh() {
      try {
        const res = await fetch("/api/mcp-presence", { cache: "no-store" });
        if (res.ok) {
          const { agents } = await res.json();
          if (!stopped) connect(agents);
        }
      } catch {
      } finally {
        if (!stopped) timer = window.setTimeout(refresh, 2000);
      }
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [live]);

  const [interval, setPeriod] = useState(15);
  const { asset, feed, failed, switching, action } = useFollowMarket(
    live,
    ownAsset,
    interval,
    focus && event ? event : undefined,
  );
  const [minute, setClock] = useState(start);
  const [cursor, move] = useState<Cursor>();
  const [speed, setSpeed] = useState(1);
  const [playing, play] = useState(false);
  const [menu, open] = useState("");
  const [tool, select] = useState("Crosshair");
  const [feeSlot, setFeeSlot] = useState<HTMLDivElement | null>(null);
  const [grid, setGrid] = useState(true);
  const [volume, setVolume] = useState(true);
  const [average, setAverage] = useState(false);
  const [line, setLine] = useState(false);
  const [full, setFull] = useState(false);
  const monitor = useAgentMonitor();
  const watching = !!monitor.agent;
  const observed = monitor.run;
  const artist = monitor.agent ?? focus;
  const replayHistory = useState<Drawing[][]>([[]]);
  const replayIndex = useState(0);
  const agentHistory = useState<Drawing[][]>([[]]);
  const agentIndex = useState(0);
  const [history, save] = watching || focus ? agentHistory : replayHistory;
  const [index, seek] = watching || focus ? agentIndex : replayIndex;
  const [session, setSession] = useState(0);
  const [run, setRun] = useState<Run | undefined>(() =>
    live ? undefined : defaultRun(),
  );
  const tape = run?.dataset.tape;
  const clock =
    tape && cursor
      ? start + Math.floor((cursor.us - tape.from) / minuteUs)
      : minute;
  const prices = run?.dataset.prices;
  const current = tape && cursor ? partialBar(tape, cursor) : undefined;
  const print = tape && cursor ? tape.rows[cursor.index - 1] : undefined;
  const end = start + (run?.scenario.duration ?? 2880);
  const observation = run ? observe(run.scenario, clock) : undefined;
  const visible = observation?.clock ?? clock;
  const elapsed = clock - start;
  const eventActive =
    run &&
    elapsed > run.scenario.onset &&
    elapsed <= run.scenario.onset + run.scenario.length;
  const eventLabel = [
    eventActive &&
      run.scenario.event !== "none" &&
      marketEvents[run.scenario.event],
    run?.execution.stress &&
      (cursor?.us ?? clock) >= run.execution.stress.start &&
      (cursor?.us ?? clock) < run.execution.stress.end &&
      "Execution stress",
    observation?.status,
  ]
    .filter(Boolean)
    .join(" · ");
  const [page, setPage] = useState<LabPage | null>(null);
  const [restored, setRestored] = useState<Snapshot["account"]>();
  const [searching, setSearching] = useState(false);
  const [requestedAsset, requestAsset] = useState<Asset>();
  function searchMarkets() {
    open("");
    play(false);
    setSearching(true);
  }
  function chooseMarket(a: string) {
    setSearching(false);
    follow(undefined);
    if (a === ownAsset) return;
    if (run && (!prices?.[a]?.length || tape)) {
      requestAsset(a);
      show("CrashLab");
      return;
    }
    setAsset(a);
    replayHistory[1]([[]]);
    replayIndex[1](0);
  }
  function show(next: LabPage | null) {
    if (next !== "CrashLab") requestAsset(undefined);
    setPage(next);
    open("");
    if (next) play(false);
  }
  function load(next: Run, saved?: Snapshot) {
    restart();
    requestAsset(undefined);
    setRun(next);
    move(
      saved?.cursor ??
        (next.dataset.tape
          ? { index: 0, us: next.dataset.tape.from }
          : undefined),
    );
    setRestored(saved?.account);
    setAsset(saved?.asset ?? next.asset);
    setClock(saved?.clock ?? start);
    setPeriod(saved?.interval ?? (next.scenario.duration < 120 ? 1 : 15));
    setSpeed(saved?.speed ?? 1);
    save([saved?.drawings ?? []]);
    seek(0);
    setPage(null);
    play(false);
  }
  const lab: LabState = {
    watch(agent) {
      show(null);
      play(false);
      agentHistory[1]([[]]);
      agentIndex[1](0);
      if (live) follow(agent);
      else monitor.watch(agent);
    },
    page,
    requestedAsset,
    run,
    show,
    load,
    restored,
    visible,
    blocked: visible !== clock,
    view: { asset, clock, cursor, speed, interval, drawings: history[index] },
  };
  const base = prices?.[asset] ?? [];
  const data = current ? [...base.slice(0, visible), current] : base;
  function restart() {
    setRestored(undefined);
    save([[]]);
    seek(0);
    setClock(start);
    move(tape ? { us: tape.from, index: 0 } : undefined);
    setSession((n) => n + 1);
    open("");
  }
  const quote = live || run?.scenario.source === "historical" ? "USDC" : "USD";
  const status = switching
    ? "Switching"
    : failed
      ? "Reconnecting"
      : feed
        ? feed.streaming
          ? "Live"
          : "REST"
        : "Connecting";
  const chartAsset = observed?.state.asset ?? asset;
  const price = watching
    ? observed?.state.price
    : live
      ? feed?.bars.at(-1)?.close
      : (current?.close ?? data[visible - 1].close);
  const change = watching
    ? 0
    : live
      ? (feed?.change ?? 0)
      : (price! / data[visible - 1440].open - 1) * 100;
  const [theme, setTheme] = useState<ReturnType<typeof palette>>();
  const offset = run ? (run.dataset.epoch - epoch) / 60000 : 0;
  const running = playing && clock < end;
  const toggle = (name: string) => open(menu === name ? "" : name);
  function commit(drawings: Drawing[]) {
    save([...history.slice(0, index + 1), drawings]);
    seek(index + 1);
  }
  useEffect(() => {
    if (!running) return;
    if (tape) {
      const timer = setInterval(
        () =>
          move((c) =>
            c ? cursorAt(tape, Math.min(tape.to, c.us + 100000 * speed)) : c,
          ),
        100,
      );
      return () => clearInterval(timer);
    }
    const id = setInterval(
      () =>
        setClock((c) =>
          Math.min(
            end,
            (Math.floor((c + offset) / interval) + 1) * interval - offset,
          ),
        ),
      1000 / speed,
    );
    return () => clearInterval(id);
  }, [running, speed, interval, end, offset, tape]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".popup")) open("");
    };
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element)?.closest?.("dialog")) return;
      if (
        e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        e.key.toLowerCase() === "z" &&
        !e.defaultPrevented &&
        !e.isComposing
      ) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest("input, textarea, select"))
        )
          return;
        e.preventDefault();
        const step = e.shiftKey ? 1 : -1;
        seek((current) =>
          Math.max(0, Math.min(history.length - 1, current + step)),
        );
      }
      if (e.key === "Escape") {
        open("");
        select("Crosshair");
        setFull(false);
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, [history.length, seek]);
  return (
    <main
      className={full ? "full" : ""}
      data-asset={chartAsset}
      style={
        theme
          ? ({
              "--primary": theme.primary,
              "--secondary": theme.secondary,
              "--sat": theme.saturation + "%",
            } as React.CSSProperties)
          : undefined
      }
    >
      {searching && (
        <MarketSearch
          select={chooseMarket}
          current={asset}
          close={() => setSearching(false)}
          quote={quote}
          loaded={
            prices
              ? Object.keys(prices).filter((a) => prices[a].length)
              : undefined
          }
        />
      )}
      <AmbientMesh />
      <header>
        <h1>
          <IconActivity size={33} stroke={2.5} />
          <Link href="/pricing" title="Plans and billing">
            Safewreck
          </Link>
        </h1>
        {/* <button
          className="search-launch"
          onClick={searchMarkets}
          title="Search crypto"
        >
          <IconSearch />
          <span>Search crypto</span>
        </button> */}
        {watching ? (
          <button onClick={() => monitor.watch()}>
            <IconRobot />
            Back to Training
          </button>
        ) : (
          <>
            {live && (
              <>
                <div className="collaborators">
                  {clients.slice(0, 5).map((c) => (
                    <button
                      key={c.id}
                      title={"View agent · " + c.name + " #" + c.id.slice(0, 6)}
                      aria-pressed={focus?.id === c.id}
                      style={
                        {
                          "--bot-color": "#" + agentColor(c.id),
                          backgroundImage: `url("https://api.dicebear.com/11.x/bottts/svg?seed=${c.id.slice(0, 12)}&baseColor=${agentColor(c.id)}")`,
                        } as React.CSSProperties
                      }
                      onClick={() => {
                        if (focus?.id === c.id) follow(undefined);
                        else lab.watch(c);
                      }}
                    />
                  ))}
                </div>
                <button
                  className="lab-link"
                  title="Agent Lab"
                  onClick={() => show("Agent Lab")}
                >
                  <IconRobot />
                  <span>Agents · {clients.length}</span>
                </button>
              </>
            )}
            {run && (
              <>
                <button
                  className="lab-link"
                  title="CrashLab"
                  onClick={() => show("CrashLab")}
                >
                  <IconFlask />
                  <span>CrashLab</span>
                </button>
                <button
                  className="lab-link"
                  title="Agent Lab"
                  onClick={() => show("Agent Lab")}
                >
                  <IconRobot />
                  <span>Agent Lab</span>
                </button>
              </>
            )}
            <button title="Portfolio" onClick={() => show("Portfolio")}>
              <IconChartPie />
            </button>
            <button title="Market depth" onClick={() => show("Depth")}>
              <IconBook />
            </button>
            <Link className="mode" href={live ? "/training" : "/"}>
              {live ? "Training" : "Live markets"} ↗
            </Link>
          </>
        )}
        <button
          title="Undo drawing"
          aria-keyshortcuts="Control+Z"
          disabled={!index}
          onClick={() => seek(index - 1)}
        >
          <IconArrowBackUp />
        </button>
        <button
          title="Redo drawing"
          aria-keyshortcuts="Control+Shift+Z"
          disabled={index === history.length - 1}
          onClick={() => seek(index + 1)}
        >
          <IconArrowForwardUp />
        </button>
        <i />
        <div className="popup">
          <button
            title="General settings"
            aria-expanded={menu === "settings"}
            onClick={() => toggle("settings")}
          >
            <IconSettings />
          </button>
          <section inert={menu !== "settings"}>
            <strong>General settings{live ? " · " + status : ""}</strong>
            <Link href="/pricing" className="plans-link">
              Plans & billing ↗
            </Link>
            <button onClick={() => setGrid(!grid)}>
              Grid lines {grid && <IconCheck />}
            </button>
            {(watching || focus) && (
              <button
                aria-pressed={showNotes}
                onClick={() => toggleNotes(!showNotes)}
              >
                Agent drawings {showNotes && <IconCheck />}
              </button>
            )}
            {live && <div ref={setFeeSlot} />}
            <small>{sourceLabel(run)} · UTC</small>
          </section>
        </div>
        <button
          title={full ? "Exit focus mode" : "Focus mode"}
          onClick={() => setFull(!full)}
        >
          {full ? <IconMinimize /> : <IconMaximize />}
        </button>
      </header>
      <aside className="glass">
        {tools.map(([name, Icon]) => (
          <button
            key={name}
            title={name}
            aria-pressed={tool === name}
            onClick={() => select(name)}
          >
            <Icon />
          </button>
        ))}
        <i />
        <button
          title="Clear drawings"
          disabled={!history[index].length}
          onClick={() => commit([])}
        >
          <IconTrash />
        </button>
      </aside>
      <article
        data-switching={switching}
        data-leaving={!!tabAgent && !focus}
        className={tabAgent ? "glass chart-area following" : "glass chart-area"}
        style={
          tabAgent
            ? ({
                "--bot-color": "#" + agentColor(tabAgent.id),
              } as React.CSSProperties)
            : undefined
        }
      >
        {live && (tabAgent || issue) && (
          <div className="live-follow" inert={!!tabAgent && !focus}>
            <IconRobot size={16} />
            <span key={tabAgent?.id}>
              {issue ||
                (tabAgent && (
                  <>
                    Following{" "}
                    <strong>
                      {tabAgent.name} #{tabAgent.id.slice(0, 6)}
                    </strong>{" "}
                    ·{" "}
                    {!clients.some((c) => c.id === tabAgent.id)
                      ? "Disconnected"
                      : (event?.error ??
                        (switching
                          ? "Loading " + (event?.scan ? action : event?.asset)
                          : action) ??
                        "Waiting for activity")}
                  </>
                ))}
            </span>
            {tabAgent && (
              <button
                aria-label="Stop following"
                title="Stop following"
                onClick={() => follow(undefined)}
              >
                <IconX size={16} />
              </button>
            )}
          </div>
        )}
        <nav>
          <div className="popup symbol">
            <button
              aria-expanded={searching}
              aria-haspopup="dialog"
              disabled={watching}
              onClick={searchMarkets}
              title="Select market"
            >
              <CoinLogo
                key={chartAsset}
                asset={chartAsset}
                onPalette={setTheme}
              />
              <span>
                {chartAsset}/{observed?.currency ?? quote}
              </span>{" "}
              {!watching && <IconChevronDown size={16} />}
            </button>
          </div>
          {/* {!watching &&
            (full || (live && (failed || (feed && !feed.streaming)))) && (
              <small>{live ? status : sourceLabel(run)}</small>
            )} */}
          {price !== undefined && (
            <>
              <div className="value">{quoteText(price)}</div>
              {!watching && (
                <div
                  className={change >= 0 ? "gain" : "loss"}
                  title="24 hour change"
                >
                  {change >= 0 ? (
                    <IconTrendingUp size={18} />
                  ) : (
                    <IconTrendingDown size={18} />
                  )}
                  {change >= 0 ? "+" : ""}
                  {change.toFixed(2)}%
                </div>
              )}
            </>
          )}
          <div className="options">
            {Object.entries(intervals).map(([label, n]) => (
              <button
                key={n}
                aria-pressed={(watching ? monitor.interval : interval) === n}
                onClick={() => (watching ? monitor.period(n) : setPeriod(n))}
              >
                {label}
              </button>
            ))}
            <i />
            <button
              title={line ? "Show candlesticks" : "Show line chart"}
              onClick={() => setLine(!line)}
            >
              {line ? <IconChartLine /> : <IconChartCandle />}
            </button>
            <div className="popup">
              <button
                title="Indicators"
                aria-expanded={menu === "indicators"}
                onClick={() => toggle("indicators")}
              >
                <IconWaveSine />
                <span>Indicators</span>
              </button>
              <section inert={menu !== "indicators"}>
                <button onClick={() => setAverage(!average)}>
                  Moving average (20) {average && <IconCheck />}
                </button>
                <button onClick={() => setVolume(!volume)}>
                  Volume {volume && <IconCheck />}
                </button>
              </section>
            </div>
          </div>
        </nav>
        {watching && observed && (
          <div className="agent-strip">
            <span
              className="agent-balance"
              title="Starting capital plus realized P&L"
            >
              Balance{" "}
              <strong>
                {priceText(observed.state.balance)} {observed.currency}
              </strong>
            </span>
            <span>
              {observed.source === "historical" ? (
                "Hyperliquid history · 1m"
              ) : (
                <>
                  Synthetic · {marketEvents[observed.event]} · Seed{" "}
                  {observed.seed}
                </>
              )}{" "}
              {observed.state.status}
            </span>
            <div className="watch-key">
              <span>▲ Long</span>
              <span>▼ Short</span>
              <span>◆ Exit</span>
            </div>
          </div>
        )}
        {!watching && tape && cursor && (
          <div className="print-strip">
            <span>{tickTime(cursor.us).slice(0, 10)} · Hyperliquid</span>
            {print ? (
              <>
                <strong
                  style={{ color: print.buyerMaker ? "#ff998e" : "#87e8cb" }}
                >
                  {print.buyerMaker ? "Sell" : "Buy"} {print.quantity} {asset}
                </strong>
                <span>
                  #{print.id} · {tickTime(print.us).slice(11, -1)}
                </span>
              </>
            ) : (
              <span>Awaiting first trade</span>
            )}
          </div>
        )}
        {watching && !observed ? (
          <div className="waiting">
            {monitor.runs === null
              ? "Activity unavailable. Retrying…"
              : !monitor.runs
                ? "Loading agent…"
                : monitor.offline
                  ? "Agent disconnected"
                  : "Waiting for the agent to start a simulation…"}
          </div>
        ) : live && !feed ? (
          <div className="waiting">
            {failed
              ? "Hyperliquid unavailable · Retrying…"
              : "Loading market data…"}
          </div>
        ) : (
          <Chart
            key={[
              observed?.id ?? session,
              chartAsset,
              observed?.interval ?? interval,
            ].join("-")}
            markers={
              focus
                ? frame?.agent === focus.id && frame.asset === chartAsset
                  ? frame.points
                  : undefined
                : observed?.markers
            }
            live={live}
            data={observed?.bars ?? feed?.bars ?? data}
            clock={
              live
                ? (feed?.bars.at(-1)?.time ?? 0) + interval
                : (observed?.state.visible ?? visible + (current ? 1 : 0))
            }
            source={watching ? "Agent replay" : sourceLabel(run)}
            offset={observed?.offset ?? offset}
            interval={observed?.interval ?? interval}
            tool={tool}
            annotations={
              showNotes
                ? (observed?.drawings ?? notes)?.filter(
                    (note) => note.asset === chartAsset,
                  )
                : undefined
            }
            ink={artist ? "#" + agentColor(artist.id) : undefined}
            drawings={history[index]}
            add={(d) => commit([...history[index], d])}
            grid={grid}
            volume={volume}
            average={average}
            line={line}
          />
        )}
      </article>
      {watching && (
        <>
          <AgentPositions run={observed} />
          <AgentControls monitor={monitor} />
        </>
      )}
      <TradeDock
        feeSlot={feeSlot}
        room={
          live
            ? { focus, follow, publish, markers, status: setIssue }
            : undefined
        }
        suspended={watching}
        key={session}
        lab={lab}
        replay={prices ? { prices, clock } : undefined}
        asset={asset}
        price={failed || watching || switching ? undefined : price}
        updated={switching ? undefined : feed?.updated}
      >
        {live ? (
          (account, owners) => (
            <AskAI
              account={account}
              owners={owners}
              asset={asset}
              interval={interval}
              key={asset + interval}
              bars={failed || switching ? undefined : feed?.bars}
            />
          )
        ) : (
          <div className="dock glass replay-controls">
            <strong className="synthetic" title={sourceLabel(run)}>
              {sourceLabel(run)}
            </strong>
            {eventLabel && (
              <output className="feed-alert">
                {eventLabel}
                {lab.blocked ? " · Trading paused" : ""}
              </output>
            )}
            <button
              title="Restart replay and reset simulated account"
              aria-label="Restart replay"
              onClick={() => {
                play(false);
                restart();
              }}
            >
              <IconRestore />
            </button>
            <button
              className="play"
              title={
                clock === end
                  ? "View replay results"
                  : running
                    ? "Pause"
                    : "Play replay"
              }
              onClick={() => {
                if (clock === end) return show("Portfolio");
                play(!running);
              }}
            >
              {clock === end ? (
                <IconChartPie />
              ) : running ? (
                <IconPlayerPauseFilled />
              ) : (
                <IconPlayerPlayFilled />
              )}
            </button>
            <button
              title={tape ? "Next trade" : "Next candle"}
              disabled={clock === end}
              onClick={() => {
                play(false);
                if (tape && cursor) {
                  move(stepTick(tape, cursor));
                  return;
                }
                setClock(
                  Math.min(
                    end,
                    (Math.floor((clock + offset) / interval) + 1) * interval -
                      offset,
                  ),
                );
              }}
            >
              <IconPlayerSkipForwardFilled size={17} />
            </button>
            <div className="popup">
              <button
                title="Replay speed"
                aria-expanded={menu === "speed"}
                onClick={() => toggle("speed")}
              >
                {speed}x <IconChevronDown size={14} />
              </button>
              <section inert={menu !== "speed"}>
                {(tape ? [0.5, 1, 2, 5, 10, 30, 60] : [0.5, 1, 2, 5, 10]).map(
                  (n) => (
                    <button
                      key={n}
                      onClick={() => {
                        setSpeed(n);
                        open("");
                      }}
                    >
                      {n}x {n === speed && <IconCheck />}
                    </button>
                  ),
                )}
              </section>
            </div>
            <i />
            <time>
              {cursor ? (
                <span title={tickTime(cursor.us)}>
                  {tickTime(cursor.us).slice(11, 23)} UTC
                </span>
              ) : (
                <>
                  {at(run!, clock).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    timeZone: "UTC",
                  })}{" "}
                  <span>{at(run!, clock).toISOString().slice(11, 16)} UTC</span>
                </>
              )}
            </time>
          </div>
        )}
      </TradeDock>
    </main>
  );
}
