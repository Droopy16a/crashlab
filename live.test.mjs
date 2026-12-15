import test from "node:test";
import assert from "node:assert/strict";
import { initial, place } from "./app/trades.ts";
import { executeLive, liveMarkers } from "./app/live.ts";
import { POST } from "./app/api/live/route.ts";

const alpha = { id: "a", name: "Agent" },
  beta = { id: "b", name: "Agent" };
const order = {
  agent: alpha,
  asset: "ETH",
  action: "long",
  margin: 100,
  expires: 500,
};
test("manual and MCP positions share capital, ownership and chart history", () => {
  const manual = place(
    initial,
    {
      side: "Long",
      asset: "BTC",
      kind: "Market",
      margin: 200,
      leverage: 1,
      target: 100,
    },
    100,
  );
  const a = executeLive(manual, {}, order, 100, 1);
  const b = executeLive(
    a.account,
    a.owners,
    { ...order, asset: "SOL", action: "short", agent: beta },
    100,
    2,
  );
  assert.equal(b.result.available, 9600);
  assert.deepEqual(
    b.result.positions.map((p) => p.mine),
    [true, false, false],
  );
  for (const id of [1, 3]) {
    const denied = executeLive(
      b.account,
      b.owners,
      { ...order, action: "close", id },
      102,
      3,
    );
    assert.ok(denied.result.error);
    assert.equal(denied.account, b.account);
  }
  const done = executeLive(
    b.account,
    b.owners,
    { ...order, action: "close", id: 2 },
    102,
    4,
  );
  assert.equal(done.account.positions.length, 2);
  assert.deepEqual(
    liveMarkers(done.account, done.owners, alpha.id, "ETH").map((p) => p.kind),
    ["Long", "Exit"],
  );
  assert.deepEqual(liveMarkers(done.account, done.owners, beta.id, "ETH"), []);
});
test("expired commands, missing quotes and excessive margin cannot open trades", () => {
  for (const [command, price, time] of [
    [order, 100, 500],
    [order, 0, 1],
    [{ ...order, margin: 10001 }, 100, 1],
  ]) {
    const outcome = executeLive(initial, {}, command, price, time);
    assert.ok(outcome.result.error);
    assert.equal(outcome.account.positions.length, 0);
  }
});
test("live bridge dispatches once to one tab and waits for acknowledgement", async () => {
  const tab = crypto.randomUUID();
  const send = (data, headers = {}) =>
    POST(
      new Request("http://localhost:3000/api/live", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(data),
      }),
    );
  const poll = (ack) => send({ op: "poll", tab, ack });
  const request = () =>
    send(
      { op: "live", action: "read", asset: "ETH" },
      { "x-mcp-bridge": crypto.randomUUID() },
    );
  assert.equal((await request()).status, 409);
  await poll();
  assert.equal(
    (await send({ op: "poll", tab: crypto.randomUUID() })).status,
    409,
  );
  const pending = request();
  await new Promise((resolve) => setImmediate(resolve));
  const item = await (await poll()).json();
  assert.equal(item.asset, "ETH");
  assert.equal(await (await poll()).json(), null);
  await poll({ key: item.key, result: { price: 42 } });
  assert.deepEqual(await (await pending).json(), { price: 42 });
});
