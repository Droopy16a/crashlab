import test from "node:test";
import assert from "node:assert/strict";
import {
  distribution,
  estimate,
  pressure,
  flowWindow,
  describeBook,
} from "./app/market-signals.ts";
import { symbols, changes } from "./app/market-scan.ts";
const bars = Array.from({ length: 1000 }, (_, i) => ({
  time: i * 1000,
  end: i * 1000 + 999,
  open: 100,
  close: 100,
  volume: 4,
  buy: 3,
  count: 7,
}));
const book = { received: 1000, id: 1, bids: [[99, 5]], asks: [[101, 2]] };
test("fixed windows include quiet seconds without inventing direction", () => {
  const f = flowWindow(bars, 15);
  assert.equal(f.count, 105);
  assert.equal(f.to - f.from + 1, 15000);
  assert.equal(f.buyShare, 0.75);
  assert.equal(f.delta, 30);
  assert.equal(
    flowWindow([{ ...bars[0], buy: 0, volume: 0 }], 1).buyShare,
    null,
  );
  assert.throws(() => symbols({ assets: ["ETH", "ETH"] }));
});
test("matched outcomes exclude current feature window and price both legs", () => {
  const sample = bars.map((r, i) => (i >= 970 ? { ...r, close: 100.001 } : r));
  const result = distribution(sample, 30, { long: 12, short: null });
  assert.equal(result.matches, 31);
  assert.equal(result.meanBps, 0);
  assert.equal(result.longNet.meanBps, -12);
  assert.equal(result.shortNet, null);
  assert.equal(estimate(book, true, 500).roundTripBps, null);
  assert.ok(
    Math.abs(estimate(book, true, 101).roundTripBps - (2.1 / 101) * 10000) <
      1e-8,
  );
});
test("depth change and triggers use actual coverage and baseline", () => {
  const a = describeBook(book),
    b = describeBook({
      ...book,
      received: 1600,
      bids: [[99, 1]],
      asks: [[101, 3]],
    });
  const p = pressure([a, b], 15);
  assert.equal(p.coveredMs, 600);
  assert.equal(p.imbalancePersistence, 0);
  assert.equal(p.bidDrops, 4);
  assert.equal(p.askAdds, 1);
  const m = {
    price: 100,
    publicDepth: a,
    flow: { buyShare: 0.8 },
    windows: { 30: { realizedVolBps: 2 } },
  };
  assert.deepEqual(
    changes(
      m,
      {
        price: 101,
        publicDepth: b,
        flow: { buyShare: 0.25 },
        windows: { 30: { realizedVolBps: 4 } },
        regime: "Range",
      },
      10,
    ),
    [
      "flow_reversal",
      "price_move",
      "volatility_expansion",
      "liquidity_drop",
      "regime_change",
    ],
  );
});
