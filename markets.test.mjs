import test from "node:test";
import assert from "node:assert/strict";
import { marketList, matches, validAsset } from "./app/markets.ts";
import { quoteText } from "./app/market.ts";

test("market search lists active perpetual markets and preserves contract multipliers", () => {
  assert.deepEqual(
    marketList({
      universe: [
        { name: "BTC" },
        { name: "BTC" },
        { name: "kPEPE" },
        { name: "ETH", isDelisted: true },
      ],
    }),
    ["BTC", "kPEPE"],
  );
  assert.deepEqual(matches(["BTC", "kPEPE"], "pepe"), ["kPEPE"]);
  assert.equal(validAsset("../BTC"), false);
  assert.equal(validAsset("1000CAT"), true);
});
test("market search ranks exact pairs and supports names, partial terms and empty states", () => {
  const symbols = ["DOGE", "ETH", "ETC", "BTC", "SHIB"];
  assert.deepEqual(matches(symbols, "doge / usdc"), ["DOGE"]);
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
