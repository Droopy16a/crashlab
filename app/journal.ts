import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const bridgeHash = (id: string) =>
  createHash("sha256").update(id).digest("hex");
let database: DatabaseSync | undefined;
function db() {
  if (database) return database;
  const dir =
    process.env.SAFEWRECK_DATA_DIR ||
    process.env.MARKETCRASHLAB_DATA_DIR ||
    join(process.cwd(), ".crashlab");
  const testing =
    process.env.NODE_TEST_CONTEXT &&
    !(process.env.SAFEWRECK_DATA_DIR || process.env.MARKETCRASHLAB_DATA_DIR);
  if (!testing) mkdirSync(dir, { recursive: true });
  const connection = new DatabaseSync(
    testing ? ":memory:" : join(dir, "agents.sqlite"),
  );
  connection.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS profiles(agent TEXT PRIMARY KEY, profile TEXT, seen INTEGER);
 CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, profile TEXT, agent TEXT, at INTEGER, action TEXT, asset TEXT, payload TEXT, dedup TEXT UNIQUE);
 CREATE INDEX IF NOT EXISTS timeline ON events(profile,seq);
 CREATE INDEX IF NOT EXISTS observations ON events(agent,asset,seq);
 `);
  database = connection;
  return connection;
}
export function identify(agent: string, name: string) {
  const sql = db();
  const row = sql
    .prepare("SELECT profile FROM profiles WHERE agent=?")
    .get(agent);
  let profile = String(row?.profile ?? name);
  if (!row) {
    const occupied = sql.prepare(
      "SELECT 1 FROM profiles WHERE profile=? AND seen>?",
    );
    let slot = 1;
    while (occupied.get(profile, Date.now() - 15000))
      profile = name + " · " + ++slot;
  }
  sql
    .prepare("INSERT OR REPLACE INTO profiles VALUES(?,?,?)")
    .run(agent, profile, Date.now());
  return profile;
}
export function archives() {
  return db()
    .prepare(
      "SELECT agent,profile FROM profiles WHERE seen<=? AND EXISTS (SELECT 1 FROM events WHERE events.profile=profiles.profile) AND profile NOT IN (SELECT profile FROM profiles WHERE seen>?) GROUP BY profile ORDER BY max(seen) DESC LIMIT 50",
    )
    .all(Date.now() - 15000, Date.now() - 15000)
    .map((r) => ({ name: String(r.profile), id: String(r.agent), tool: "" }));
}
export function disconnect(agent: string) {
  db().prepare("UPDATE profiles SET seen=0 WHERE agent=?").run(agent);
}
function profileFor(agent: string) {
  return String(
    db().prepare("SELECT profile FROM profiles WHERE agent=?").get(agent)
      ?.profile ?? agent,
  );
}
type Detail = Record<string, unknown>;
export function recordEvent(
  agent: string,
  action: string,
  asset: string,
  detail: Detail,
  key?: string,
) {
  const profile = profileFor(agent);
  db()
    .prepare(
      "INSERT OR IGNORE INTO events(profile,agent,at,action,asset,payload,dedup) VALUES(?,?,?,?,?,?,?)",
    )
    .run(
      profile,
      agent,
      Date.now(),
      action,
      asset,
      JSON.stringify(detail),
      key ?? null,
    );
}
const signals =
  "('get_market_regime','market_snapshot','get_indicators','scan_markets','scan_opportunities','validate_signal','wait_for_market_event')";
export function recentContext(agent: string, asset: string) {
  const row = db()
    .prepare(
      `SELECT at,payload FROM events WHERE agent=? AND asset=? AND action IN ${signals} ORDER BY seq DESC LIMIT 1`,
    )
    .get(agent, asset);
  if (!row || Date.now() - Number(row.at) > 300000) return;
  const { regime, interval, rsi14, volatilityPct, asOf, publicDepth, flow } =
    JSON.parse(String(row.payload));
  return { regime, interval, rsi14, volatilityPct, asOf, publicDepth, flow };
}
export function journal(
  agent: string,
  filters: {
    asset?: string;
    action?: string;
    regime?: string;
    strategy?: string;
    before?: number;
    limit?: number;
  } = {},
) {
  const profile = profileFor(agent);
  let where = "profile=?";
  const args: (number | string)[] = [profile];
  for (const [field, value] of [
    ["asset", filters.asset],
    ["action", filters.action],
    ["json_extract(payload,'$.context.regime')", filters.regime],
    ["json_extract(payload,'$.strategy')", filters.strategy],
  ]) {
    if (typeof value === "string" && value) {
      where += " AND " + field + "=?";
      args.push(value);
    }
  }
  const stats = db()
    .prepare(
      `SELECT count(*) exits,coalesce(sum(json_extract(payload,'$.pnl')),0) net,coalesce(sum(json_extract(payload,'$.fees')),0) fees,coalesce(sum(json_extract(payload,'$.pnl')>0),0) wins FROM events WHERE ${where} AND action='settlement'`,
    )
    .get(...args)!;
  const costReversals = Number(
    db()
      .prepare(
        `SELECT count(*) n FROM events WHERE ${where} AND action='settlement' AND json_extract(payload,'$.pnl')<0 AND json_extract(payload,'$.pnl')+json_extract(payload,'$.fees')>0`,
      )
      .get(...args)?.n,
  );
  const breakdown = db()
    .prepare(
      `SELECT asset,json_extract(payload,'$.context.regime') regime,json_extract(payload,'$.strategy') strategy,count(*) exits,sum(json_extract(payload,'$.pnl')) net,sum(json_extract(payload,'$.fees')) fees FROM events WHERE ${where} AND action='settlement' GROUP BY asset,regime,strategy ORDER BY exits DESC LIMIT 50`,
    )
    .all(...args);
  const limit = Math.min(
    100,
    Math.max(1, Number.isSafeInteger(filters.limit) ? filters.limit! : 20),
  );
  const before = Number.isSafeInteger(filters.before)
    ? filters.before!
    : Number.MAX_SAFE_INTEGER;
  const rows = db()
    .prepare(
      `SELECT seq,at,action,asset,payload,agent FROM events WHERE ${where} AND seq<? ORDER BY seq DESC LIMIT ?`,
    )
    .all(...args, before, limit + 1);
  const events = rows.slice(0, limit).map((r) => ({
    seq: Number(r.seq),
    at: Number(r.at),
    action: String(r.action),
    asset: String(r.asset),
    current: r.agent === agent,
    detail: JSON.parse(String(r.payload)),
  }));
  const net = Number(stats.net),
    fees = Number(stats.fees),
    exits = Number(stats.exits);
  return {
    profile,
    net,
    fees,
    gross: net + fees,
    exits,
    winRate: exits ? (100 * Number(stats.wins)) / exits : null,
    breakdown,
    costReversals,
    events,
    next: rows.length > limit ? events.at(-1)?.seq : null,
  };
}

export function entryFilled(
  agent: string,
  tab: string,
  id: number,
  filledAt: number,
) {
  db()
    .prepare(
      "UPDATE events SET payload=json_set(payload,'$.filledAt',?) WHERE agent=? AND dedup=? AND json_extract(payload,'$.filledAt') IS NULL",
    )
    .run(filledAt, agent, tab + ":entry:" + id);
}
function missedSignals(agent: string) {
  const rows = db()
    .prepare(
      "SELECT seq,agent,asset,action,payload FROM events WHERE profile=? AND action IN ('scan_opportunities','scan_markets','validate_signal','wait_for_market_event','long','short') ORDER BY seq DESC LIMIT 500",
    )
    .all(profileFor(agent));
  const out: {
    asset: string;
    side: string;
    seconds: number;
    netBps: number;
    at: number;
  }[] = [];
  for (let i = 1; i < rows.length && out.length < 10; i++) {
    const r = rows[i];
    if (r.action !== "scan_opportunities") continue;
    const d = JSON.parse(String(r.payload));
    if (!d.candidate) continue;
    for (let j = i - 1; j >= 0; j--) {
      const next = rows[j];
      if (r.agent !== next.agent || r.asset !== next.asset) continue;
      const x = JSON.parse(String(next.payload));
      if (next.action === "long" || next.action === "short") {
        if (!x.error) break;
        continue;
      }
      const seconds = (x.flow?.to - d.flow.to) / 1000;
      if (!x.price || !Number.isFinite(seconds) || seconds < d.horizonSeconds)
        continue;
      if (seconds > d.horizonSeconds * 1.1) break;
      const netBps =
        (d.candidate.side === "Long" ? 1 : -1) *
          (x.price / d.price - 1) *
          10000 -
        d.candidate.costBps;
      out.push({
        asset: String(r.asset),
        side: d.candidate.side,
        seconds,
        netBps,
        at: d.flow.to,
      });
      break;
    }
  }
  return out;
}
export function settlement(
  agent: string,
  tab: string,
  trade: import("./trades.ts").TradeRecord,
) {
  const id = trade.orderId ?? trade.id;
  const source = db()
    .prepare("SELECT payload FROM events WHERE dedup=? AND agent=?")
    .get(tab + ":entry:" + id, agent);
  if (!source) return;
  const { context, strategy, confidence } = JSON.parse(String(source.payload));
  recordEvent(
    agent,
    "settlement",
    trade.asset,
    { ...trade, context, strategy, confidence },
    tab + ":exit:" + trade.id,
  );
}

type Observation = {
  flow?: { buyShare?: number | null };
  regime?: string;
  ema9?: number;
  ema21?: number;
};
type Preview = { requested: number; entry: number; impactBps: number };
const fields = ["entry", "exit", "fees", "pnl", "regime", "buyShare"] as const;

// Reconstruct the evidence available before submission. A second scan can
// arrive while the browser is still acknowledging an earlier order.
export function review(agent: string, claims: unknown = []) {
  if (!Array.isArray(claims) || claims.length > 50)
    throw Error("Supply up to 50 claims");
  const sql = db();
  const rows = sql
    .prepare(
      `SELECT seq,agent,payload,dedup FROM events WHERE profile=? AND action='settlement' ORDER BY seq DESC LIMIT 50`,
    )
    .all(profileFor(agent));
  const entry = sql.prepare(
    "SELECT seq,at,payload FROM events WHERE dedup=? AND agent=? AND action IN ('long','short') AND seq<?",
  );
  const prior = sql.prepare(
    `SELECT at,action,payload FROM events WHERE agent=? AND asset=? AND seq<? AND at BETWEEN ? AND ? AND (action IN ${signals} OR action='simulate_order' OR action IN ('long','short')) AND json_extract(payload,'$.error') IS NULL ORDER BY seq DESC`,
  );
  const trades = rows.map((row) => {
    const t = JSON.parse(
      String(row.payload),
    ) as import("./trades.ts").TradeRecord;
    const tab = String(row.dedup).split(":")[0];
    const source = entry.get(
      tab + ":entry:" + (t.orderId ?? t.id),
      row.agent,
      row.seq,
    );
    const { submittedAt, executedAt, filledAt } = source
      ? JSON.parse(String(source.payload))
      : {};
    const cutoff = Number(submittedAt ?? source?.at);
    let signal: Observation | undefined,
      preview: Preview | undefined,
      latencyMs: number | undefined;
    const side = t.side.toLowerCase(),
      sign = side === "long" ? 1 : -1;
    let used = false;
    if (source)
      for (const event of prior.iterate(
        row.agent,
        t.asset,
        source.seq,
        cutoff - 300000,
        cutoff,
      )) {
        if (event.action === "long" || event.action === "short") {
          used = true;
          continue;
        }
        const detail = JSON.parse(String(event.payload));
        if (event.action === "simulate_order") {
          if (!used && !preview && detail.side === side)
            preview = {
              requested: detail.requested,
              entry: detail.entry,
              impactBps: detail.impactBps,
            };
        } else if (!signal) {
          signal = detail;
          latencyMs = cutoff - Number(event.at);
        }
        if (signal && (used || preview)) break;
      }
    const buyShare = signal?.flow?.buyShare;
    const flow = buyShare == null ? 0 : Math.sign(buyShare - 0.5);
    const ema =
      signal?.ema9 != null && signal.ema21 != null
        ? Math.sign(signal.ema9 - signal.ema21)
        : 0;
    const move = Math.sign(t.exit - t.entry);
    const requested = t.entryFill?.requested;
    const filled = t.entryFill?.levels.reduce(
      (sum, [price, qty]) => sum + price * qty,
      0,
    );
    const notes: string[] = [];
    if (flow * sign < 0) notes.push("Flow opposed entry");
    if (ema * sign < 0) notes.push("EMA trend opposed entry");
    if (!preview) notes.push("No matching preview");
    else if (
      requested != null &&
      Math.abs(requested - preview.requested) > 0.005
    )
      notes.push("Preview size differed");
    if (filled != null && requested != null && filled < requested - 0.005)
      notes.push("Partial entry");
    if (t.pnl < 0 && t.pnl + t.fees > 0)
      notes.push("Fees exceeded gross profit");
    return {
      seq: Number(row.seq),
      id: t.id,
      asset: t.asset,
      side: t.side,
      entry: t.entry,
      exit: t.exit,
      fees: t.fees,
      pnl: t.pnl,
      buyShare,
      regime: signal?.regime,
      latencyMs,
      submissionToExecutionMs:
        executedAt >= submittedAt ? executedAt - submittedAt : null,
      executionToFillMs: filledAt >= executedAt ? filledAt - executedAt : null,
      cashDelta: -t.pnl,
      reversedApprox: -t.pnl - 2 * t.fees,
      estimatedLatency: submittedAt == null,
      flowHit: flow && move ? flow === move : null,
      emaHit: ema && move ? ema === move : null,
      requested,
      filled,
      preview,
      impactBps: t.entryFill?.impactBps,
      exitImpactBps: t.exitFill?.impactBps,
      entryDriftBps: preview?.entry
        ? sign * (t.entry / preview.entry - 1) * 10000
        : null,
      notes,
    };
  });
  const checks = claims.map((c) => {
    if (!c || !Number.isSafeInteger(c.id) || typeof c.asset !== "string")
      throw Error("Supply claim id and asset");
    const matches = trades.filter((t) => t.id === c.id && t.asset === c.asset);
    const differences = [];
    for (const field of fields) {
      if (!(field in c)) continue;
      const claimed = c[field];
      if (
        field === "regime"
          ? typeof claimed !== "string"
          : !Number.isFinite(claimed)
      )
        throw Error("Invalid claim " + field);
      if (matches.length !== 1) continue;
      const actual = matches[0][field];
      if (
        typeof actual === "number"
          ? Math.abs(actual - claimed) >
            (field === "entry" || field === "exit" ? 1e-8 : 0.00500001)
          : actual !== claimed
      )
        differences.push({ field, claimed, actual: actual ?? null });
    }
    return {
      asset: c.asset,
      id: c.id,
      status:
        matches.length === 0
          ? "missing"
          : matches.length > 1
            ? "ambiguous"
            : differences.length
              ? "different"
              : "matched",
      differences,
    };
  });
  const accuracy = (key: "emaHit" | "flowHit") => ({
    hits: trades.filter((t) => t[key]).length,
    total: trades.filter((t) => t[key] != null).length,
  });
  const delays = trades
    .flatMap((t) => (t.latencyMs == null ? [] : [t.latencyMs]))
    .sort((a, b) => a - b);
  const mid = Math.floor(delays.length / 2);
  return {
    trades,
    checks,
    missed: missedSignals(agent),
    flow: accuracy("flowHit"),
    ema: accuracy("emaHit"),
    medianLatencyMs: delays.length
      ? (delays[mid] + delays[delays.length - 1 - mid]) / 2
      : null,
    estimated: trades.filter((t) => t.estimatedLatency && t.latencyMs != null)
      .length,
    previews: trades.filter((t) => t.preview).length,
    fees: trades.reduce((sum, t) => sum + t.fees, 0),
  };
}
