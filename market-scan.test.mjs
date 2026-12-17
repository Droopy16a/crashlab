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
  const fetch = t.mock.method(globalThis, "fetch", async (path, options) => {
    assert.equal(path, "https://api.hyperliquid.xyz/info");
    const { type, coin, req } = JSON.parse(options.body);
    if (type === "l2Book")
      return Response.json({
        coin,
        time: now,
        levels: [[{ px: "99", sz: "200" }], [{ px: "101", sz: "200" }]],
      });
    if (type === "recentTrades")
      return Response.json(
        Array.from({ length: coin === "BTC" ? 602 : 4 }, (_, i) => ({
          coin,
          px: "100",
          sz: i % 2 ? "4" : "1",
          side: i % 2 ? "B" : "A",
          time: Math.floor(now / 1000) * 1000 - 1000 * (1 + Math.floor(i / 2)),
          tid: 900 - i,
        })),
      );
    assert.equal(type, "candleSnapshot");
    return Response.json(
      Array.from({ length: 120 }, (_, i) => {
        const t = req.endTime + 1 - 60000 * (120 - i);
        return {
          t,
          T: t + 59999,
          o: "100",
          c: "100",
          h: "100",
          l: "100",
          v: "5",
          n: 2,
        };
      }),
    );
  });
  const body = { op: "scan_markets", assets: ["BTC", "ETH"] };
  const { markets, asOf } = await send(body);
  assert.equal(markets.length, 2);
  assert.ok(
    markets[0].flow.to === asOf &&
      markets[0].flow.buyShare === 0.8 &&
      markets[1].flow.buyShare === null,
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
        channel: "trades",
        data: [
          {
            coin: "BTC",
            time: Date.now(),
            tid: id,
            px: String(price),
            sz: "2",
            side: "A",
          },
        ],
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
