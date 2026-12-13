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

import {
  initial,
  advanceTrades,
  available,
  cancel,
  updateExits,
  mark,
  profit,
  place,
  validate,
  liquidation,
} from "./app/trades.ts";
const order = {
  asset: "BTC",
  side: "Long",
  kind: "Market",
  target: 100,
  margin: 100,
  leverage: 2,
};
test("long fees and manual exit", () => {
  const a = place(initial, order, 100);
  assert.equal(profit(a.positions[0], 100), -0.2);
  assert.equal(mark(a, "BTC", 110, 1).balance, 10019.79);
  assert.equal(place(a, order, 100).positions.length, 2);
});
test("short limit waits then fills with improvement and takes profit", () => {
  const a = place(
    initial,
    { ...order, side: "Short", kind: "Limit", target: 110, tp: 90 },
    100,
  );
  assert.equal(mark(a, "BTC", 109), a);
  const filled = mark(a, "BTC", 111);
  assert.equal(filled.positions[0].entry, 111);
  assert.match(mark(filled, "BTC", 89).result, /Take profit/);
});
test("stop trigger and isolated loss cap", () => {
  const a = place(
    initial,
    { ...order, kind: "Stop", target: 105, sl: 99 },
    100,
  );
  const b = mark(a, "BTC", 107);
  assert.match(mark(b, "BTC", 98).result, /Stop loss/);
  assert.equal(mark(b, "BTC", 20).balance, 9900);
  assert.ok(liquidation(order, 100) > 50);
});
test("invalid exits, excessive margin and missing quotes are rejected", () => {
  for (const patch of [
    { tp: 90 },
    { sl: 101 },
    { sl: 30 },
    { margin: 10001 },
    { leverage: 21 },
  ])
    assert.ok(validate({ ...order, ...patch }, 100, 10000));
  assert.equal(place(initial, order, NaN), initial);
});

test("independent positions share collateral and settle only on their own market", () => {
  const a = place(
    place(initial, order, 100),
    { ...order, asset: "ETH", target: 10, sl: 9 },
    10,
  );
  const b = place(a, { ...order, side: "Short", tp: 95 }, 100);
  assert.equal(available(b), 9700);
  assert.equal(place(b, { ...order, margin: 9701 }, 100), b);
  const c = mark(b, "BTC", 94);
  assert.deepEqual(
    c.positions.map((p) => p.id),
    [2, 1],
  );
  assert.equal(c.positions[0].entry, 10);
  const d = mark(c, "BTC", 101, 1);
  assert.deepEqual(
    d.positions.map((p) => p.id),
    [2],
  );
  assert.equal(mark(d, "ETH", 8).positions.length, 0);
});
test("cancellation only releases the requested pending margin", () => {
  const a = place(
    place(initial, order, 100),
    { ...order, kind: "Limit", target: 92 },
    100,
  );
  assert.equal(available(a), 9800);
  assert.equal(cancel(a, 1), a);
  assert.equal(available(cancel(a, 2)), 9900);
  assert.equal(cancel(mark(a, "BTC", 91), 2).positions.length, 2);
});
test("edited exits apply only to the selected position", () => {
  const a = place(place(initial, order, 100), order, 100);
  assert.equal(updateExits(a, 1, { sl: 10 }, 100), a);
  const b = updateExits(a, 1, { sl: 102, tp: 115 }, 105);
  assert.equal(mark(b, "BTC", 101).positions[0].id, 2);
  assert.equal(mark(b, "BTC", 101).positions.length, 1);
  assert.equal(
    mark(updateExits(b, 1, {}, 105), "BTC", 101).positions.length,
    2,
  );
});

test("training checks each minute in large steps with no look-ahead", () => {
  const a = place(
    { ...initial, currency: "USD" },
    { ...order, kind: "Limit", target: 95, tp: 105 },
    100,
  );
  const prices = { BTC: [100, 94, 106, 99].map((close) => ({ close })) };
  assert.equal(advanceTrades(a, prices, 1, 1), a);
  const filled = advanceTrades(a, prices, 1, 2);
  assert.equal(filled.positions[0].entry, 94);
  const jumped = advanceTrades(a, prices, 1, 4);
  assert.deepEqual(jumped, advanceTrades(filled, prices, 2, 4));
  assert.match(jumped.result, /Take profit.* USD$/);
  assert.equal(jumped.positions.length, 0);
});
test("training processes inactive instruments at the same clock", () => {
  const a = place(
    place(initial, order, 100),
    { ...order, asset: "ETH", target: 10, sl: 9 },
    10,
  );
  const prices = { BTC: [{ close: 100 }], ETH: [{ close: 8 }] };
  const result = advanceTrades(a, prices, 0, 1);
  assert.deepEqual(
    result.positions.map((p) => p.asset),
    ["BTC"],
  );
  assert.match(result.result, /ETH Long · Stop loss/);
});

test("custom UTC starts preserve partial candles and align time boundaries", () => {
  for (const offset of [-527047, 137]) {
    const clock = start + 23;
    const bars = aggregate(data, clock, 15, 12, offset);
    assert.equal(bars.length, 12);
    assert.ok(bars.every((b) => (b.time + offset) % 15 === 0));
    assert.deepEqual(
      bars,
      aggregate(data.slice(0, clock), clock, 15, 12, offset),
    );
    assert.equal(bars.at(-1).close, data[clock - 1].close);
  }
});
