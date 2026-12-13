import { assets } from "./market.ts";

export const names: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  BNB: "BNB",
  XRP: "Ripple",
  ADA: "Cardano",
  DOGE: "Dogecoin",
  AVAX: "Avalanche",
  DOT: "Polkadot",
  LINK: "Chainlink",
  LTC: "Litecoin",
  BCH: "Bitcoin Cash",
  UNI: "Uniswap",
  SHIB: "Shiba Inu",
  PEPE: "Pepe",
  NEAR: "Near Protocol",
  POL: "Polygon",
  TRX: "Tron",
  XLM: "Stellar",
  SUI: "Sui",
  TON: "Toncoin",
  ATOM: "Cosmos",
  XMR: "Monero",
  APT: "Aptos",
  ARB: "Arbitrum",
  OP: "Optimism",
  ETC: "Ethereum Classic",
  FIL: "Filecoin",
  ICP: "Internet Computer",
  HBAR: "Hedera",
  AAVE: "Aave",
  WIF: "dogwifhat",
  RENDER: "Render",
  XAU: "Gold",
  XAG: "Silver",
  ZEC: "Zcash",
  USDC: "USD Coin",
  DAI: "Dai",
  FET: "Fetch.ai",
  ALGO: "Algorand",
  INJ: "Injective",
  VET: "VeChain",
  WLD: "Worldcoin",
  PAXG: "PAX Gold",
  TAO: "Bittensor",
  XPL: "Plasma",
  SEI: "Sei",
  ZRO: "LayerZero",
  ENA: "Ethena",
  CRV: "Curve",
  RUNE: "THORChain",
  BONK: "Bonk",
  BUSD: "Binance USD",
  MKR: "Maker",
  STX: "Stacks",
};
export const validAsset = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Z0-9\p{Script=Han}]{1,24}$/u.test(v);
export function marketList(data: {
  symbols?: {
    status: string;
    symbol: string;
    quoteAsset: string;
    baseAsset: string;
    isSpotTradingAllowed: boolean;
  }[];
}) {
  const list = data.symbols
    ?.filter(
      (s) =>
        s.status === "TRADING" &&
        s.isSpotTradingAllowed &&
        s.quoteAsset === "USDT" &&
        validAsset(s.baseAsset) &&
        s.symbol === s.baseAsset + "USDT",
    )
    .map((s) => s.baseAsset);
  if (!list?.length) throw Error("No markets");
  return [...new Set(list)].sort();
}
export function matches(list: string[], query: string) {
  const key = query.toUpperCase().replace(/[\s/_-]/g, "");
  if (!key) return list;
  const rank = (a: string) =>
    a === key || a + "USDT" === key
      ? 0
      : a.startsWith(key)
        ? 1
        : names[a]?.toUpperCase().replace(/\s/g, "").startsWith(key)
          ? 2
          : a.includes(key) ||
              names[a]?.toUpperCase().replace(/\s/g, "").includes(key)
            ? 3
            : 4;
  return list.filter((a) => rank(a) < 4).sort((a, b) => rank(a) - rank(b));
}
const storage = "crashlab.markets.v1";
export function savedMarkets() {
  try {
    const items = JSON.parse(localStorage.getItem(storage) ?? "null");
    if (Array.isArray(items)) return [...new Set(items.filter(validAsset))];
  } catch {}
  return [...assets] as string[];
}
export function persistMarkets(items: string[]) {
  try {
    localStorage.setItem(storage, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}
