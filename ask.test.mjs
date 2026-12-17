import test from "node:test";
import assert from "node:assert/strict";
import { initial, place, mark } from "./app/trades.ts";
import { reconcile } from "./app/liquidity.ts";
import { askContext } from "./app/ask.ts";
import { POST } from "./app/api/ask/route.ts";

const book = reconcile(undefined, {
  received: Date.now(),
  id: 1,
  asks: [
    [101, 1],
    [103, 1],
  ],
  bids: [[99, 1]],
});
const a = place(
  { ...initial, books: { BTC: book } },
  {
    asset: "BTC",
    side: "Long",
    kind: "Market",
    target: 100,
    margin: 300,
    leverage: 1,
  },
  100,
);
const context = askContext(
  "Why did #1 fill partially?",
  "BTC",
  1,
  Array(30).fill({ close: 100, volume: 1 }),
  a,
  {},
);
const ask = (data, origin = "http://localhost:3000") =>
  POST(
    new Request("http://localhost:3000/api/ask", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(data),
    }),
  );
test("server explains consumed levels even after the displayed book changes", async () => {
  delete process.env.LOCAL_MODEL;
  delete process.env.NEXT_PUBLIC_LOCAL_MODEL;
  assert.equal(context.bars.length, 20);
  assert.deepEqual(context.book.asks, []);
  const answer = await (await ask(context)).json();
  assert.match(answer.answer, /204 of 300 USDT/);
  assert.match(answer.answer, /68.00%/);
  const exit = mark(a, "BTC", 99, 1);
  const details = askContext("exit #2", "BTC", 1, undefined, exit, {
    1: { id: "secret", name: "Agent" },
  });
  assert.equal(details.target.owner, "Agent");
  assert.equal(details.target.exitFill.filled, 1);
  assert.equal(details.target.entryFill.filled, 204);
  assert.ok(!JSON.stringify(details).includes("secret"));
  assert.equal((await ask(context, "https://other.example")).status, 403);
  assert.equal((await ask({})).status, 400);
});
test("local model receives the snapshot and errors fall back to recorded data", async (t) => {
  process.env.LOCAL_MODEL = "test";
  t.after(() => delete process.env.LOCAL_MODEL);
  let sent;
  const mock = t.mock.method(globalThis, "fetch", async (url, opts) => {
    sent = JSON.parse(JSON.parse(opts.body).messages[1].content);
    return Response.json({
      choices: [{ message: { content: "Fill analysis" } }],
    });
  });
  assert.equal((await (await ask(context)).json()).answer, "Fill analysis");
  assert.equal(sent.context.target.entryFill.levels.length, 2);
  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal((await (await ask(context)).json()).source, "simulation");
});
