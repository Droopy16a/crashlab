import test from "node:test";
import assert from "node:assert/strict";
import { initial, place, mark, available } from "./app/trades.ts";
import { executeLive } from "./app/live.ts";
import { reconcile } from "./app/liquidity.ts";
const depth = {
  asks: [
    [101, 1],
    [103, 1],
  ],
  bids: [
    [99, 0.5],
    [98, 0.5],
  ],
  id: 1,
  received: 100,
};
const start = { ...initial, books: { BTC: reconcile(undefined, depth) } };
const order = {
  asset: "BTC",
  side: "Long",
  kind: "Market",
  margin: 152.5,
  leverage: 1,
  target: 100,
};
const command = {
  agent: { id: "a", name: "A" },
  action: "long",
  asset: "BTC",
  margin: 200,
  expires: 10000,
};
test("manual and agent buys share asks and pay volume-weighted prices", () => {
  const a = place(start, order, 100);
  assert.equal(a.positions[0].entry, 152.5 / 1.5);
  const b = executeLive(a, {}, command, 100, 101);
  assert.equal(b.account.positions[0].margin, 51.5);
  assert.equal(b.account.positions[0].entry, 103);
  assert.equal(b.result.positions[0].mine, true);
  assert.equal(available(b.account), 9796);
  const same = reconcile(b.account.books.BTC, { ...depth, id: 2 });
  assert.deepEqual(same.asks, [
    [101, 0],
    [103, 0],
  ]);
  const increased = reconcile(same, {
    ...depth,
    id: 3,
    asks: [
      [101, 1],
      [103, 1.25],
    ],
  });
  assert.equal(increased.asks[1][1], 0.25);
  assert.equal(start.books.BTC.asks[0][1], 1);
});
test("partial exits settle only sold units and finish on new depth", () => {
  const a = executeLive(start, {}, command, 100, 101);
  const b = executeLive(
    a.account,
    a.owners,
    { ...command, action: "close", id: 1 },
    100,
    102,
  );
  assert.equal(b.account.history[0].exit, 98.5);
  assert.equal(b.account.positions[0].exitReason, "Closed");
  assert.ok(b.account.positions[0].margin > 0);
  const c = mark(
    {
      ...b.account,
      books: {
        BTC: reconcile(b.account.books.BTC, {
          ...depth,
          id: 2,
          bids: [[100, 2]],
        }),
      },
    },
    "BTC",
    101,
  );
  assert.equal(c.positions.length, 0);
  assert.equal(c.history.length, 2);
  assert.equal(c.history[0].margin + c.history[1].margin, 200);
  assert.equal(c.history[0].orderId, 1);
});
test("short sells hit bids, stale books reject agents, and limits respect price", () => {
  const short = place(start, { ...order, side: "Short" }, 100);
  assert.equal(short.positions[0].entry, 98.5);
  assert.equal(short.positions[0].margin, 98.5);
  assert.ok(executeLive(start, {}, command, 100, 3000).result.error);
  const pending = place(start, { ...order, kind: "Limit", target: 102 }, 105);
  const filled = mark(pending, "BTC", 101);
  assert.equal(filled.positions.find((p) => p.entry).margin, 101);
  assert.equal(filled.positions.find((p) => !p.entry).margin, 51.5);
});
test("an automatic stop waits for bids and remains triggered after price recovery", () => {
  const a = place(start, { ...order, sl: 95 }, 100);
  const stalled = mark(
    { ...a, books: { BTC: { ...a.books.BTC, active: false } } },
    "BTC",
    94,
  );
  assert.equal(stalled.positions[0].exitReason, "Stop loss");
  assert.equal(stalled.history.length, 0);
  const done = mark(
    {
      ...stalled,
      books: {
        BTC: reconcile(stalled.books.BTC, {
          ...depth,
          id: 2,
          bids: [[102, 4]],
        }),
      },
    },
    "BTC",
    103,
  );
  assert.equal(done.history[0].reason, "Stop loss");
  assert.equal(done.history[0].exit, 102);
});
