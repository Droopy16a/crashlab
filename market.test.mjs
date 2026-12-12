import test from "node:test";
import assert from "node:assert/strict";
import { aggregate, generate, start } from "./app/market.ts";

const data = generate("BTC");

test("same instrument reproduces the same path", () => {
  assert.deepEqual(generate("BTC"), data);
});

test("partial candles do not read past the simulation clock", () => {
  const clock = start + 7;
  for (const interval of [1, 5, 15, 60, 240]) {
    const bars = aggregate(data, clock, interval, 120);
    assert.deepEqual(
      bars,
      aggregate(data.slice(0, clock), clock, interval, 120),
    );
    assert.equal(bars.at(-1).close, data[clock - 1].close);
  }
});

test("15 minute bars preserve OHLC and volume", () => {
  const ticks = data.slice(start - 15, start);
  assert.deepEqual(aggregate(data, start, 15, 1)[0], {
    time: start - 15,
    open: ticks[0].open,
    close: ticks.at(-1).close,
    high: Math.max(...ticks.map((t) => t.high)),
    low: Math.min(...ticks.map((t) => t.low)),
    volume: ticks.reduce((sum, t) => sum + t.volume, 0),
  });
});
