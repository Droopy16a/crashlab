import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  aggregate,
  dateAt,
  quoteText as priceText,
  timeText,
  type Candle,
} from "./market";

type Point = { time: number; price: number };
export type Drawing = { mode: string; points: Point[] };
type Options = {
  markers?: {
    time: number;
    price: number;
    kind: "Long" | "Short" | "Exit";
    id: number;
  }[];
  live: boolean;
  offset: number;
  source: string;
  data: Candle[];
  clock: number;
  interval: number;
  tool: string;
  grid: boolean;
  volume: boolean;
  line: boolean;
  average: boolean;
  drawings: Drawing[];
  add: (drawing: Drawing) => void;
};

export default function Chart({
  markers,
  live,
  offset,
  source,
  data,
  clock,
  interval,
  tool,
  grid,
  volume,
  line,
  average,
  drawings,
  add,
}: Options) {
  const ref = useRef<SVGSVGElement>(null);
  const [{ width, height }, resize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<Point>();
  const [draft, setDraft] = useState<Drawing>();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const compact = width < 600;
  const h = Math.max(10, height - 36);
  const count = Math.round((compact ? 44 : 120) * zoom);
  const series =
    live || markers
      ? data.slice(-count - 19)
      : aggregate(data, clock, interval, count + 19, offset);
  const bars = series.slice(-count);
  const last = bars.at(-1)!;
  const lw = last.close < 100 ? 91 : compact ? 65 : 87;
  const w = Math.max(10, width - lw - 3);
  const dx = w / (bars.length + (compact ? 2 : 6));
  const x = (time: number) => ((time - bars[0].time) / interval + 0.5) * dx;
  const trades =
    markers?.filter((m) => m.time >= bars[0].time && m.time < clock) ?? [];
  const low = Math.min(
    ...bars.map((b) => b.low),
    ...trades.map((m) => m.price),
  );
  const high = Math.max(
    ...bars.map((b) => b.high),
    ...trades.map((m) => m.price),
  );
  const maxVol = Math.max(1e-8, ...bars.map((b) => b.volume));
  const unit =
    Math.max(1e-10, high * 1e-7, high - low) / (h * (volume ? 0.69 : 0.84));
  const y = (price: number) => h * 0.08 + (high - price) / unit;
  const step = unit * Math.max(55, h / 9);
  const factor = 10 ** Math.floor(Math.log10(step));
  const tick = [1, 2, 2.5, 4, 5, 10].find((n) => n * factor >= step)! * factor;
  const levels = Array.from(
    { length: 12 },
    (_, i) => (Math.floor((high + h * 0.08 * unit) / tick) - i) * tick,
  ).filter((p) => y(p) < h - 4);
  const stride =
    interval === 240
      ? compact
        ? 12
        : 24
      : ([1, 2, 3, 4, 6, 8, 12, 16, 24, 48, 72, 96].find(
          (n) => dx * n > (compact ? 55 : 92),
        ) ?? 120);
  const up = "#74e0bd",
    down = "#ff897d";
  const color = (bar: Candle) => (bar.close >= bar.open ? up : down);
  const cy = y(last.close);
  function point(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      time: bars[0].time + ((e.clientX - rect.left) / dx - 0.5) * interval,
      price: high - (e.clientY - rect.top - h * 0.08) * unit,
    };
  }
  const selected =
    hover && bars[Math.round((hover.time - bars[0].time) / interval)];

  return (
    <svg
      ref={ref}
      className="plot"
      aria-label={
        live
          ? "Binance price and volume chart"
          : source + " price and volume chart"
      }
      onWheel={(e) =>
        setZoom((z) =>
          Math.min(2, Math.max(0.4, z * (e.deltaY > 0 ? 1.12 : 0.89))),
        )
      }
      onPointerDown={(e) => {
        if (e.button !== 0 || tool === "Crosshair") return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = point(e);
        if (tool === "Horizontal line") add({ mode: tool, points: [p] });
        else setDraft({ mode: tool, points: [p] });
      }}
      onPointerMove={(e) => {
        const p = point(e);
        setHover(p);
        if (draft)
          setDraft({
            ...draft,
            points:
              tool === "Brush" ? [...draft.points, p] : [draft.points[0], p],
          });
      }}
      onPointerLeave={() => setHover(undefined)}
      onPointerCancel={() => setDraft(undefined)}
      onPointerUp={(e) => {
        if (draft && draft.points.length > 1) add(draft);
        setDraft(undefined);
        if (e.pointerType === "touch") setHover(undefined);
      }}
    >
      {width > 0 && (
        <>
          {levels.map((p) => (
            <g key={p}>
              {grid && <line x2={w} y1={y(p)} y2={y(p)} className="grid" />}
              {Math.abs(y(p) - cy) > 19 && (
                <text x={w + lw / 2} y={y(p) + 4}>
                  {priceText(p)}
                </text>
              )}
            </g>
          ))}
          {bars.map((b) => {
            const cx = x(b.time),
              vol = (h * 0.15 * b.volume) / maxVol,
              bw = dx * 0.72;
            const label =
              interval >= 60 || timeText(b.time + offset) === "00:00"
                ? dateAt(b.time + offset).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    timeZone: "UTC",
                    ...(interval === 60
                      ? { hour: "2-digit", hourCycle: "h23" }
                      : {}),
                  })
                : timeText(b.time + offset);
            return (
              <g key={b.time} fill={color(b)}>
                {((b.time + offset) / interval) % stride === 0 && cx > 20 && (
                  <>
                    {grid && <line x1={cx} x2={cx} y2={h} className="grid" />}
                    <text x={cx} y={h + 24}>
                      {label}
                    </text>
                  </>
                )}
                {volume && (
                  <rect
                    x={cx - bw / 2}
                    y={h - vol}
                    width={bw}
                    height={vol}
                    opacity=".42"
                    rx="1"
                  />
                )}
                {!line && (
                  <>
                    <line
                      x1={cx}
                      x2={cx}
                      y1={y(b.high)}
                      y2={y(b.low)}
                      stroke={color(b)}
                      strokeWidth="1.2"
                    />
                    <rect
                      x={cx - bw / 2}
                      width={bw}
                      y={y(Math.max(b.open, b.close))}
                      height={Math.max(1.4, Math.abs(b.open - b.close) / unit)}
                      rx=".8"
                    />
                  </>
                )}
              </g>
            );
          })}
          {line && (
            <polyline
              points={bars.map((b) => x(b.time) + "," + y(b.close)).join(" ")}
              fill="none"
              stroke={up}
              strokeWidth="2"
            />
          )}
          {average && (
            <polyline
              points={series
                .map((b, i) =>
                  i < 19 || b.time < bars[0].time
                    ? ""
                    : x(b.time) +
                      "," +
                      y(
                        series
                          .slice(i - 19, i + 1)
                          .reduce((s, c) => s + c.close, 0) / 20,
                      ),
                )
                .join(" ")}
              stroke="#ffce88"
              fill="none"
              strokeWidth="1.6"
            />
          )}
          <line
            x2={w}
            y1={cy}
            y2={cy}
            stroke={color(last)}
            strokeDasharray="4 4"
            opacity=".8"
          />
          <rect
            x={w}
            y={cy - 13}
            width={lw}
            height="26"
            rx="6"
            fill={color(last)}
          />
          <text className="price" x={w + lw / 2} y={cy + 4}>
            {priceText(last.close)}
          </text>
          <svg width={w} height={h}>
            {trades.map((m) => {
              const time =
                Math.floor((m.time + offset) / interval) * interval - offset;
              const label =
                m.kind +
                " #" +
                m.id +
                " · " +
                priceText(m.price) +
                " · " +
                timeText(m.time + 1 + offset) +
                " UTC";
              return (
                <g
                  key={m.id + m.kind}
                  role="img"
                  aria-label={label}
                  transform={`translate(${x(time)},${y(m.price)})`}
                  stroke="#19171c"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                >
                  <title>{label}</title>
                  {m.kind === "Exit" ? (
                    <path d="M0 -6L6 0L0 6L-6 0Z" fill="#ffda90" />
                  ) : (
                    <path
                      d="M0 0L-7 11H7Z"
                      transform={m.kind === "Short" ? "rotate(180)" : undefined}
                      fill={m.kind === "Long" ? up : down}
                    />
                  )}
                </g>
              );
            })}
            {[...drawings, ...(draft ? [draft] : [])].map(
              ({ points, mode }, i) => {
                const a = points[0],
                  b = points.at(-1)!;
                return (
                  <g key={i} stroke="#ffe2aa" strokeWidth="2" fill="none">
                    {mode === "Horizontal line" ? (
                      <line y1={y(a.price)} y2={y(a.price)} x2={w} />
                    ) : mode === "Rectangle" ? (
                      <rect
                        x={x(Math.min(a.time, b.time))}
                        y={y(Math.max(a.price, b.price))}
                        width={Math.abs(x(a.time) - x(b.time))}
                        height={Math.abs(y(a.price) - y(b.price))}
                        fill="#ffe2aa22"
                      />
                    ) : (
                      <polyline
                        points={points
                          .map((p) => x(p.time) + "," + y(p.price))
                          .join(" ")}
                      />
                    )}
                  </g>
                );
              },
            )}
            {hover && selected && tool === "Crosshair" && (
              <g stroke="#ffffff85" strokeDasharray="4 4">
                <line x1={x(selected.time)} x2={x(selected.time)} y2={h} />
                <line x2={w} y1={y(hover.price)} y2={y(hover.price)} />
              </g>
            )}
          </svg>
          {selected && tool === "Crosshair" && (
            <text className="quote" x={3} y={14}>
              {timeText(selected.time + offset)}{" "}
              {compact
                ? ""
                : "O " +
                  priceText(selected.open) +
                  "   H " +
                  priceText(selected.high) +
                  "   L " +
                  priceText(selected.low)}{" "}
              C {priceText(selected.close)}
            </text>
          )}
        </>
      )}
    </svg>
  );
}
