import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { initial, place } from "./app/trades.ts";
import { epoch } from "./app/market.ts";
import {
  applyPrints,
  appendPrint,
  listen,
  levels,
} from "./app/binance-stream.ts";

test("intra-frame reversal triggers the stop before the recovery", () => {
  const a = place(
    initial,
    {
      side: "Long",
      asset: "BTC",
      kind: "Market",
      target: 100,
      margin: 100,
      leverage: 1,
      sl: 95,
      tp: 110,
    },
    100,
  );
  const next = applyPrints(a, "BTC", [
    { time: 1000, price: 94 },
    { time: 1001, price: 111 },
  ]);
  assert.equal(next.positions.length, 0);
  assert.equal(next.history[0].closed, 1000);
  assert.ok(next.history[0].pnl < 0);
});
test("trade candles preserve extremes and roll at the UTC boundary", () => {
  const a = [{ time: 0, open: 11, close: 10, low: 10, high: 11, volume: 2 }];
  const b = appendPrint(a, 5, { time: epoch + 299999, price: 15, qty: 3 });
  assert.deepEqual(b[0], { ...a[0], high: 15, close: 15, volume: 5 });
  assert.equal(
    appendPrint(b, 5, { time: epoch + 300000, price: 17, qty: 1 })[1].time,
    5,
  );
  assert.throws(() => levels({ asks: [["10", "2"]], bids: [["12", "4"]] }));
});
test("shared stream repairs gaps before releasing buffered prints, ignores duplicates and reconnects", async (t) => {
  const sockets = [];
  const now = Date.now();
  const original = {};
  for (const [k, v] of Object.entries({
    window: globalThis,
    requestAnimationFrame: (fn) => setTimeout(fn, 1),
    cancelAnimationFrame: clearTimeout,
    WebSocket: class {
      constructor() {
        sockets.push(this);
      }
      close() {
        this.onclose?.();
      }
    },
    fetch: async (url) =>
      Response.json(
        url.includes("ticker/")
          ? {
              symbol: "BTCUSDT",
              lastId: 10,
              closeTime: now,
              lastPrice: 100,
              openPrice: 99,
            }
          : [
              { id: 11, time: now, price: "95", qty: "2" },
              { id: 12, time: now, price: "101", qty: "1" },
            ],
      ),
  })) {
    original[k] = globalThis[k];
    globalThis[k] = v;
  }
  const ids = [],
    states = [];
  const a = listen("BTC", (frame) => {
    ids.push(...frame.prints.map((p) => p.id));
    states.push(frame.failed);
  });
  const b = listen("BTC", () => {});
  t.after(async () => {
    a();
    b();
    await Promise.resolve();
    Object.assign(globalThis, original);
  });
  assert.equal(sockets.length, 1);
  function send(id) {
    sockets[0].onmessage({
      data: JSON.stringify({
        stream: "btcusdt@trade",
        data: { s: "BTCUSDT", e: "trade", t: id, T: now, p: "101", q: "1" },
      }),
    });
  }
  send(12);
  send(12);
  await delay(30);
  assert.equal(states.at(-1), true);
  assert.deepEqual(ids, []);
  await delay(1100);
  assert.deepEqual(ids, [11, 12]);
  send(12);
  send(13);
  send(13);
  await delay(30);
  assert.deepEqual(ids, [11, 12, 13]);
  assert.equal(states.at(-1), false);
  sockets[0].close();
  await delay(1050);
  assert.equal(sockets.length, 2);
});
