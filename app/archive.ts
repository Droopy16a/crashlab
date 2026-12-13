import { createHash } from "node:crypto";
import { createInflateRaw } from "node:zlib";
import type { Asset } from "./market.ts";
import type { Tick } from "./ticks.ts";

let cached: { key: string; zip: Buffer; hash: string } | undefined;
async function download(key: string, signal: AbortSignal) {
  if (cached?.key === key) return cached;
  const url =
    "https://data.binance.vision/data/spot/daily/trades/" + key + ".zip";
  const options = {
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    cache: "no-store" as const,
  };
  const check = await fetch(url + ".CHECKSUM", options);
  if (!check.ok)
    throw Error("Daily trades unavailable. Choose an earlier UTC date.");
  const hash = (await check.text()).trim().split(/\s/)[0];
  const response = await fetch(url, options);
  if (!response.ok || !response.body)
    throw Error("Binance trade download failed.");
  const parts: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > 256 * 1024 * 1024) {
      await reader.cancel();
      throw Error("Daily archive exceeds the 256 MiB download limit.");
    }
    parts.push(value);
  }
  const zip = Buffer.concat(parts);
  if (createHash("sha256").update(zip).digest("hex") !== hash)
    throw Error("Trade archive checksum mismatch.");
  cached = { key, zip, hash };
  return cached;
}

// Binance daily archives contain one deflated CSV. Never extract paths to disk.
export async function readTrades(
  zip: Buffer,
  from: number,
  to: number,
  signal: AbortSignal,
  rows: Tick[],
) {
  if (
    zip.length < 30 ||
    zip.readUInt32LE(0) !== 0x04034b50 ||
    zip.readUInt16LE(8) !== 8
  )
    throw Error("Unsupported archive.");
  const offset = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28);
  const compressed = zip.readUInt32LE(18);
  if (!compressed || offset + compressed > zip.length)
    throw Error("Invalid archive length.");
  const stream = createInflateRaw({ chunkSize: 131072 });
  stream.end(zip.subarray(offset, offset + compressed));
  let carry = "";
  for await (const chunk of stream) {
    signal.throwIfAborted();
    const lines = (carry + chunk.toString("ascii")).split("\n");
    carry = lines.pop()!;
    for (const line of lines) {
      const fields = line.split(",");
      const time = Number(fields[4]);
      const us = time < 1e14 ? time * 1000 : time;
      if (!Number.isSafeInteger(us)) throw Error("Invalid trade timestamp.");
      if (us < from) continue;
      if (us >= to) return;
      const id = Number(fields[0]),
        price = Number(fields[1]),
        quantity = Number(fields[2]),
        maker = fields[5]?.toLowerCase();
      const prev = rows.at(-1);
      if (
        !Number.isSafeInteger(id) ||
        !(price > 0 && quantity > 0 && Number.isFinite(price * quantity)) ||
        !["true", "false"].includes(maker) ||
        (prev && (prev.id + 1 !== id || us < prev.us))
      )
        throw Error("Incomplete or unordered Binance trades.");
      if (rows.length >= 250000)
        throw Error("Over 250,000 trades. Select a shorter replay.");
      rows.push({ id, price, quantity, us, buyerMaker: maker === "true" });
    }
  }
  if (carry.trim()) throw Error("Incomplete final trade row.");
}

export async function archive(
  asset: Asset,
  from: number,
  duration: number,
  signal: AbortSignal,
) {
  const to = from + duration * 60000,
    rows: Tick[] = [],
    hashes: string[] = [];
  for (
    let day = Math.floor(from / 86400000) * 86400000;
    day < to;
    day += 86400000
  ) {
    const date = new Date(day).toISOString().slice(0, 10),
      symbol = asset + "USDT";
    const { zip, hash } = await download(
      symbol + "/" + symbol + "-trades-" + date,
      signal,
    );
    hashes.push(hash);
    await readTrades(zip, from * 1000, to * 1000, signal, rows);
  }
  if (!rows.length) throw Error("No trades for this time window.");
  return { rows, hashes };
}
