import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "./app/api/live/route.ts";
import { bridgeHash } from "./app/journal.ts";
test("scan runs without a browser, uses warm cache, and follows separately from execution", async (t) => {
  const bridge = crypto.randomUUID();
  const sockets = [];
  const send = async (body) => {
    const response = await POST(
      new Request("http://localhost/api/live", {
        method: "POST",
        headers: { "content-type": "application/json", "x-mcp-bridge": bridge },
        body: JSON.stringify(body),
      }),
    );
    const result = await response.json();
    assert.equal(response.status, 200, result?.error);
    return result;
  };
  t.mock.method(globalThis, "WebSocket", function () {
    const socket = { close() {} };
    sockets.push(socket);
    return socket;
  });
  const now = Date.now();
  const fetch = t.mock.method(globalThis, "fetch", async (path) => {
    const u = new URL(path);
    const step = u.searchParams.get("interval") === "1s" ? 1000 : 60000;
    const last = path.includes("endTime")
      ? Number(u.searchParams.get("endTime")) + 1 - step
      : Math.floor(now / step) * step -
        (step === 1000 && path.includes("ETH") ? 1000 : 0);
    return Response.json(
      path.endsWith("time")
        ? { serverTime: now }
        : path.includes("depth")
          ? { asks: [[101, 200]], bids: [[99, 200]], lastUpdateId: 1 }
          : path.includes("trades")
            ? [{ time: now, price: "100", qty: "1", isBuyerMaker: true }]
            : Array.from({ length: 1000 }, (_, i) => {
                const time = last - (999 - i) * step;
                return [
                  time,
                  100,
                  100,
                  100,
                  100,
                  5,
                  time + step - 1,
                  500,
                  2,
                  4,
                ];
              }),
    );
  });
  const body = { op: "scan_markets", assets: ["BTC", "ETH"] };
  const { markets, asOf } = await send(body);
  assert.equal(markets.length, 2);
  assert.ok(
    markets.every((m) => m.flow.to === asOf && m.flow.buyShare === 0.8),
  );
  const before = fetch.mock.callCount();

  await send(body);
  assert.equal(fetch.mock.callCount(), before);
  const state = await send({ op: "sync" });
  assert.deepEqual(state.events[bridgeHash(bridge)].scan.assets, body.assets);
  assert.equal(await send({ op: "sync", version: state.version }), null);
  const snapshot = await send({ op: "market_snapshot", asset: "BTC" });
  assert.equal(snapshot.windows[300].count, 600);
  assert.equal(snapshot.lastTrade.price, 100);
  const trade = await send({
    op: "live",
    action: "long",
    asset: "BTC",
    margin: 100,
  });
  assert.equal(trade.positions.length, 1);
  const push = (price, id) =>
    sockets[0].onmessage({
      data: JSON.stringify({
        data: { e: "trade", t: id, T: Date.now(), p: price, q: 2, m: true },
      }),
    });
  const waiting = send({
    op: "wait_for_market_event",
    assets: ["BTC"],
    events: ["profitability"],
    timeoutSeconds: 2,
  });
  await new Promise((r) => setTimeout(r, 40));
  push(104, 1);
  assert.equal((await waiting).triggered[0].event, "profitability");
  await send({
    op: "live_condition",
    action: "close_position",
    event: "price_move",
    threshold: 5,
    id: trade.orderId,
  });
  push(98, 2);
  const closed = await send({ op: "review_trades" });
  assert.equal(closed.trades.length, 1);
  assert.ok(closed.trades[0].pnl < 0);
  assert.equal((await send({ op: "sync" })).account.positions.length, 0);
  assert.equal(
    (await send({ op: "live_condition", action: "list" })).rules.length,
    0,
  );
});
