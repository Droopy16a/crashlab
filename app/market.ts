export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

// One warm-up day leaves room for a 48h replay within Hyperliquid’s 5,000 candles.
export const start = 1440;
export const end = start + 2880;
export const epoch = Date.UTC(2025, 2, 14, 16);
export type Asset = string;
export const assets: readonly Asset[] = ["BTC", "ETH", "SOL"];

// A scripted intraday path with seeded minute-level variation.
const path = [
  64200, 64480, 64100, 63900, 64360, 64500, 64950, 64780, 65100, 64760, 64600,
  64780, 64350, 64460, 64900, 65050, 65580, 65400, 65740, 66000, 65550, 65680,
  65200, 65370, 65150, 65560, 65820, 65640, 66250, 66500, 66300, 66800, 66620,
  66900, 66470, 66250, 66050, 66420, 66250, 66650, 66780,
];

export function generate(asset: Asset) {
  let seed = 127 + assets.indexOf(asset);
  const random = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const scale = (
    { BTC: 1, ETH: 0.052, SOL: 0.00232 } as Record<string, number>
  )[asset];
  if (!assets.includes(asset)) throw Error("Unsupported synthetic market");
  let price = 64100;
  const data: Candle[] = [];
  for (let time = 0; time < end; time++) {
    const t = (time - start + 1800) / 45;
    const i = Math.floor(t);
    const target =
      t < 0
        ? 64200 + Math.sin(t / 4) * 950
        : i >= path.length - 1
          ? 66780 + 900 * Math.sin((t - 40) / 3)
          : path[i] + (path[i + 1] - path[i]) * (t - i);
    const open = price;
    const activity =
      0.55 + 1.25 * random() ** 4 + 0.55 * Math.sin(time / 68) ** 8;
    price += (target - price) * 0.068 + (random() - 0.5) * 85 * activity;
    data.push({
      time,
      open: open * scale,
      close: price * scale,
      high: (Math.max(open, price) + random() * 18) * scale,
      low: (Math.min(open, price) - random() * 18) * scale,
      volume: activity * random() ** 3 * 120,
    });
  }
  return data;
}

export function aggregate(
  data: Candle[],
  clock: number,
  interval: number,
  count: number,
  offset = 0,
) {
  const bars: Candle[] = [];
  const first = Math.max(
    0,
    (Math.ceil((clock + offset) / interval) - count) * interval - offset,
  );
  for (let i = first; i < clock; i++) {
    const bar = bars.at(-1);
    const tick = data[i];
    if (!bar || (i + offset) % interval === 0) bars.push({ ...tick });
    else {
      bar.close = tick.close;
      bar.high = Math.max(bar.high, tick.high);
      bar.low = Math.min(bar.low, tick.low);
      bar.volume += tick.volume;
    }
  }
  return bars;
}

export const quoteText = (value: number) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits:
      Math.abs(value) < 1 ? 8 : Math.abs(value) < 100 ? 6 : 2,
  });
export const priceText = (value: number) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const dateAt = (time: number) => new Date(epoch + time * 60000);
export const timeText = (time: number) =>
  dateAt(time).toISOString().slice(11, 16);
