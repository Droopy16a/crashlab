"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconActivity,
  IconArrowUp,
  IconSparkles,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBrush,
  IconChartCandle,
  IconChartLine,
  IconCheck,
  IconChevronDown,
  IconCurrencyBitcoin,
  IconCurrencyEthereum,
  IconCurrencySolana,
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
import Chart, { type Drawing } from "./chart";
import {
  assets,
  dateAt,
  end,
  generate,
  priceText,
  start,
  timeText,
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
const coins = {
  BTC: IconCurrencyBitcoin,
  ETH: IconCurrencyEthereum,
  SOL: IconCurrencySolana,
};

import TradeDock from "./trade-dock";
function AskAI() {
  const [question, setQuestion] = useState("");
  const [notice, setNotice] = useState(false);
  return (
    <form
      className="dock glass ask-ai"
      onSubmit={(event) => {
        event.preventDefault();
        if (question.trim()) setNotice(true);
      }}
    >
      <IconSparkles size={21} stroke={1.6} aria-hidden="true" />
      <input
        aria-label="Ask AI"
        placeholder="Ask AI"
        value={question}
        onChange={(event) => {
          setQuestion(event.target.value);
          setNotice(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setNotice(false);
        }}
      />
      <button aria-label="Submit question" disabled={!question.trim()}>
        <IconArrowUp />
      </button>
      {notice && (
        <output>AI is not connected. Your question stays here.</output>
      )}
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
import { useBinance } from "./use-binance";
export default function Workspace({ live }: { live: boolean }) {
  const [asset, setAsset] = useState<Asset>("BTC");
  const [interval, setPeriod] = useState(15);
  const [clock, setClock] = useState(start);
  const [speed, setSpeed] = useState(1);
  const [playing, play] = useState(false);
  const [menu, open] = useState("");
  const [tool, select] = useState("Crosshair");
  const [grid, setGrid] = useState(true);
  const [volume, setVolume] = useState(true);
  const [average, setAverage] = useState(false);
  const [line, setLine] = useState(false);
  const [full, setFull] = useState(false);
  const [history, save] = useState<Drawing[][]>([[]]);
  const [index, seek] = useState(0);
  const [session, setSession] = useState(0);
  const prices = useMemo(
    () =>
      live
        ? undefined
        : {
            BTC: generate("BTC"),
            ETH: generate("ETH"),
            SOL: generate("SOL"),
          },
    [live],
  );
  const data = prices?.[asset] ?? [];
  function restart() {
    setClock(start);
    setSession((n) => n + 1);
    open("");
  }
  const { feed, failed } = useBinance(asset, interval, live);
  const quote = live ? "USDT" : "USD";
  const status = failed ? "Offline" : feed ? "Live" : "Connecting";
  const price = live ? feed?.bars.at(-1)?.close : data[clock - 1].close;
  const change = live
    ? (feed?.change ?? 0)
    : (data[clock - 1].close / data[clock - 1440].open - 1) * 100;
  const Coin = coins[asset];
  const running = playing && clock < end;
  const toggle = (name: string) => open(menu === name ? "" : name);
  function commit(drawings: Drawing[]) {
    save([...history.slice(0, index + 1), drawings]);
    seek(index + 1);
  }
  useEffect(() => {
    if (!running) return;
    const id = setInterval(
      () =>
        setClock((c) =>
          Math.min(end, (Math.floor(c / interval) + 1) * interval),
        ),
      1000 / speed,
    );
    return () => clearInterval(id);
  }, [running, speed, interval]);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".popup")) open("");
    };
    const key = (e: KeyboardEvent) => {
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
  }, [history.length]);
  return (
    <main className={full ? "full" : ""} data-asset={asset}>
      <AmbientMesh />
      <header>
        <h1>
          <IconActivity size={33} stroke={2.5} />
          MarketCrashLab
        </h1>
        <Link className="mode" href={live ? "/training" : "/"}>
          {live ? "Training" : "Live markets"} ↗
        </Link>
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
            title="Settings"
            aria-expanded={menu === "settings"}
            onClick={() => toggle("settings")}
          >
            <IconSettings />
          </button>
          <section inert={menu !== "settings"}>
            <strong>Chart settings</strong>
            <button onClick={() => setGrid(!grid)}>
              Grid lines {grid && <IconCheck />}
            </button>
            <button onClick={() => setVolume(!volume)}>
              Volume {volume && <IconCheck />}
            </button>
            <small>
              {live ? "Binance Spot" : "Seeded synthetic prices"} · UTC
            </small>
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
      <article className="glass chart-area">
        <nav>
          <div className="popup symbol">
            <button
              aria-expanded={menu === "asset"}
              onClick={() => toggle("asset")}
              title="Select market"
            >
              <b className={asset}>
                <Coin size={23} stroke={2.4} />
              </b>
              {asset}/{quote} <IconChevronDown size={16} />
            </button>
            <section inert={menu !== "asset"}>
              {assets.map((a) => (
                <button
                  key={a}
                  onClick={() => {
                    if (a !== asset) {
                      setAsset(a);
                      save([[]]);
                      seek(0);
                    }
                    open("");
                  }}
                >
                  {a}/{quote} {a === asset && <IconCheck />}
                </button>
              ))}
            </section>
          </div>
          {(full || (live && failed)) && (
            <small>{live ? status : "Synthetic"}</small>
          )}
          {price !== undefined && (
            <>
              <div className="value">{priceText(price)}</div>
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
            </>
          )}
          <div className="options">
            {Object.entries(intervals).map(([label, n]) => (
              <button
                key={n}
                aria-pressed={interval === n}
                onClick={() => setPeriod(n)}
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
        {live && !feed ? (
          <div className="waiting">
            {failed
              ? "Binance unavailable · Retrying…"
              : "Loading market data…"}
          </div>
        ) : (
          <Chart
            live={live}
            data={feed?.bars ?? data}
            clock={clock}
            interval={interval}
            tool={tool}
            drawings={history[index]}
            add={(d) => commit([...history[index], d])}
            grid={grid}
            volume={volume}
            average={average}
            line={line}
          />
        )}
      </article>
      <TradeDock
        key={session}
        replay={prices ? { prices, clock } : undefined}
        asset={asset}
        price={failed ? undefined : price}
        updated={feed?.updated}
      >
        {live ? (
          <AskAI />
        ) : (
          <div className="dock glass replay-controls">
            <strong className="synthetic">Synthetic</strong>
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
              title={running ? "Pause" : "Play replay"}
              onClick={() => {
                if (clock === end) restart();
                play(!running);
              }}
            >
              {running ? <IconPlayerPauseFilled /> : <IconPlayerPlayFilled />}
            </button>
            <button
              title="Next candle"
              disabled={clock === end}
              onClick={() => {
                play(false);
                setClock(
                  Math.min(end, (Math.floor(clock / interval) + 1) * interval),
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
                {[0.5, 1, 2, 5, 10].map((n) => (
                  <button
                    key={n}
                    onClick={() => {
                      setSpeed(n);
                      open("");
                    }}
                  >
                    {n}x {n === speed && <IconCheck />}
                  </button>
                ))}
              </section>
            </div>
            <i />
            <time>
              {dateAt(clock).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
                timeZone: "UTC",
              })}{" "}
              <span>{timeText(clock)} UTC</span>
            </time>
          </div>
        )}{" "}
      </TradeDock>
    </main>
  );
}

