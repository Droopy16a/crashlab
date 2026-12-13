import type { Drawing } from "./chart";
import { start, type Asset } from "./market";
import { defaults, synthetic, type Scenario, type Dataset } from "./scenarios";
import { engineVersion, type Execution, type Account } from "./trades";

export type Setup = {
  scenario: Scenario;
  stress?: number;
  capital: number;
  execution: Partial<Execution>;
  objective: number;
  asset: Asset;
};
export type Run = Setup & { dataset: Dataset };
export type View = {
  cursor?: import("./ticks").Cursor;
  clock: number;
  asset: Asset;
  interval: number;
  speed: number;
  drawings: Drawing[];
};
export type Snapshot = View & { run: Run; account: Account; version: string };
export type LabPage =
  "CrashLab" | "Sessions" | "Agent Lab" | "Portfolio" | "Depth";
export type LabState = {
  watch: (agent: import("./agent-monitor").Client) => void;
  page: LabPage | null;
  requestedAsset?: Asset;
  show: (page: LabPage | null) => void;
  run?: Run;
  load: (run: Run, saved?: Snapshot) => void;
  view: View;
  restored?: Account;
  visible: number;
  blocked: boolean;
};
export function defaultRun(): Run {
  return {
    scenario: defaults,
    capital: 10000,
    asset: "BTC",
    execution: {
      feeBps: 5,
      spreadBps: 2,
      slippageBps: 1,
      depth: 100000,
      seed: defaults.seed,
    },
    objective: 5,
    dataset: synthetic(defaults),
  };
}
export function sourceLabel(run?: Run) {
  if (!run) return "Binance Spot";
  if (run.dataset.tape) return "Ticks";
  const s = run.scenario;
  return s.source === "synthetic"
    ? "Synthetic"
    : s.event === "none"
      ? "Historical"
      : "Modified history";
}
export const at = (run: Run, minute: number) =>
  new Date(run.dataset.epoch + minute * 60000);
export function exportFile(name: string, data: unknown) {
  const csv = typeof data === "string";
  const url = URL.createObjectURL(
    new Blob([csv ? data : JSON.stringify(data, null, 2)], {
      type: csv ? "text/csv" : "application/json",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "MarketCrashLab-" + name + (csv ? ".csv" : ".json");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Store the exact candle set, including historical data, for offline restores.
async function sessions<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("MarketCrashLab", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("sessions");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("sessions", mode);
      const op = request(tx.objectStore("sessions"));
      tx.oncomplete = () => resolve(op.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export const listRuns = () =>
  sessions("readonly", (s) => s.getAllKeys()).then((keys) =>
    keys.map(String).reverse(),
  );
export function saveRun(snapshot: Snapshot, name: string) {
  const key = new Date().toISOString() + " · " + name.trim();
  return sessions("readwrite", (s) => s.add(snapshot, key));
}
export async function restoreRun(key: string): Promise<Snapshot> {
  const saved: Snapshot = await sessions("readonly", (s) => s.get(key));
  if (
    !saved ||
    saved.version !== engineVersion ||
    saved.clock < start ||
    saved.clock > start + saved.run.scenario.duration ||
    (saved.run.dataset.tape
      ? !saved.cursor ||
        saved.cursor.index !== saved.account.tick?.index ||
        saved.cursor.us !== saved.account.clock
      : saved.clock !== saved.account.clock)
  )
    throw Error("Incompatible checkpoint. Start a new session.");
  return saved;
}
