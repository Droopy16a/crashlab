import { useEffect, useState } from "react";
import { epoch } from "./market";
import type { Annotation } from "./agent-drawings";
import "./chart-annotations.css";

export function useLiveDrawings(agent?: string) {
  const [result, set] = useState<{ agent: string; items: Annotation[] }>();
  useEffect(() => {
    if (!agent) return;
    const url = "/api/agents?drawings=live&agent=" + agent;
    const ctrl = new AbortController();
    let timer: number;
    async function poll(id: string) {
      try {
        const response = await fetch(url, {
          cache: "no-store",
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(5000)]),
        });
        if (response.ok) {
          const items: Annotation[] = await response.json();
          if (!ctrl.signal.aborted)
            set((prev) =>
              prev?.agent === id &&
              prev.items.length === items.length &&
              prev.items.every((item, i) => item.id === items[i].id)
                ? prev
                : { agent: id, items },
            );
        }
      } catch {
        /* Retry transient monitoring failures. */
      }
      if (!ctrl.signal.aborted) timer = window.setTimeout(() => poll(id), 650);
    }
    void poll(agent);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [agent]);
  return result && result.agent === agent ? result.items : undefined;
}

type Props = {
  items: Annotation[];
  color: string;
  live: boolean;
  x: (time: number) => number;
  y: (price: number) => number;
  w: number;
  h: number;
  interval: number;
  offset: number;
};
export function ChartAnnotations({
  items,
  color,
  live,
  x,
  y,
  w,
  h,
  interval,
  offset,
}: Props) {
  const placed: { x: number; y: number; width: number; height: number }[] = [];
  return (
    <g
      className="agent-annotations"
      pointerEvents="none"
      stroke={"color"}
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {items.map(({ mode, points, label, id }) => {
        const coords = points.map((p) => {
          const t = live ? (p.time - epoch) / 60000 : p.time;
          const time =
            points.length === 1
              ? Math.floor((t + offset) / interval) * interval - offset
              : t;
          return { x: x(time), y: y(p.price) };
        });
        const a = coords[0],
          b = coords.at(-1)!;
        const rect = mode === "rectangle",
          horizontal = mode === "horizontal";
        const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        const targetX = horizontal ? 10 : rect ? Math.min(a.x, b.x) : b.x;
        const targetY = rect ? Math.min(a.y, b.y) : b.y;
        const width = Math.min(
          w - 8,
          228,
          Math.max(58, (label?.length ?? 0) * 7 + 20),
        );
        const height = Math.min(
          106,
          12 +
            16 *
              Math.ceil(((label?.length ?? 0) * 7) / Math.max(1, width - 18)),
        );
        let caption;
        if (
          label &&
          targetX >= 0 &&
          targetX <= w &&
          targetY >= 0 &&
          targetY <= h &&
          width > 12
        ) {
          const left = Math.max(
            4,
            Math.min(w - width - 4, targetX - width / 2),
          );
          let top = targetY - height - 9;
          if (top < 0) top = targetY + 9;
          top = Math.max(0, Math.min(h - height, top));
          for (let i = 0; i < placed.length; i++) {
            const overlap = placed.find(
              (r) =>
                left < r.x + r.width &&
                left + width > r.x &&
                top < r.y + r.height + 2 &&
                top + height > r.y - 2,
            );
            if (!overlap) break;
            top = overlap.y + overlap.height + 3;
          }
          if (top + height <= h) {
            placed.push({ x: left, y: top, width, height });
            caption = (
              <foreignObject
                x={left}
                y={top}
                width={width}
                height={height}
                overflow="visible"
              >
                <div
                  className="agent-caption"
                  style={{ borderColor: color + "85" }}
                >
                  {label}
                </div>
              </foreignObject>
            );
          }
        }
        return (
          <g
            key={id}
            role="img"
            aria-label={label ?? mode}
            className="agent-mark"
          >
            <title>{label ?? mode}</title>
            {horizontal ? (
              <line pathLength={1} x2={w} y1={a.y} y2={a.y} />
            ) : rect ? (
              <rect
                pathLength={1}
                x={Math.min(a.x, b.x)}
                y={Math.min(a.y, b.y)}
                width={Math.abs(b.x - a.x)}
                height={Math.abs(b.y - a.y)}
                fill={color + "22"}
              />
            ) : mode === "note" ? (
              <circle cx={a.x} cy={a.y} r={4} fill={color} />
            ) : (
              <polyline
                pathLength={1}
                points={coords.map((p) => p.x + "," + p.y).join(" ")}
              />
            )}
            {mode === "arrow" && (
              <path
                d="M-9 -5 L0 0 L-9 5"
                transform={`translate(${b.x},${b.y}) rotate(${angle})`}
              />
            )}
            {caption}
          </g>
        );
      })}
    </g>
  );
}
