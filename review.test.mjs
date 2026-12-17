import { test } from "node:test";
import assert from "node:assert/strict";
import {
  identify,
  recordEvent,
  settlement,
  review,
  recentContext,
} from "./app/journal.ts";

test("Review compares only pre-submission evidence and reports partial executions", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000000 });
  identify("alice", "Alice");
  recordEvent("alice", "scan_markets", "ETH", {
    flow: { buyShare: 0.22 },
    ema9: 12,
    ema21: 10,
    regime: "Range",
  });
  assert.equal(recentContext("alice", "ETH").regime, "Range");
  recordEvent("alice", "simulate_order", "ETH", {
    requested: 40000,
    side: "long",
    entry: 10,
  });
  t.mock.timers.tick(10000);
  recordEvent("alice", "market_snapshot", "ETH", { flow: { buyShare: 0.99 } });
  recordEvent("alice", "long", "ETH", { submittedAt: 1008000 }, "tab:entry:1");
  settlement("alice", "tab", {
    id: 1,
    asset: "ETH",
    side: "Long",
    entry: 11,
    exit: 10,
    fees: 21,
    pnl: -90,
    entryFill: { requested: 50000, levels: [[11, 4000]] },
  });
  const r = review("alice", [
    { id: 1, asset: "ETH", buyShare: 0.99, regime: "Range", pnl: -90 },
  ]);
  assert.equal(r.medianLatencyMs, 8000);
  assert.equal(r.flow.hits, 1);
  assert.equal(r.ema.hits, 0);
  assert.equal(r.trades[0].filled, 44000);
  assert.deepEqual(r.trades[0].notes, [
    "Flow opposed entry",
    "Preview size differed",
    "Partial entry",
  ]);
  assert.deepEqual(r.checks[0].differences, [
    { field: "buyShare", claimed: 0.99, actual: 0.22 },
  ]);
  assert.equal(review("bob").trades.length, 0);
});

test("An unobserved short exit does not count as a missed signal", () => {
  identify("charlie", "Charlie");
  recordEvent("charlie", "short", "SOL", {}, "b:entry:7");
  settlement("charlie", "b", {
    id: 7,
    asset: "SOL",
    side: "Short",
    entry: 44,
    exit: 43,
    fees: 1,
    pnl: 5,
  });
  const result = review("charlie");
  assert.equal(result.ema.total, 0);
  assert.equal(result.flow.total, 0);
  assert.equal(result.medianLatencyMs, null);
  assert.equal(result.previews, 0);
  assert.throws(() =>
    review("charlie", [{ id: 7, asset: "SOL", fees: "abc" }]),
  );
});
