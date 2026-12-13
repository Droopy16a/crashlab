import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { readTrades } from "./app/archive.ts";
import {
  cursorAt,
  stepTick,
  partialBar,
  verifyTape,
  minuteUs,
} from "./app/ticks.ts";
import {
  tickAccount,
  advanceTicks,
  place,
  mark,
  cancel,
} from "./app/trades.ts";
import { start } from "./app/market.ts";
import { benchmark } from "./app/agents.ts";
import { defaults } from "./app/scenarios.ts";

const from = Date.UTC(2025, 2, 15) * 1000;
const tape = (items) => ({
  asset: "BTC",
  from,
  to: from + minuteUs,
  rows: items.map(([delta, price, buyerMaker = false, quantity = 10], i) => ({
    id: i + 100,
    us: from + delta,
    price,
    buyerMaker,
    quantity,
  })),
});
const order = {
  asset: "BTC",
  side: "Long",
  target: 100,
  kind: "Market",
  margin: 100,
  leverage: 1,
};
const open = (t, params = {}, settings = {}) =>
  place(
    tickAccount(t, 10000, { feeBps: 0, ...settings }),
    { ...order, ...params },
    100,
  );
const end = (t) => cursorAt(t, t.to);

test("timestamps preserve ID ordering, exact stepping and forming OHLCV without leakage", () => {
  const t = tape([
    [1, 100],
    [1, 102, true],
    [50, 70],
  ]);
  const first = stepTick(t, { us: from, index: 0 });
  assert.deepEqual(partialBar(t, first), {
    time: start,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    volume: 10,
  });
  const a = advanceTicks(open(t), t, first);
  const next = stepTick(t, first);
  assert.equal(
    advanceTicks(mark(a, "BTC", 100, 1), t, next).history[0].exit,
    102,
  );
  assert.equal(advanceTicks(a, t, first), a);
  assert.throws(() => advanceTicks(a, t, end({ ...t, rows: [] })));
  assert.throws(() => advanceTicks(a, t, { us: from, index: 2 }));
});
test("exchange latency, taker direction, volume limits, VWAP and FIFO across orders", () => {
  const t = tape([
    [1, 100],
    [10, 100, true],
    [10, 100, false, 0.5],
    [12, 125, false, 1],
  ]);
  let a = open(t, {}, { latency: 10 });
  a = place(a, order, 100);
  assert.equal(a.positions[0].entry, undefined);
  const first = advanceTicks(a, t, cursorAt(t, from + 10));
  assert.equal(first.fills.length, 1);
  assert.equal(first.fills[0].orderId, 1);
  const result = advanceTicks(first, t, end(t));
  assert.deepEqual(result, advanceTicks(a, t, end(t)));
  assert.equal(result.positions.find((p) => p.orderId === 1).entry, 100 / 0.9);
  assert.equal(result.positions.find((p) => !p.entry).margin, 25);
  assert.equal(result.fills.length, 3);
});
test("a stop inside a recovered minute triggers and consumes successive sell prints", () => {
  const t = tape([
    [1, 100],
    [2, 89, true, 0.25],
    [3, 86, true],
    [4, 100],
  ]);
  const a = advanceTicks(open(t, { sl: 90 }), t, end(t));
  assert.equal(a.positions.length, 0);
  assert.deepEqual(
    a.history.map((h) => [h.reason, h.exit, h.margin]),
    [
      ["Stop loss", 89, 25],
      ["Stop loss", 86, 75],
    ],
  );
  assert.equal(a.balance, 9986.75);
  assert.equal(a.fills[1].tradeId, 101);
});
test("liquidation, stop entry and passive limit sides", () => {
  const t = tape([
    [1, 100],
    [2, 89, true],
    [3, 110, true],
    [4, 107, false],
  ]);
  assert.equal(
    advanceTicks(open(t, { leverage: 10 }), t, end(t)).history[0].reason,
    "Liquidated",
  );
  assert.equal(
    advanceTicks(open(t, { kind: "Stop", target: 109 }), t, end(t)).positions[0]
      .entry,
    107,
  );
  const limit = open(t, { kind: "Limit", target: 91 });
  assert.equal(advanceTicks(limit, t, end(t)).positions[0].entry, 91);
  assert.equal(advanceTicks(cancel(limit, 1), t, end(t)).positions.length, 0);
});
test("agent execution and validation use the actual intraminute path", () => {
  const t = tape([
    [1, 100],
    [2, 50, true],
    [3, 100],
  ]);
  const bars = Array.from({ length: start + 1 }, (_, time) => ({
    time,
    open: 100,
    close: 100,
    low: 50,
    high: 100,
    volume: 30,
  }));
  verifyTape(t, bars);
  const results = benchmark(
    { BTC: bars },
    "BTC",
    1,
    1000,
    { feeBps: 0 },
    { ...defaults, source: "historical", duration: 1 },
    t,
  );
  assert.equal(results[0].maxDrawdownPct, 10);
  assert.equal(results[0].fills[0].tradeId, 100);
  bars[start].volume = 31;
  assert.throws(() => verifyTape(t, bars));
});
test("daily archive parser handles ms and µs, rejects skipped IDs and excludes the right boundary", async () => {
  const read = async (lines) => {
    const payload = deflateRawSync(
      lines
        .map(
          ([id, time]) => [id, 1, 1, 1, time, "True", "True"].join(",") + "\n",
        )
        .join(""),
    );
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(payload.length, 18);
    const rows = [];
    await readTrades(
      Buffer.concat([header, payload]),
      from,
      from + minuteUs,
      new AbortController().signal,
      rows,
    );
    return rows;
  };
  const rows = await read([
    [1, from / 1000],
    [2, from + 1],
    [3, from + minuteUs],
  ]);
  assert.deepEqual(
    rows.map((r) => r.us),
    [from, from + 1],
  );
  await assert.rejects(
    read([
      [1, from],
      [3, from + 1],
    ]),
  );
});

test("short exits observe latency, and triggered liquidations cannot recover on a later print", () => {
  const t = tape([
    [10, 100, true],
    [20, 110],
    [25, 98],
    [30, 99],
  ]);
  const result = advanceTicks(
    open(t, { side: "Short", sl: 105 }, { latency: 10 }),
    t,
    end(t),
  );
  assert.equal(result.history[0].reason, "Stop loss");
  assert.equal(result.history[0].exit, 99);
  const gap = tape([
    [1, 100],
    [2, 80],
    [3, 110, true],
  ]);
  const r = advanceTicks(open(gap, { leverage: 10 }), gap, end(gap));
  assert.equal(r.history[0].pnl, -100);
  assert.equal(r.balance, 9900);
});
