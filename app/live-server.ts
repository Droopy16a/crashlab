import { randomUUID } from "node:crypto";
import { initial, mark, applyPrint, type Account } from "./trades.ts";
import {
  executeLive,
  positionMarks,
  type Command,
  type Owners,
  type Activity,
  type Owner,
} from "./live.ts";
import {
  executionTape,
  tape,
  type Tape,
  type TradePrint,
} from "./market-cache.ts";
import { flowWindow } from "./market-signals.ts";
import { updateMarks } from "./market-scan.ts";
import { freshBook, reconcile } from "./liquidity.ts";
import { validAsset } from "./markets.ts";
import { configureFees, liveFees } from "./live-fees.ts";
import {
  entryFilled,
  recentContext,
  recordEvent,
  settlement,
} from "./journal.ts";

type Body = Record<string, unknown>;
type Rule = {
  key: string;
  agent: Owner;
  asset: string;
  id: number;
  event: "flow_reversal" | "price_move";
  threshold: number;
  persistenceSeconds: number;
  expires: number;
  since?: number;
  last?: number;
};
const manual = { id: "manual", name: "You" };
const freshAccount = (): Account => ({
  ...initial,
  execution: { ...initial.execution, ...liveFees() },
  books: {},
});
let account = freshAccount(),
  owners: Owners = {},
  session = randomUUID(),
  revision = 0;
const activities = new Map<string, Activity>();
const rules = new Map<string, Rule>();
const open = (asset: string) =>
  account.positions.some((p) => p.asset === asset);
export function announce(
  agent: string,
  assets: string[],
  action = "Scan",
  error?: string,
) {
  if (!assets.length) return;
  const at = Date.now();
  activities.delete(agent);
  activities.set(agent, {
    asset: assets[0],
    at,
    action,
    error,
    scan: action === "Scan" ? { id: agent, at, assets } : undefined,
  });
  if (activities.size > 64) activities.delete(activities.keys().next().value!);
  revision++;
}
export function view(since: unknown) {
  if (since === session + "." + revision) return null;
  const active = new Set(account.positions.map((p) => p.asset));
  const books = Object.fromEntries(
    Object.entries(account.books ?? {}).filter(([a]) => active.has(a)),
  );
  return {
    version: session + "." + revision,
    account: { ...account, books },
    owners,
    events: Object.fromEntries(activities),
    rules: [...rules.values()],
  };
}
export function configure(body: Body) {
  if (account.positions.length)
    throw Error(
      "Close positions and cancel pending orders before changing execution settings.",
    );
  if (body.reset === true) {
    account = freshAccount();
    owners = {};
    session = randomUUID();
    activities.clear();
    rules.clear();
  } else {
    const fees = configureFees(Number(body.feeBps), Number(body.makerFeeBps));
    account = { ...account, execution: { ...account.execution, ...fees } };
  }
  revision++;
  return view(null);
}
function updateProfit() {
  const quotes = Object.fromEntries(
    account.positions.map((p) => [
      p.asset,
      {
        price: account.marks[p.asset] ?? 0,
        updated: account.books?.[p.asset]?.received ?? null,
      },
    ]),
  );
  updateMarks(positionMarks(account, owners, quotes, Date.now()));
}
function commit(before: Account) {
  if (account === before) return;
  revision++;
  for (const p of account.positions) {
    const id = p.orderId ?? p.id,
      owner = owners[id];
    if (
      !owner ||
      !p.entry ||
      before.positions.some((q) => q.id === p.id && q.entry)
    )
      continue;
    entryFilled(owner.id, session, id, Date.now());
    if (p.orderId && p.orderId !== p.id) owners[p.id] = owner;
    if (before.positions.some((q) => q.id === id && !q.entry))
      announce(owner.id, [p.asset], p.side + " filled");
  }
  for (const trade of account.history.slice(before.history.length)) {
    const owner = owners[trade.orderId ?? trade.id];
    if (owner) {
      settlement(owner.id, session, trade);
      announce(owner.id, [trade.asset], trade.reason);
    }
  }
  for (const [key, r] of rules)
    if (
      !account.positions.some((p) => p.id === r.id && p.entry && !p.exitReason)
    )
      rules.delete(key);
  updateProfit();
}
function syncBook(asset: string, t: Tape) {
  const d = t.book,
    old = account.books?.[asset];
  if (!d || !freshBook({ ...d, source: d, active: true }, Date.now()))
    return false;
  if (old?.source !== d)
    account = {
      ...account,
      books: { ...account.books, [asset]: reconcile(old, d) },
    };
  return true;
}
function quote(t: Tape) {
  const last = t.last,
    bar = t.seconds.at(-1) ?? t.minutes.at(-1)!;
  return last && last.time >= bar.time
    ? { price: last.price, time: last.time }
    : { price: bar.close, time: bar.end };
}
function listen(asset: string, t: Tape) {
  t.pinned = () => open(asset);
  t.onTick = (print?: TradePrint) => {
    if (!open(asset) || !t.minutes.length) return;
    const before = account;
    if (!syncBook(asset, t)) return;
    const q = quote(t);
    if (print) account = applyPrint(account, asset, print);
    if (
      print ||
      account.positions.some(
        (p) => p.asset === asset && (!p.entry || p.exitReason),
      )
    )
      account = mark(
        { ...account, clock: Math.max(account.clock, q.time) },
        asset,
        q.price,
      );
    commit(before);
    checkRules(asset, t);
  };
}
let maintenance: ReturnType<typeof setInterval> | undefined;
function maintain() {
  if (maintenance || !account.positions.length) return;
  maintenance = setInterval(() => {
    if (!account.positions.length) {
      clearInterval(maintenance);
      maintenance = undefined;
      return;
    }
    for (const asset of new Set(account.positions.map((p) => p.asset))) {
      void tape(asset)
        .then((t) => {
          if (open(asset)) {
            listen(asset, t);
            t.onTick?.();
          }
        })
        .catch(() => {
          const book = account.books?.[asset];
          if (book?.active && !freshBook(book, Date.now())) {
            account = {
              ...account,
              books: { ...account.books, [asset]: { ...book, active: false } },
            };
            revision++;
          }
        });
    }
  }, 1000);
  maintenance.unref();
}
function checkRules(asset: string, t: Tape) {
  for (const [key, r] of rules) {
    if (r.asset !== asset) continue;
    if (r.expires <= Date.now()) {
      rules.delete(key);
      revision++;
      continue;
    }
    const p = account.positions.find((p) => p.id === r.id);
    if (!p?.entry || p.exitReason) continue;
    const flow = r.event === "flow_reversal";
    if (flow && t.seconds.length < 15) continue;
    const time = flow ? t.seconds.at(-1)!.end : quote(t).time;
    if (
      flow &&
      (t.seconds.length < 15 || time - t.seconds.at(-15)!.time !== 14999)
    )
      continue;
    if (time === r.last || Date.now() + t.offset - time > 3500) continue;
    if (r.last && time - r.last > 2500) r.since = undefined;
    r.last = time;
    const side = p.side === "Long" ? 1 : -1;
    const value = flow
      ? flowWindow(t.seconds, 15).buyShare
      : side * (quote(t).price / p.entry - 1) * 10000;
    const hit =
      value !== null &&
      (flow
        ? p.side === "Long"
          ? value <= r.threshold
          : value >= r.threshold
        : value <= -r.threshold);
    r.since = hit ? (r.since ?? time) : undefined;
    if (r.since === undefined || time - r.since < 1000 * r.persistenceSeconds)
      continue;
    rules.delete(key);
    revision++;
    recordEvent(r.agent.id, "condition_triggered", asset, {
      id: r.id,
      event: r.event,
      value,
    });
    execute(
      {
        key: randomUUID(),
        action: "close",
        asset,
        id: r.id,
        agent: r.agent,
        expires: Date.now() + 15000,
      },
      t,
      Date.now(),
    );
  }
}
export function conditional(body: Body, agent: Owner) {
  if (body.action === "list")
    return {
      rules: [...rules.values()].filter((r) => r.agent.id === agent.id),
    };
  if (body.action === "cancel") {
    const key = String(body.key),
      r = rules.get(key);
    if (!r || (agent.id !== "manual" && r.agent.id !== agent.id))
      throw Error("Unknown condition");
    rules.delete(key);
    revision++;
    recordEvent(r.agent.id, "condition_cancelled", r.asset, { key });
    return { cancelled: key };
  }
  const p = account.positions.find((p) => p.id === body.id);
  if (
    body.action !== "close_position" ||
    !p?.entry ||
    p.exitReason ||
    owners[p.orderId ?? p.id]?.id !== agent.id
  )
    throw Error("Choose your own filled position");
  const event = body.event;
  if (event !== "flow_reversal" && event !== "price_move")
    throw Error("Unsupported event");
  const threshold =
    body.threshold ??
    (event === "price_move" ? 10 : p.side === "Long" ? 0.35 : 0.65);
  const persistenceSeconds = body.persistenceSeconds ?? 0,
    ttl = body.ttlSeconds ?? 300;
  if (
    typeof threshold !== "number" ||
    !(threshold > 0 && threshold < (event === "price_move" ? 10000 : 1)) ||
    typeof persistenceSeconds !== "number" ||
    !Number.isInteger(persistenceSeconds) ||
    persistenceSeconds < 0 ||
    typeof ttl !== "number" ||
    !Number.isInteger(ttl) ||
    ttl <= persistenceSeconds ||
    ttl > 86400
  )
    throw Error("Invalid threshold, persistence or expiry");
  for (const [key, r] of rules)
    if (r.id === p.id && r.event === event) rules.delete(key);
  const rule: Rule = {
    key: randomUUID(),
    agent,
    id: p.id,
    asset: p.asset,
    event,
    threshold,
    persistenceSeconds,
    expires: Date.now() + ttl * 1000,
  };
  rules.set(rule.key, rule);
  revision++;
  recordEvent(agent.id, "condition_armed", p.asset, { ...rule });
  return rule;
}
function execute(command: Command, t: Tape | undefined, submittedAt: number) {
  const { agent, asset, action } = command;
  const before = account;
  const q = t ? quote(t) : { price: 0, time: Date.now() };
  if (t) {
    listen(asset, t);
    syncBook(asset, t);
  }
  const executedAt = Date.now();
  const out = executeLive(
    account,
    owners,
    command,
    q.price,
    executedAt,
    t ? Math.max(q.time, executedAt + t.offset) : q.time,
  );
  account = out.account;
  owners = out.owners;
  const r: Body = out.result;
  const entry = account.positions.find(
    (p) => (p.orderId ?? p.id) === r.orderId && p.entry,
  );
  const owner = r.orderId ? owners[Number(r.orderId)] : agent;
  if (owner && owner.id !== "manual") {
    const detail = { ...r };
    for (const k of ["positions", "recent", "asks", "bids", "raw"])
      delete detail[k];
    const prev = before.positions.find((p) => p.id === command.id);
    const replaced = action === "modify" && r.orderId && prev;
    recordEvent(
      owner.id,
      replaced ? prev.side.toLowerCase() : action,
      asset ?? "",
      {
        ...detail,
        submittedAt,
        executedAt,
        filledAt: entry ? executedAt : undefined,
        margin: command.margin ?? prev?.margin,
        leverage: command.leverage ?? prev?.leverage ?? 1,
        side: command.side,
        kind: command.kind ?? prev?.kind,
        previousId: replaced ? command.id : undefined,
        confidence: command.confidence,
        strategy: command.strategy,
        context: asset ? recentContext(owner.id, asset) : undefined,
        entry: entry?.entry ?? r.entry,
        entryFill: entry?.entryFill,
        impactBps: entry?.impactBps ?? r.impactBps,
        positionId: r.orderId ?? command.id,
      },
      r.orderId ? session + ":entry:" + r.orderId : command.key,
    );
    if (asset)
      announce(owner.id, [asset], action, r.error as string | undefined);
  }
  commit(before);
  maintain();
  return {
    ...r,
    submittedAt,
    executedAt,
    exchangeTime: q.time,
    feesSchedule: liveFees(),
    bid: t?.book?.bids[0][0],
    ask: t?.book?.asks[0][0],
  };
}
export async function dispatch(body: Body, agent: Owner = manual) {
  const submittedAt = Date.now(),
    current = session;
  const action = body.action as Command["action"];
  if (
    ![
      "long",
      "short",
      "close",
      "read",
      "watch",
      "cancel",
      "modify",
      "get_risk",
      "get_orderbook",
      "simulate_order",
    ].includes(action)
  )
    throw Error("Unknown live action");
  const { id, confidence, strategy } = body;
  if (
    (confidence !== undefined &&
      (typeof confidence !== "number" ||
        !(confidence >= 0 && confidence <= 1))) ||
    (strategy !== undefined &&
      (typeof strategy !== "string" || strategy.length > 64))
  )
    throw Error("Invalid optional metadata");
  const keyed = ["modify", "cancel", "close"].includes(action);
  const asset = keyed
    ? account.positions.find((p) => p.id === id)?.asset
    : body.asset;
  if (action !== "get_risk" && !validAsset(asset))
    throw Error("Supply an open position id or base asset");
  const c = {
    ...body,
    action,
    agent,
    asset: action === "get_risk" ? "" : asset,
    key: randomUUID(),
    expires: submittedAt + 25000,
  } as Command;
  const source =
    action === "get_risk" || action === "cancel"
      ? undefined
      : await executionTape(c.asset);
  if (session !== current) throw Error("Live account changed");
  return execute(c, source, submittedAt);
}
