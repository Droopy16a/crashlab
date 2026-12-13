import test from "node:test";
import assert from "node:assert/strict";
import {
  createAccount,
  place,
  mark,
  cancel,
  advanceTrades,
  available,
  report,
  profit,
  executionAt,
} from "./app/trades.ts";

const order = {
  asset: "BTC",
  side: "Long",
  kind: "Market",
  target: 100,
  margin: 100,
  leverage: 2,
};
const account = (options = {}) => createAccount(1000, "USD", options);
const prices = (...values) => ({ BTC: values.map((close) => ({ close })) });
const near = (actual, expected) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-8,
    actual + " differs from " + expected,
  );

test("entry and exit cross the spread and include slippage in opposite directions", () => {
  for (const side of ["Long", "Short"]) {
    const direction = side === "Long" ? 1 : -1;
    const a = place(
      account({ spreadBps: 20, slippageBps: 5, feeBps: 10 }),
      { ...order, side },
      100,
    );
    const closed = mark(a, "BTC", 100, 1);
    const r = closed.history[0];
    near(r.entry, 100 + 0.15 * direction);
    near(r.exit, 100 - 0.15 * direction);
    near(r.fees, (200 / r.entry) * 0.2);
    near(r.pnl, (200 / r.entry) * (-0.3 - 0.2));
    near(report(closed).realized, r.pnl);
    assert.equal(closed.positions.length, 0);
    assert.equal(a.positions.length, 1);
  }
});

test("limit prices bound the executable price, not just the midpoint", () => {
  const a = place(
    account({ spreadBps: 100 }),
    { ...order, kind: "Limit", target: 99 },
    100,
  );
  assert.equal(mark(a, "BTC", 99), a);
  near(mark(a, "BTC", 98).positions[0].entry, 98.49);
});

test("shared depth fills FIFO, maintains collateral and resumes identically", () => {
  const a = place(account({ depth: 120 }), order, 100);
  assert.deepEqual(
    a.positions.map((p) => [p.margin, p.entry]),
    [
      [60, 100],
      [40, undefined],
    ],
  );
  const b = place(a, order, 100);
  assert.equal(available(b), 800);
  assert.equal(mark(b, "BTC", 99).used.BTC, 120);
  const data = prices(101, 102, 103);
  const c = advanceTrades(b, data, 0, 1);
  assert.equal(advanceTrades(c, data, 0, 1), c);
  assert.deepEqual(advanceTrades(c, data, 0, 2), advanceTrades(c, data, 1, 2));
  assert.equal(c.positions.find((p) => p.id === 1).entry, 101);
  assert.equal(c.positions.find((p) => p.id === 3).margin, 80);
  const d = advanceTrades(JSON.parse(JSON.stringify(c)), data, 1, 3);
  assert.equal(JSON.stringify(d), JSON.stringify(advanceTrades(b, data, 0, 3)));
  assert.equal(available(d), 800);
  assert.equal(
    d.positions.reduce((sum, p) => sum + (p.entry ? p.margin : 0), 0),
    200,
  );
});

test("manual close and opening latency use only the simulated clock", () => {
  const data = prices(99, 101, 103, 105);
  const a = place(account({ latency: 2 }), order, 100);
  const b = advanceTrades(a, data, 0, 1);
  assert.equal(b.positions[0].entry, undefined);
  const c = advanceTrades(b, data, 1, 2);
  assert.equal(c.positions[0].entry, 101);
  const d = mark(c, "BTC", 101, 1);
  assert.equal(d.positions[0].closeAt, 4);
  const e = advanceTrades(d, data, 2, 4);
  assert.equal(e.history[0].opened, 2);
  assert.equal(e.history[0].closed, 4);
  assert.equal(e.history[0].exit, 105);
});

test("cancellation delay permits earlier fills but not fills at or after cancellation", () => {
  const a = cancel(
    place(
      account({ cancelDelay: 2 }),
      { ...order, kind: "Limit", target: 90 },
      100,
    ),
    1,
  );
  assert.equal(available(a), 900);
  assert.equal(advanceTrades(a, prices(89, 95), 0, 2).positions[0].entry, 89);
  const b = advanceTrades(a, prices(95, 89), 0, 2);
  assert.equal(available(b), 1000);
  assert.equal(b.positions.length, 0);
});

test("outage prevents trading, rejects requests and resumes protective exits on reconnect", () => {
  const a = place(
    account({ outageStart: 1, outageEnd: 3 }),
    { ...order, sl: 95 },
    100,
  );
  const data = prices(93, 92, 91);
  const b = advanceTrades(a, data, 0, 2);
  assert.equal(b.positions.length, 1);
  assert.equal(place(b, order, 92).rejected, 1);
  assert.equal(mark(b, "BTC", 92, 1).history.length, 0);
  assert.equal(advanceTrades(b, data, 2, 3).history[0].exit, 91);
});

test("fee shocks respect the original entry rate and end boundary", () => {
  const a = place(
    account({
      feeBps: 0,
      stress: { start: 1, end: 2, overrides: { feeBps: 100 } },
    }),
    order,
    100,
  );
  const b = advanceTrades(a, prices(100), 0, 1);
  near(profit(b.positions[0], 100), -2);
  near(mark(b, "BTC", 100, 1).history[0].fees, 2);
  const c = advanceTrades(b, prices(100, 100), 1, 2);
  assert.equal(executionAt(c).feeBps, 0);
  near(report(c).maxDrawdownPct, 0.2);
  near(report(c).equity, 1000);
});

test("seeded rejection is reproducible and refused orders reserve nothing", () => {
  function trace(seed) {
    let a = account({ seed, rejectionPct: 50 });
    const result = [];
    for (let i = 0; i < 20; i++) {
      a = place(a, { ...order, margin: 1 }, 100);
      result.push(a.rejected);
      assert.equal(available(a), 1000 - a.positions.length);
    }
    return result;
  }
  assert.deepEqual(trace(55), trace(55));
  assert.notDeepEqual(trace(55), trace(56));
});

test("risk and runtime configuration are checked independently of the UI", () => {
  assert.throws(() => account({ feeBps: "1" }));
  assert.throws(() => account({ depth: -1 }));
  assert.throws(() => account({ stress: { start: 5, end: 4, overrides: {} } }));
  const a = account({ maxRiskPct: 10, maxLeverage: 2 });
  assert.equal(place(a, { ...order, leverage: 3 }, 100), a);
  const b = place(a, order, 100);
  assert.equal(available(b), 0);
  assert.equal(place(b, order, 100), b);
});
