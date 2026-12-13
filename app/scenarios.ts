import { assets, generate, start, type Asset, type Candle } from "./market.ts";

export const marketEvents = {
  none: "Baseline",
  flash: "Flash crash",
  rally: "Sudden rally",
  volatility: "Extreme volatility",
  gap: "Market gap",
  correlated: "Correlated crash",
  bear: "Bear market",
  regime: "Volatility regime",
  reversal: "Price reversal",
} as const;
export const faults = {
  none: "No disruption",
  offline: "Feed disconnected",
  stale: "Stale prices",
  delay: "Delayed updates",
  missing: "Missing events",
  duplicate: "Duplicate delivery",
  timeout: "API timeout",
} as const;
export type Scenario = {
  source: "synthetic" | "historical";
  date: string;
  seed: number;
  duration: number;
  event: keyof typeof marketEvents;
  intensity: number;
  volatility: number;
  fault: keyof typeof faults;
  onset: number;
  length: number;
};
export const defaults: Scenario = {
  source: "synthetic",
  date: "2025-03-15T16:00",
  seed: 127,
  duration: 2880,
  event: "none",
  intensity: 35,
  volatility: 1,
  fault: "none",
  onset: 30,
  length: 60,
};
export type Dataset = {
  tape?: import("./ticks.ts").Tape;
  prices: Record<Asset, Candle[]>;
  epoch: number;
  id: string;
};
const minuteMs = 60000;
function utc(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(date)) return NaN;
  const stamp = Date.parse(date.length === 10 ? date + "T00:00Z" : date + "Z");
  return Number.isFinite(stamp) &&
    new Date(stamp).toISOString().startsWith(date)
    ? stamp
    : NaN;
}
export function validScenario(input: unknown): input is Scenario {
  if (!input || typeof input !== "object") return false;
  const c = input as Scenario;
  const within = (v: number, min: number, max: number) =>
    Number.isInteger(v) && v >= min && v <= max;
  return (
    (c.source === "synthetic" || c.source === "historical") &&
    typeof c.date === "string" &&
    Number.isFinite(utc(c.date)) &&
    within(c.seed, 0, 4294967295) &&
    within(c.duration, 1, 2880) &&
    typeof c.event === "string" &&
    Object.hasOwn(marketEvents, c.event) &&
    typeof c.fault === "string" &&
    Object.hasOwn(faults, c.fault) &&
    Number.isFinite(c.intensity) &&
    c.intensity >= 0 &&
    c.intensity <= 100 &&
    Number.isFinite(c.volatility) &&
    c.volatility >= 0 &&
    c.volatility <= 5 &&
    within(c.onset, 0, 2880) &&
    within(c.length, 1, 2880)
  );
}

// Event onset is an offset in minutes. Clock n exposes only completed bars [0,n).
export function observe(c: Scenario, clock: number) {
  if (!Number.isInteger(clock) || clock < start || clock > start + c.duration)
    throw new RangeError("Invalid replay clock");
  const boundary = start + c.onset;
  const elapsed = clock - boundary;
  const fault = elapsed > 0 && elapsed <= c.length ? c.fault : "none";
  const offline = fault === "offline" || fault === "timeout";
  const missing = fault === "missing" && elapsed % 2 === 1;
  const held = offline || fault === "stale";
  const duplicate = fault === "duplicate";
  const visible = held
    ? boundary
    : missing
      ? clock - 1
      : fault === "delay"
        ? Math.max(boundary, clock - 3)
        : clock;
  return {
    clock: visible,
    status: fault === "none" ? "" : faults[fault],
    offline,
    duplicate,
    deliveries:
      held || missing || (fault === "delay" && elapsed <= 3)
        ? 0
        : duplicate
          ? 2
          : 1,
  };
}

function noise(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  };
}

// Apply a multiplicative overlay without consulting later candles or normalizing
// against the full period. Shocks preserve candle extrema and positive prices.
function transform(c: Scenario, asset: Asset, rows: Candle[]) {
  const index = assets.includes(asset) ? assets.indexOf(asset) : assets.length;
  const random = noise(c.seed + index * 7919);
  const shock = noise(c.seed + index * 65537 + 12345);
  const eventStart = start + c.onset;
  const intensity = c.intensity / 100;
  let offset = 0,
    factor = 1,
    impulse = 0;
  const custom =
    c.source === "synthetic" &&
    (c.seed !== defaults.seed || c.volatility !== 1);
  if (!rows.length) return rows;
  const anchor = rows[0].open;
  const scale = (value: number) =>
    custom ? anchor * (value / anchor) ** c.volatility : value;
  if (!custom && (c.event === "none" || !intensity)) return rows;
  for (let i = 0; i < rows.length; i++) {
    const bar = rows[i];
    const prev = factor;
    if (custom && c.seed !== defaults.seed) {
      offset = offset * 0.995 + (random() + random()) * 0.002 * c.volatility;
    }
    const elapsed = i - eventStart;
    const progress = Math.min(1, (elapsed + 1) / c.length);
    if (elapsed >= 0 && intensity > 0) {
      switch (c.event) {
        case "flash":
          impulse =
            elapsed >= c.length
              ? 0
              : -intensity * 0.9 * Math.exp((-4 * elapsed) / c.length);
          break;
        case "rally":
          impulse = intensity * 0.9;
          break;
        case "gap":
          impulse = -intensity * 0.65;
          break;
        case "correlated":
          impulse =
            -intensity * (0.67 + 0.1 * index) * Math.min(1, progress * 4);
          break;
        case "bear":
          impulse = -intensity * 0.9 * progress;
          break;
        case "reversal":
          impulse =
            intensity * (progress < 0.4 ? progress : 1 - progress * 1.5);
          break;
        case "volatility":
        case "regime":
          if (elapsed < c.length)
            impulse =
              impulse * 0.92 +
              intensity * shock() * (c.event === "regime" ? 0.032 : 0.14);
          break;
      }
    }
    factor = Math.exp(offset) * (1 + Math.max(-0.95, impulse));
    const open =
      scale(bar.open) * (c.event === "gap" && elapsed === 0 ? factor : prev);
    const close = scale(bar.close) * factor;
    rows[i] = {
      ...bar,
      open,
      close,
      high: Math.max(open, close, scale(bar.high) * factor),
      low: Math.min(open, close, scale(bar.low) * factor),
    };
  }
  return rows;
}

// Lightweight data fingerprint for replay drift detection, not authentication.
function dataset(
  c: Scenario,
  epoch: number,
  prices: Dataset["prices"],
): Dataset {
  let hash = 2166136261;
  const floats = new Float64Array(5);
  const words = new Uint32Array(floats.buffer);
  for (const asset of Object.keys(prices)) {
    for (const bar of transform(c, asset, prices[asset])) {
      floats[0] = bar.open;
      floats[1] = bar.high;
      floats[2] = bar.low;
      floats[3] = bar.close;
      floats[4] = bar.volume;
      for (const word of words) hash = Math.imul(hash ^ word, 16777619);
    }
  }
  return {
    prices,
    epoch,
    id: [c.source, epoch, (hash >>> 0).toString(16)].join("-"),
  };
}
export function synthetic(c: Scenario): Dataset {
  if (!validScenario(c) || c.source !== "synthetic")
    throw new Error("Invalid synthetic scenario.");
  const series = (a: Asset) => generate(a).slice(0, start + c.duration);
  return dataset(c, utc(c.date) - start * minuteMs, {
    BTC: series("BTC"),
    ETH: series("ETH"),
    SOL: series("SOL"),
  });
}

const cached = new Map<string, Candle[]>();
async function page(
  asset: Asset,
  epoch: number,
  first: number,
  count: number,
  signal: AbortSignal,
) {
  const key = [asset, epoch, first, count].join("/");
  const hit = cached.get(key);
  if (hit) return hit;
  const from = epoch + first * minuteMs;
  const params = new URLSearchParams({
    symbol: asset + "USDT",
    interval: "1m",
    startTime: String(from),
    endTime: String(from + count * minuteMs - 1),
    limit: String(count),
  });
  const response = await fetch(
    "https://data-api.binance.vision/api/v3/klines?" + params,
    { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) },
  );
  if (!response.ok)
    throw new Error("Binance history unavailable (" + response.status + ").");
  const raw: unknown = await response.json();
  const problem =
    "Incomplete " +
    asset +
    "/USDT history. Select another period with ten prior days of data.";
  if (!Array.isArray(raw) || raw.length !== count) throw new Error(problem);
  const result = raw.map((row, i) => {
    const timestamp = from + i * minuteMs;
    if (
      !Array.isArray(row) ||
      row[0] !== timestamp ||
      row[6] !== timestamp + minuteMs - 1 ||
      !row
        .slice(1, 6)
        .every(
          (value) =>
            typeof value === "string" &&
            value.trim() &&
            Number.isFinite(Number(value)),
        )
    )
      throw new Error(problem);
    const [open, high, low, close, volume] = row.slice(1, 6).map(Number);
    if (
      low <= 0 ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      volume < 0
    )
      throw new Error(problem);
    return { time: first + i, open, high, low, close, volume };
  });
  if (cached.size >= 108) cached.delete(cached.keys().next().value!);
  cached.set(key, result);
  return result;
}

export async function historical(
  c: Scenario,
  signal?: AbortSignal,
  selected: readonly Asset[] = assets,
): Promise<Dataset> {
  if (!validScenario(c) || c.source !== "historical")
    throw new Error("Invalid historical scenario.");
  const stamp = utc(c.date);
  if (stamp + c.duration * minuteMs > Date.now())
    throw new Error("Replay must end before the current UTC minute.");
  const epoch = stamp - start * minuteMs;
  const prices: Dataset["prices"] = Object.fromEntries(
    selected.map((a) => [a, []]),
  );
  const stop = new AbortController();
  const combined = signal
    ? AbortSignal.any([signal, stop.signal])
    : stop.signal;
  const total = start + c.duration;
  const jobs = selected.flatMap((asset) =>
    Array.from({ length: Math.ceil(total / 1000) }, (_, index) => ({
      asset,
      first: index * 1000,
    })),
  );
  async function work() {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      combined.throwIfAborted();
      const { asset, first } = job;
      const candles = await page(
        asset,
        epoch,
        first,
        Math.min(1000, total - first),
        combined,
      );
      for (const bar of candles) prices[asset][bar.time] = { ...bar };
    }
  }
  try {
    await Promise.all(Array.from({ length: 4 }, work));
    combined.throwIfAborted();
    return dataset(c, epoch, prices);
  } catch (error) {
    stop.abort();
    throw error;
  }
}
