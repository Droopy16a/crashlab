import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregate,
  structure,
  evaluate,
  streak,
  stats,
} from "./app/intelligence-model.ts";
import { recordEvent, review, entryFilled, settlement } from "./app/journal.ts";
const bars = Array.from({ length: 1000 }, (_, i) => ({
  time: i * 60000,
  end: (i + 1) * 60000 - 1,
  open: 100,
  close: 100,
  low: 99,
  high: 101,
  volume: 2,
  buy: 2,
  quoteVolume: 200,
}));
test("aggregates only complete bars and checks failed breaks against prior candles", () => {
  assert.equal(aggregate(bars.slice(1, 12), 5).length, 1);
  assert.equal(aggregate(bars.slice(0, 5), 5)[0].volume, 10);
  assert.equal(aggregate([bars[0], ...bars.slice(2, 5)], 5).length, 0);
  assert.equal(
    structure([...bars, { ...bars[0], high: 103 }]).state,
    "Failed breakout",
  );
  assert.equal(streak([...bars, { ...bars[0], buy: 0 }]).seconds, 300);
});
test("flat returns pay round-trip, historical walk-forward holds cash, current feature window is excluded", () => {
  const x = evaluate(bars, 300, 10, 12);
  assert.equal(x.forward.cash, x.forward.n);
  assert.equal(x.long.meanBps, -10);
  assert.equal(x.short.meanBps, -12);
  assert.equal(evaluate(bars, 300, null, 10).long.n, 0);
  assert.ok(stats([1, -1]).winInterval95[0] < 0.5);
  const altered = bars.map((r, i) =>
    i >= 995 ? { ...r, open: 120, close: 120 } : r,
  );
  assert.deepEqual(evaluate(altered, 300, 10, 12), x);
});
test("missed signals compare observed horizons and entry fill timestamps persist once", () => {
  const agent = "new-review";
  recordEvent(agent, "scan_opportunities", "SOL", {
    candidate: { side: "Short", costBps: 10 },
    price: 100,
    horizonSeconds: 60,
    flow: { to: 0 },
  });
  recordEvent(agent, "scan_markets", "SOL", { price: 99, flow: { to: 60000 } });
  recordEvent(
    agent,
    "long",
    "SOL",
    { submittedAt: 100, executedAt: 106 },
    "tab:entry:1",
  );
  entryFilled(agent, "tab", 1, 900);
  entryFilled(agent, "tab", 1, 1000);
  settlement(agent, "tab", {
    id: 1,
    side: "Long",
    asset: "SOL",
    fees: 1,
    pnl: 15,
    entry: 100,
    exit: 110,
  });
  const data = review(agent);
  assert.equal(data.trades[0].submissionToExecutionMs, 6);
  assert.equal(data.trades[0].executionToFillMs, 794);
  assert.equal(Math.round(data.missed[0].netBps), 90);
});
