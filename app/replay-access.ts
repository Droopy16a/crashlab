import { defaults, type Scenario } from "./scenarios.ts";
import type { Execution } from "./trades.ts";

export function featureFor(
  s: Scenario,
  x: Partial<Execution>,
  capital: number,
  stress: number,
) {
  if (s.source === "historical") return "replay";
  return !stress &&
    s.fault === "none" &&
    capital === 10000 &&
    s.date === defaults.date &&
    s.seed === defaults.seed &&
    s.duration === defaults.duration &&
    s.volatility === defaults.volatility &&
    s.intensity === defaults.intensity &&
    s.onset === defaults.onset &&
    s.length === defaults.length &&
    x.feeBps === 5 &&
    x.spreadBps === 2 &&
    x.slippageBps === 1 &&
    x.depth === 100000 &&
    x.latency === 0 &&
    x.cancelDelay === 0 &&
    x.rejectionPct === 0 &&
    x.maxLeverage === 20 &&
    x.maxRiskPct === 100
    ? "preset"
    : "custom";
}
export type Access = { plan: string; remaining: number; error?: string };
export async function access(
  feature?: ReturnType<typeof featureFor> | "export",
  signal?: AbortSignal,
): Promise<Access> {
  const response = await fetch("/api/access", {
    signal,
    cache: "no-store",
    ...(feature
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ feature }),
        }
      : {}),
  });
  const data = await response.json();
  if (!response.ok || data.error)
    throw Error(data.error || "Unable to verify plan.");
  return data;
}
