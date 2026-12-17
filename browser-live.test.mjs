import test from "node:test";
import assert from "node:assert/strict";
import { browserOnly, browserLive } from "./app/browser-live.ts";
const frame = (id, price, qty = 1) => {
  const time = Date.now(),
    p = { id, time, price, qty, buyerMaker: true };
  return {
    offset: 0,
    failed: false,
    streaming: true,
    last: p,
    prints: [p],
    book: {
      depth: { received: time, id, bids: [[99, 10]], asks: [[101, 10]] },
    },
  };
};
test("hosted tab has isolated execution and restores orders without cached depth", () => {
  assert.equal(browserOnly("127.0.0.1"), false);
  assert.equal(browserOnly("safewreck.vercel.app"), true);
  const records = new Map(),
    storage = {
      getItem: (k) => records.get(k),
      setItem: (k, v) => records.set(k, v),
    };
  const make = (store) =>
    browserLive(
      () => {},
      () => {},
      store,
    );
  const a = make(storage),
    b = make();
  a.send({ op: "execution_settings", feeBps: 6, makerFeeBps: 1 });
  a.frame("BTC", frame(1, 100));
  a.send({
    asset: "BTC",
    action: "long",
    kind: "Limit",
    target: 99,
    margin: 99,
    postOnly: true,
  });
  assert.equal(a.account.positions[0].queueAhead, 10);
  assert.equal(b.account.positions.length, 0);
  const restored = make(storage);
  assert.deepEqual(restored.account.books, {});
  restored.frame("BTC", frame(2, 99, 10));
  assert.equal(restored.account.positions[0].queueAhead, 0);
  restored.frame("BTC", frame(3, 99));
  assert.equal(restored.account.positions[0].entryFeeBps, 1);
  restored.send({ action: "close", id: 1 });
  assert.equal(restored.account.positions.length, 0);
  assert.ok(Math.abs(restored.account.history[0].fees - 99 * 0.0007) < 1e-8);
  assert.equal(make(storage).account.balance, restored.account.balance);
});
