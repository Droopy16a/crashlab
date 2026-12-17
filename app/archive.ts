import type { Tick } from "./ticks.ts";

// Hyperliquid trade IDs are not sequential. Preserve source order within a millisecond.
export async function readTrades(
  raw: unknown,
  asset: string,
  from: number,
  duration: number,
) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 250000)
    throw Error("Supply 1–250,000 Hyperliquid trades as a JSON array.");
  const to = from + duration * 60000;
  const seen = new Set<string>();
  const rows: Tick[] = [];
  for (const trade of raw) {
    if (
      !trade ||
      trade.coin !== asset ||
      !Number.isSafeInteger(trade.time) ||
      !Number.isSafeInteger(trade.tid) ||
      !(trade.side === "B" || trade.side === "A") ||
      typeof trade.px !== "string" ||
      typeof trade.sz !== "string" ||
      !(+trade.px > 0 && +trade.sz > 0 && Number.isFinite(trade.px * trade.sz))
    )
      throw Error("Invalid Hyperliquid trade for " + asset + ".");
    if (trade.time < from || trade.time >= to) continue;
    const key = trade.time + "/" + trade.tid;
    if (seen.has(key)) throw Error("Duplicate Hyperliquid trade.");
    seen.add(key);
    rows.push({
      us: trade.time * 1000,
      id: trade.tid,
      price: +trade.px,
      quantity: +trade.sz,
      buyerMaker: trade.side === "A",
    });
  }
  if (!rows.length)
    throw Error(
      "No trades in this interval. Import a complete trade file or select another period.",
    );
  rows.sort((a, b) => a.us - b.us);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(rows)),
  );
  return {
    rows,
    hashes: [
      Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
    ],
  };
}

export async function archive(
  asset: string,
  from: number,
  duration: number,
  signal: AbortSignal,
) {
  const response = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "recentTrades", coin: asset }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw Error("Hyperliquid trades unavailable.");
  const raw = await response.json();
  if (!Array.isArray(raw)) throw Error("Invalid Hyperliquid trade response.");
  return readTrades(raw.reverse(), asset, from, duration);
}
