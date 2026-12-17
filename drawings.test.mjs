import test from "node:test";
import assert from "node:assert/strict";
import { GET, POST } from "./app/api/agents/route.ts";
import { bridgeHash } from "./app/journal.ts";
const url = "http://localhost/api/agents";
const post = (bridge, body) =>
  POST(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-mcp-bridge": bridge },
      body: JSON.stringify(body),
    }),
  );
const view = (bridge, live) =>
  GET(
    new Request(
      url + "?agent=" + bridgeHash(bridge) + (live ? "&drawings=live" : ""),
    ),
  ).json();
const mark = {
  op: "draw_chart",
  asset: "BTC",
  mode: "horizontal",
  points: [{ price: 40000 }],
  label: "Range floor",
};
test("Live drawings remain scoped to the agent and market", async () => {
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  const { drawing } = await (await post(a, mark)).json();
  assert.ok(drawing.id);
  assert.deepEqual(await view(a, true), [drawing]);
  assert.deepEqual(await view(b, true), []);
  await post(a, { ...mark, asset: "ETH" });
  const clear = { op: "clear_drawings", asset: "BTC", id: drawing.id };
  assert.equal((await (await post(b, clear)).json()).removed, 0);
  assert.equal((await (await post(a, clear)).json()).removed, 1);
  assert.equal((await view(a, true))[0].asset, "ETH");
  for (const changes of [
    { mode: "rectangle" },
    { mode: "note", label: "" },
    { label: "z".repeat(97) },
    { points: [{ price: 0 }] },
  ]) {
    assert.equal((await post(a, { ...mark, ...changes })).status, 400);
  }
});
test("Training drawings require an owned session and revealed bars", async () => {
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  const { session, state } = await (
    await post(a, { op: "create", asset: "BTC" })
  ).json();
  assert.ok(session);
  const line = {
    ...mark,
    session,
    mode: "arrow",
    points: [
      { time: state.visible - 4, price: state.price },
      { price: state.price * 1.001 },
    ],
  };
  assert.equal((await post(b, line)).status, 404);
  assert.equal((await post(a, { ...line, asset: "ETH" })).status, 400);
  assert.equal(
    (
      await post(a, {
        ...mark,
        session,
        points: [{ time: state.visible, price: state.price }],
      })
    ).status,
    400,
  );
  const { drawing } = await (await post(a, line)).json();
  assert.equal(drawing.points[1].time, state.visible - 1);
  assert.deepEqual((await view(a, false))[0].drawings, [drawing]);
  assert.deepEqual(await view(a, true), []);
  assert.deepEqual(
    (
      await (
        await post(a, { op: "list_drawings", asset: "BTC", session })
      ).json()
    ).drawings,
    [drawing],
  );
  await post(a, { op: "delete", session });
  assert.deepEqual(await view(a, false), []);
});
