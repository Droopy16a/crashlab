import test from "node:test";
import assert from "node:assert/strict";
import { marketList, matches, validAsset } from "./app/markets.ts";
import { quoteText } from "./app/market.ts";

test("market search lists only active USDT spot pairs and removes duplicates", () => {
  const doge = {
    baseAsset: "DOGE",
    quoteAsset: "USDT",
    symbol: "DOGEUSDT",
    status: "TRADING",
    isSpotTradingAllowed: true,
  };
  const symbols = [
    doge,
    doge,
    { ...doge, baseAsset: "ETH", quoteAsset: "BTC", symbol: "ETHBTC" },
    { ...doge, baseAsset: "SOL", symbol: "SOLUSDT", status: "BREAK" },
    {
      ...doge,
      baseAsset: "XRP",
      symbol: "XRPUSDT",
      isSpotTradingAllowed: false,
    },
  ];
  assert.deepEqual(marketList({ symbols }), ["DOGE"]);
  assert.equal(validAsset("../BTC"), false);
  assert.equal(validAsset("1000CAT"), true);
});
test("market search ranks exact pairs and supports names, partial terms and empty states", () => {
  const symbols = ["DOGE", "ETH", "ETC", "BTC", "SHIB"];
  assert.deepEqual(matches(symbols, "doge / usdt"), ["DOGE"]);
  assert.equal(matches(symbols, "eth")[0], "ETH");
  assert.equal(matches(symbols, "Shiba Inu")[0], "SHIB");
  assert.equal(matches(symbols, "Bitcoin")[0], "BTC");
  assert.deepEqual(matches(symbols, "not a coin"), []);
  assert.deepEqual(matches(symbols, ""), symbols);
});
test("small prices preserve exchange precision", () => {
  assert.equal(quoteText(0.00000326), "0.00000326");
  assert.equal(quoteText(84346.1), "84,346.10");
});
