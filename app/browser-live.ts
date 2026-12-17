import { advanceLive, type Frame } from "./hyperliquid-stream.ts";
import { executeLive, type Command } from "./live.ts";
import { initial, type Account } from "./trades.ts";
import { validAsset } from "./markets.ts";

export function browserOnly(hostname: string) {
  return !["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}
type Store = Pick<Storage, "getItem" | "setItem">;
const key = "safewreck.live.v1";
function fresh(): Account {
  return {
    ...initial,
    books: {},
    execution: { ...initial.execution, makerFeeBps: 2 },
  };
}
function restore(store?: Store) {
  try {
    const value = JSON.parse(store?.getItem(key) ?? "null");
    if (
      value &&
      value.currency === initial.currency &&
      Array.isArray(value.positions) &&
      value.positions.every((p: { asset: string }) => validAsset(p.asset)) &&
      Number.isFinite(value.balance) &&
      Number.isFinite(value.execution.feeBps) &&
      Array.isArray(value.history) &&
      Number.isSafeInteger(value.nextId)
    )
      return { ...value, books: {}, lastPrint: {} } as Account;
  } catch {
    /* Storage access can be disabled. */
  }
  return fresh();
}
// Never restore market depth, trade IDs or stale prices as executable data.
export function browserLive(
  set: (a: Account) => void,
  notice: (message: string) => void,
  store?: Store,
) {
  let account = restore(store),
    storage = store;
  const frames = new Map<string, Frame>();
  const started = Date.now();
  function persist() {
    if (!storage) return;
    try {
      storage.setItem(
        key,
        JSON.stringify({ ...account, books: undefined, lastPrint: undefined }),
      );
    } catch {
      storage = undefined;
      notice("Session storage unavailable · changes are temporary");
    }
  }
  function update(next: Account, force = false) {
    if (account === next && !force) return;
    const save =
      force ||
      next.positions !== account.positions ||
      next.history !== account.history;
    account = next;
    if (save) persist();
    set(account);
  }
  return {
    get account() {
      return account;
    },
    frame(asset: string, frame: Frame) {
      frames.set(asset, frame);
      const next = advanceLive(
        account,
        asset,
        { ...frame, prints: frame.prints.filter((p) => p.time >= started) },
        Date.now(),
      );
      if (next.result && next.result !== account.result) notice(next.result);
      update(next);
    },
    send(body: Record<string, unknown>) {
      if (body.op === "execution_settings") {
        if (account.positions.length)
          return notice(
            "Close positions and cancel pending orders before changing execution settings.",
          );
        if (body.reset === true) {
          update(
            { ...fresh(), execution: account.execution, books: account.books },
            true,
          );
          return notice("Simulated account reset");
        }
        const feeBps = Number(body.feeBps),
          makerFeeBps = Number(body.makerFeeBps);
        if (
          ![feeBps, makerFeeBps].every(
            (x) => Number.isFinite(x) && x >= 0 && x <= 100,
          )
        )
          return notice("Choose fees between 0 and 100 bps.");
        update(
          {
            ...account,
            execution: { ...account.execution, feeBps, makerFeeBps },
          },
          true,
        );
        return notice("Execution settings updated");
      }
      const asset =
        account.positions.find((p) => p.id === body.id)?.asset ?? body.asset;
      if (!validAsset(asset))
        return notice("This position is no longer available");
      const f = frames.get(asset),
        now = Date.now();
      const quote =
        f &&
        !f.failed &&
        f.last &&
        Math.abs(now + f.offset - f.last.time) < 30000
          ? f.last
          : undefined;
      const command = {
        ...body,
        asset,
        key: String(now),
        agent: { name: "You", id: "manual" },
        expires: now + 1000,
      } as Command;
      const out = executeLive(
        account,
        {},
        command,
        quote?.price ?? 0,
        now,
        now + (f?.offset ?? 0),
      );
      update(out.account, true);
      notice(
        "error" in out.result
          ? out.result.error
          : "status" in out.result && out.result.status
            ? out.result.status
            : "Done",
      );
    },
    persist,
  };
}
