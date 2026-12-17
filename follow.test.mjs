import test from "node:test";
import assert from "node:assert/strict";
import { positionMarks } from "./app/live.ts";
import { initial } from "./app/trades.ts";

test("live marks use owned open positions with fresh quotes and both fees", () => {
  const position = {
    asset: "BTC",
    entry: 100,
    leverage: 2,
    margin: 100,
    side: "Long",
  };
  const account = {
    ...initial,
    positions: [
      { ...position, id: 1 },
      { ...position, id: 2, entry: undefined },
      { ...position, id: 3 },
      { ...position, id: 4, asset: "ETH" },
      { ...position, id: 5, asset: "SOL" },
    ],
  };
  const agent = { id: "agent" };
  const marks = positionMarks(
    account,
    { 1: agent, 2: agent, 4: agent, 5: agent },
    {
      BTC: { price: 100, updated: 50000 },
      ETH: { price: 105, updated: 20000 },
    },
    50000,
  );
  assert.deepEqual(marks, [{ agent: "agent", id: 1, asset: "BTC", pnl: -0.2 }]);
});
