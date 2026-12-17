import test from "node:test";
import assert from "node:assert/strict";
import { access, featureFor } from "./app/replay-access.ts";
import { defaults } from "./app/scenarios.ts";
import { defaultExecution } from "./app/trades.ts";
test("Free events keep preset limits while custom settings and history are distinct", () => {
  const x = {
    ...defaultExecution,
    spreadBps: 2,
    slippageBps: 1,
    depth: 100000,
  };
  assert.equal(
    featureFor({ ...defaults, event: "flash" }, x, 10000, 0),
    "preset",
  );
  assert.equal(featureFor({ ...defaults, seed: 42 }, x, 10000, 0), "custom");
  assert.equal(featureFor(defaults, { ...x, latency: 5 }, 10000, 0), "custom");
  assert.equal(featureFor(defaults, x, 10000, 2), "custom");
  assert.equal(
    featureFor({ ...defaults, source: "historical" }, x, 10000, 0),
    "replay",
  );
});
test("Access reads allowance without charging and sends a feature before download", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/access");
    return init.method === "POST"
      ? Response.json({ error: "Upgrade required" }, { status: 403 })
      : Response.json({ plan: "free", remaining: 9 });
  });
  assert.equal((await access()).remaining, 9);
  await assert.rejects(access("export"), /Upgrade required/);
  assert.equal(
    JSON.parse(request.mock.calls[1].arguments[1].body).feature,
    "export",
  );
});
