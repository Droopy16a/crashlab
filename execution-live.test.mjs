import test from "node:test";
import assert from "node:assert/strict";
import { executeLive } from "./app/live.ts";
import { applyPrint, createAccount, available, mark } from "./app/trades.ts";
import { reconcile } from "./app/liquidity.ts";

const agent = { id: "agent", name: "agent" },
  manual = { id: "manual", name: "You" };
const account = {
  ...createAccount(10000, "USDT", { makerFeeBps: 1, feeBps: 6 }),
  books: {
    BTC: reconcile(undefined, {
      id: 1,
      received: 100,
      asks: [
        [101, 1],
        [102, 2],
      ],
      bids: [
        [99, 1],
        [98, 1],
      ],
    }),
  },
};
const start = { account, owners: {} };
function run(state, opts) {
  return executeLive(
    state.account,
    state.owners,
    { agent, asset: "BTC", action: "long", expires: 300, ...opts },
    100,
    120,
  );
}
const limit = { kind: "Limit", target: 99, margin: 99, postOnly: true };
function print(a, id, quantity, price = 99, buyerMaker = true) {
  return applyPrint(a, "BTC", {
    id,
    time: 130 + id,
    quantity,
    price,
    buyerMaker,
  });
}
test("FOK is atomic, IOC releases residual funds, post-only rejects crosses", () => {
  const crossing = { ...limit, target: 101, margin: 202, postOnly: false };
  for (const variant of [{ timeInForce: "FOK" }, { postOnly: true }]) {
    const failed = run(start, { ...crossing, ...variant });
    assert.ok(failed.result.error);
    assert.equal(failed.account.positions.length, 0);
    assert.deepEqual(failed.account.books, account.books);
  }
  const ioc = run(start, { ...crossing, timeInForce: "IOC" });
  assert.equal(ioc.account.positions.length, 1);
  assert.equal(ioc.account.positions[0].margin, 101);
  assert.equal(available(ioc.account), 9899);
  const empty = run(start, { ...limit, postOnly: false, timeInForce: "IOC" });
  assert.equal(empty.account.positions.length, 0);
  const fok = run(start, { ...crossing, target: 102, timeInForce: "FOK" });
  assert.equal(fok.account.positions[0].margin, 202);
  assert.equal(fok.account.positions[0].entryFeeBps, 6);
});
test("passive FIFO uses displayed priority once, ignores duplicate and opposing prints", () => {
  const first = run(start, limit);
  const second = run(first, limit);
  assert.equal(
    mark(second.account, "BTC", 99).positions.some((p) => p.entry),
    false,
  );
  assert.equal(print(second.account, 1, 1, 99, false), second.account);
  const a = print(second.account, 2, 1.25);
  assert.equal(a.positions.filter((p) => p.entry).length, 1);
  assert.equal(a.positions.find((p) => p.entry).margin, 99 / 4);
  assert.equal(print(a, 2, 1), a);
  const b = print(a, 3, 1);
  const filled = b.positions
    .filter((p) => p.entry)
    .sort((a, b) => a.orderId - b.orderId);
  assert.deepEqual(
    filled.map((p) => [p.orderId, p.margin]),
    [
      [1, 99],
      [2, 99 / 4],
    ],
  );
  assert.equal(available(b), 9802);
  assert.equal(filled[0].entryFeeBps, 1);
  const close = run(
    { ...second, account: b },
    { action: "close", id: filled[0].id },
  );
  assert.equal(close.account.history[0].fees, (99 * 7) / 10000);
  assert.equal(close.account.history[0].orderId, 1);
});
test("atomic replacement preserves ownership, releases funds and edits exits", () => {
  const s = run(start, limit);
  const denied = run(s, { agent: { id: "other" }, action: "cancel", id: 1 });
  assert.ok(denied.result.error);
  const bad = run(s, { action: "modify", id: 1, target: 102 });
  assert.ok(bad.result.error);
  assert.deepEqual(bad.account.positions, s.account.positions);
  const replaced = run(s, {
    agent: manual,
    action: "modify",
    id: 1,
    target: 98,
    tp: 105,
  });
  assert.equal(replaced.result.orderId, 2);
  assert.equal(replaced.owners[2], agent);
  assert.equal(
    available(run(replaced, { action: "cancel", id: 2 }).account),
    10000,
  );
  const filled = print(replaced.account, 1, 2, 97);
  const updated = run(
    { ...replaced, account: filled },
    { agent: manual, action: "modify", id: 2, sl: 96, clearTp: true },
  );
  assert.equal(updated.account.positions[0].tp, undefined);
  assert.equal(updated.account.positions[0].sl, 96);
  assert.equal(updated.owners[2], agent);
});
test("limit preview and taker-then-maker execution agree", () => {
  const sell = { action: "short", margin: 198, target: 99, kind: "Limit" };
  const preview = run(start, {
    ...sell,
    action: "simulate_order",
    side: "short",
  });
  assert.equal(preview.result.filled, 99);
  const placed = run(start, sell);
  assert.equal(placed.account.positions.find((p) => p.entry).entry, 99);
  const done = print(placed.account, 1, 1, 100, false);
  assert.deepEqual(done.positions.map((p) => p.entryFeeBps).sort(), [1, 6]);
  assert.ok(done.positions.every((p) => p.orderId === 1));
  assert.throws(() => createAccount(100, "USDT", { makerFeeBps: NaN }));
});
