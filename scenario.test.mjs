import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaults,
  synthetic,
  observe,
  marketEvents,
  faults,
  historical,
  validScenario,
} from "./app/scenarios.ts";
import { generate, assets, start } from "./app/market.ts";

const scenario = { ...defaults, duration: 32, onset: 5, length: 10 };
test("synthetic replay preserves the baseline, reacts to seed and respects UTC and volatility", () => {
  const a = synthetic(scenario);
  assert.deepEqual(
    a.prices.BTC,
    generate("BTC").slice(0, start + scenario.duration),
  );
  const b = synthetic({ ...scenario, seed: 1 });
  assert.notEqual(a.id, b.id);
  assert.equal(b.id, synthetic({ ...scenario, seed: 1 }).id);
  const flat = synthetic({ ...scenario, date: "2024-01-03", volatility: 0 });
  assert.equal(flat.epoch + start * 60000, Date.UTC(2024, 0, 3));
  assert.equal(flat.prices.BTC.at(-1).close, flat.prices.BTC[0].open);
  assert.ok(!validScenario({ ...scenario, date: "2025-02-29" }));
  assert.ok(!validScenario({ ...scenario, event: "toString" }));
  assert.throws(() => synthetic({ ...scenario, source: "historical" }));
});

test("every disruption respects its onset and keeps candles valid", () => {
  const base = synthetic(scenario);
  const n = start + scenario.onset;
  for (const event of Object.keys(marketEvents).filter((e) => e !== "none")) {
    const data = synthetic({ ...scenario, event });
    for (const asset of assets) {
      const rows = data.prices[asset];
      assert.deepEqual(rows[n - 1], base.prices[asset][n - 1]);
      assert.notEqual(rows[n].close, base.prices[asset][n].close);
      for (const c of rows.slice(n))
        assert.ok(
          c.low > 0 &&
            c.low <= Math.min(c.open, c.close) &&
            c.high >= Math.max(c.open, c.close),
        );
    }
  }
});

test("faults delay or duplicate observations without exposing future prices", () => {
  for (const fault of Object.keys(faults)) {
    const c = { ...scenario, fault };
    let previous = start;
    for (let clock = start; clock <= start + c.duration; clock++) {
      const obs = observe(c, clock);
      assert.ok(previous <= obs.clock && obs.clock <= clock);
      previous = obs.clock;
      if (clock <= start + c.onset || clock > start + c.onset + c.length)
        assert.equal(obs.status, "");
    }
    const first = observe(c, start + c.onset + 1);
    assert.equal(first.offline, fault === "offline" || fault === "timeout");
    assert.equal(
      first.deliveries,
      fault === "none" ? 1 : fault === "duplicate" ? 2 : 0,
    );
    assert.throws(() => observe(c, start + c.duration + 1));
  }
});

test("historical replay validates timestamps and never mutates cached source candles", async (t) => {
  const c = { ...scenario, source: "historical", date: "2024-02-04" };
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.hyperliquid.xyz/info");
    const { type, req } = JSON.parse(options.body);
    assert.equal(type, "candleSnapshot");
    const rows = Array.from(
      { length: (req.endTime + 1 - req.startTime) / 60000 },
      (_, i) => {
        const t = req.startTime + i * 60000;
        return {
          t,
          T: t + 59999,
          s: req.coin,
          i: "1m",
          o: "100",
          h: "102",
          l: "99",
          c: "101",
          v: "12",
        };
      },
    );
    return { ok: true, json: async () => rows };
  });
  const data = await historical(c);
  const calls = mock.mock.callCount();
  assert.equal(data.prices.ETH.length, start + c.duration);
  const stress = await historical({ ...c, event: "flash" });
  assert.notEqual(stress.id, data.id);
  assert.equal((await historical(c)).id, data.id);
  assert.equal(mock.mock.callCount(), calls);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(historical(c, stop.signal));
  mock.mock.mockImplementation(async () => ({
    ok: true,
    json: async () => [],
  }));
  await assert.rejects(historical({ ...c, date: "2024-03-10" }), /Incomplete/);
  await assert.rejects(historical({ ...c, date: "2999-01-01" }), /current UTC/);
});
