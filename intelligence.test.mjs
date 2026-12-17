import test from "node:test";
import assert from "node:assert/strict";
import {
  walkForward,
  indicators,
  orderFlow,
  correlation,
} from "./app/intelligence.ts";
import { initial } from "./app/trades.ts";
import { executeLive } from "./app/live.ts";
import { reconcile } from "./app/liquidity.ts";
import {
  identify,
  journal,
  recordEvent,
  settlement,
  disconnect,
  archives,
} from "./app/journal.ts";
const bars = Array.from({ length: 556 }, (_, i) => ({
  time: i * 60000,
  end: (i + 1) * 60000 - 1,
  open: 100 + i,
  high: 101 + i,
  low: 100 + i,
  close: 101 + i,
  volume: 2,
  quoteVolume: 2 * (101 + i),
}));
test("walk-forward windows are disjoint and select only on prior candles", () => {
  const a = walkForward(bars, "BTC", 180, 60, 2);
  assert.equal(a.windows.length, 6);
  assert.ok(
    a.windows.every(
      (w) => w.start > w.trainEnd && Number.isFinite(w.outcome.realized),
    ),
  );
  const changed = bars.map((b, i) =>
    i < 196 ? b : { ...b, close: 90, open: 91 },
  );
  const b = walkForward(changed, "BTC", 180, 60, 2);
  assert.deepEqual(a.windows[0].training, b.windows[0].training);
  assert.equal(a.windows[0].selected, b.windows[0].selected);
  assert.notEqual(a.windows[0].outcome.realized, b.windows[0].outcome.realized);
});
test("indicators, trade direction and time-aligned correlations", () => {
  const data = indicators(bars);
  assert.equal(data.rsi14, 100);
  assert.equal(data.atr14, 1);
  assert.equal(data.vwap20, 646.5);
  assert.equal(correlation(bars, bars.slice(1)).observations, 554);
  assert.equal(correlation(bars, bars).pearson, 1);
  assert.equal(
    orderFlow([
      { buyerMaker: false, quantity: 5, time: 1 },
      { buyerMaker: true, quantity: 3, time: 2 },
    ]).delta,
    2,
  );
});
test("both sides preview the same visible depth and fees without consuming liquidity", () => {
  const depth = {
    asks: [
      [101, 1],
      [103, 1],
    ],
    bids: [
      [99, 1],
      [98, 1],
    ],
    id: 1,
    received: 100,
  };
  const account = { ...initial, books: { BTC: reconcile(undefined, depth) } };
  for (const side of ["long", "short"]) {
    const cmd = {
      action: "simulate_order",
      asset: "BTC",
      side,
      margin: 300,
      expires: 1000,
      agent: { id: "a", name: "tester" },
    };
    const preview = executeLive(account, {}, cmd, 100, 101);
    assert.equal(preview.account, account);
    assert.ok(preview.result.fillPct < 100);
    assert.ok(preview.result.immediateRoundTrip.net < 0);
    const live = executeLive(account, {}, { ...cmd, action: side }, 100, 101);
    assert.equal(live.account.positions[0].entry, preview.result.entry);
    assert.equal(live.account.positions[0].margin, preview.result.filled);
  }
});
test("profile history survives reconnection, isolates simultaneous names and deduplicates exits", () => {
  const a = "aa",
    b = "bb",
    c = "cc";
  identify(a, "Alpha");
  identify(b, "Alpha");
  recordEvent(
    a,
    "long",
    "BTC",
    { strategy: "trend", context: { regime: "Uptrend" } },
    "T:entry:1",
  );
  const exit = { id: 1, pnl: 10, fees: 2, asset: "BTC" };
  settlement(a, "T", exit);
  settlement(a, "T", exit);
  assert.equal(journal(b).events.length, 0);
  disconnect(a);
  assert.ok(archives().some((row) => row.id === a));
  identify(c, "Alpha");
  const stats = journal(c, { strategy: "trend", regime: "Uptrend" });
  assert.equal(stats.exits, 1);
  assert.equal(stats.gross, 12);
  assert.equal(journal(c, { before: stats.events[0].seq }).events.length, 1);
});
