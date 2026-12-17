import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { benchmark, createRun } from "./app/agents.ts";
import { defaults, synthetic } from "./app/scenarios.ts";
import { start } from "./app/market.ts";
import { POST } from "./app/api/agents/route.ts";

const scenario = { ...defaults, duration: 60, event: "flash", onset: 15 };
const { prices } = synthetic(scenario);
const args = [prices, "BTC", 60, 10000, {}, scenario];

test("all benchmarks share the tape and repeat exactly", () => {
  const results = benchmark(...args);
  assert.deepEqual(results, benchmark(...args));
  assert.equal(results.length, 3);
  assert.equal(new Set(results.map((r) => r.dataset)).size, 1);
  for (const result of results) {
    assert.equal(result.trajectory.at(-1).done, true);
    const change = result.trajectory.reduce((sum, t) => sum + t.reward, 0);
    assert.ok(Math.abs(change + result.capital - result.equity) < 1e-6);
  }
});

test("observations never inspect an unfinished bar, including outages", () => {
  const run = createRun(...args);
  assert.equal(run.state().price, prices.BTC[start - 1].close);
  const turnedOff = createRun(
    prices,
    "BTC",
    60,
    10000,
    {},
    { ...scenario, onset: 0, fault: "offline" },
  );
  const row = turnedOff.step("wait");
  assert.equal(row.next.visible, start);
  assert.equal(row.next.clock, start + 1);
  assert.equal(turnedOff.step("short").result, "offline");
  assert.equal(run.state().clock, start);
});

async function request(body, origin = "http://localhost:3000") {
  return POST(
    new Request("http://localhost:3000/api/agents", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

test("isolated REST sessions enforce clock, bounds and final reports", async () => {
  const setup = { op: "create", scenario: { duration: 3, seed: 7 } };
  assert.equal((await request(setup, "http://example.org")).status, 403);
  assert.equal(
    (await request({ ...setup, scenario: { source: "historical" } })).status,
    400,
  );
  const { session, state } = await (await request(setup)).json();
  const other = await (await request(setup)).json();
  assert.ok(session && session !== other.session);
  const step = { session, op: "step", action: "long", clock: state.clock };
  assert.equal((await request({ ...step, minutes: -1 })).status, 400);
  const row = await (await request(step)).json();
  assert.equal(row.next.side, "Long");
  assert.equal((await request(step)).status, 409);
  assert.deepEqual(
    await (await request({ op: "read", session: other.session })).json(),
    state,
  );
  const exportRun = async () =>
    (await request({ op: "export", session })).json();
  assert.deepEqual(await exportRun(), { trajectory: [row] });
  await request({
    ...step,
    action: "flatten",
    clock: row.next.clock,
    minutes: 20,
  });
  const result = await exportRun();
  assert.equal(result.history.length, 1);
  assert.equal(result.clock, start + 3);
  assert.equal(result.trajectory.at(-1).done, true);
  for (const key of [session, other.session]) {
    await request({ op: "delete", session: key });
    assert.equal((await request({ op: "read", session: key })).status, 404);
  }
});

test("MCP negotiation and tool discovery through stdio", () => {
  const input =
    ["initialize", "notifications/initialized", "tools/list"]
      .map((method, i) =>
        JSON.stringify({
          jsonrpc: "2.0",
          method,
          id: i === 1 ? undefined : i,
          params: { protocolVersion: "2025-06-18" },
        }),
      )
      .join("\n") + "\n";
  const child = spawnSync(process.execPath, ["scripts/agent-mcp.mjs"], {
    input,
    encoding: "utf8",
  });
  assert.equal(child.status, 0, child.stderr);
  const [init, list] = child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    [
      "live",
      "create",
      "read",
      "step",
      "export",
      "delete",
      "benchmark",
      "create_historical",
      "observe_training",
      "scan_markets",
      "validate_signal",
      "wait_for_market_event",
      "review_trades",
      "market_snapshot",
      "get_candles",
      "get_orderbook",
      "get_orderflow",
      "get_indicators",
      "get_correlations",
      "get_market_regime",
      "simulate_order",
      "get_risk",
      "get_performance",
      "get_memory",
      "walk_forward",
      "scan_opportunities",
      "draw_chart",
      "list_drawings",
      "clear_drawings",
      "live_condition",
    ],
  );
});
import { GET as activity } from "./app/api/agents/route.ts";
import {
  GET as presence,
  POST as connect,
} from "./app/api/mcp-presence/route.ts";

test("MCP monitor separates clients and only exposes observed steps without tokens", async () => {
  const base = "http://localhost:3000/api/";
  async function bridge() {
    const headers = {
      "x-mcp-bridge": crypto.randomUUID(),
      "Content-Type": "application/json",
    };
    await connect(
      new Request(base + "mcp-presence", { method: "POST", headers }),
    );
    const { agents } = await presence(
      new Request(base + "mcp-presence"),
    ).json();
    const id = agents.at(-1).id;
    const read = () =>
      activity(new Request(base + "agents?agent=" + id)).json();
    const send = async (body) =>
      (
        await POST(
          new Request(base + "agents", {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          }),
        )
      ).json();
    return { read, send };
  }
  const a = await bridge(),
    b = await bridge();
  const { session, state } = await a.send({
    op: "create",
    asset: "SOL",
    scenario,
  });
  try {
    await a.send({
      op: "step",
      action: "short",
      minutes: 3,
      clock: state.clock,
      session,
    });
    const rows = await a.read();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].recent[0].action, "short");
    assert.equal(rows[0].state.clock, start + 3);
    assert.equal(JSON.stringify(rows).includes(session), false);
    assert.deepEqual(await a.read(), rows);
    assert.deepEqual(await b.read(), []);
  } finally {
    await a.send({ op: "delete", session });
  }
  assert.deepEqual(await a.read(), []);
});
test("agent chart uses only visible candles and actual executions at every interval", () => {
  const run = createRun(...args);
  const before = run.activity();
  assert.deepEqual(before.markers, []);
  assert.equal(before.bars.at(-1).time, start - 1);
  run.step("long", 4);
  const open = run.activity(15);
  assert.equal(open.state.balance, 10000);
  assert.ok(open.state.available < open.state.balance);
  assert.equal(open.positions[0].side, "Long");
  assert.equal(open.markers[0].price, open.positions[0].entry);
  assert.equal(open.bars.at(-1).close, prices.BTC[start + 3].close);
  run.step("flatten", 2);
  const closed = run.activity();
  assert.equal(closed.state.balance, 10000 + closed.closed[0].pnl);
  assert.equal(closed.state.balance, closed.state.equity);
  assert.deepEqual(closed.positions, []);
  assert.deepEqual(
    closed.markers.map((m) => m.kind),
    ["Long", "Exit"],
  );
  assert.equal(closed.closed[0].exit, closed.markers[1].price);
  assert.equal(closed.markers[1].time, start + 3);
  const delayed = createRun(
    prices,
    "BTC",
    60,
    10000,
    { latency: 2 },
    { ...scenario, fault: "stale", onset: 0 },
  );
  delayed.step("short", 1);
  assert.deepEqual(delayed.activity().markers, []);
  delayed.step("wait", 3);
  const held = delayed.activity();
  assert.equal(held.bars.at(-1).time, start - 1);
  assert.deepEqual(held.markers, []);
});
