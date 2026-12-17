import { browserOnly, browserLive } from "./browser-live";
import { listen } from "./hyperliquid-stream";
import { useEffect, useState, useRef } from "react";
import { liveMarkers, type Owners, type Activity } from "./live";
import type { Account } from "./trades";
import type { Client } from "./agent-monitor";
export type LiveRule = {
  key: string;
  id: number;
  event: string;
  threshold: number;
  persistenceSeconds: number;
  expires: number;
};
export type Send = (body: Record<string, unknown>) => void;
export type Collaboration = {
  focus?: Client;
  follow: (client?: Client) => void;
  publish: (events: Record<string, Activity>) => void;
  markers: (frame: {
    agent: string;
    asset: string;
    points: ReturnType<typeof liveMarkers>;
  }) => void;
  status: (message: string) => void;
};
export function useLiveAgents(
  room: Collaboration | undefined,
  account: Account,
  asset: string,
  setAccount: (a: Account) => void,
) {
  const [owners, assign] = useState<Owners>({});
  const [events, record] = useState<Record<string, Activity>>({});
  const [rules, update] = useState<LiveRule[]>([]);
  const [notice, notify] = useState("");
  const [busy, working] = useState(false);
  const browser = useRef<ReturnType<typeof browserLive> | undefined>(undefined);
  const [hosted, setHosted] = useState(false);
  const markets = [
    ...new Set([asset, ...account.positions.map((p) => p.asset)]),
  ]
    .sort()
    .join(",");
  const locked = useRef(false);
  const status = room?.status;
  const selected = useRef(asset);
  useEffect(() => {
    selected.current = asset;
  }, [asset]);
  async function send(body: Record<string, unknown>) {
    if (browser.current) return browser.current.send(body);
    if (locked.current) return;
    locked.current = true;
    working(true);
    notify("Submitting…");
    try {
      const res = await fetch("/api/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "manual", ...body }),
        signal: AbortSignal.timeout(30000),
      });
      const data = await res.json();
      notify(
        data.error ??
          data.status ??
          (body.op === "execution_settings"
            ? "Execution settings updated"
            : "Done"),
      );
    } catch {
      notify("Response lost · check positions before retrying");
    } finally {
      locked.current = false;
      working(false);
    }
  }
  useEffect(() => {
    if (!status) return;
    if (browserOnly(location.hostname)) {
      let store: Storage | undefined;
      try {
        store = window.sessionStorage;
      } catch {
        queueMicrotask(() =>
          notify("Session storage unavailable · changes are temporary"),
        );
      }
      const engine = browserLive(setAccount, notify, store);
      browser.current = engine;
      queueMicrotask(() => {
        if (browser.current === engine) {
          setHosted(true);
          setAccount(engine.account);
        }
      });
      window.addEventListener("pagehide", engine.persist);
      return () => {
        engine.persist();
        window.removeEventListener("pagehide", engine.persist);
        browser.current = undefined;
      };
    }
    const ctrl = new AbortController();
    let timer: number,
      version: string | undefined,
      prepared: string | undefined;
    async function sync() {
      try {
        const prepare =
          selected.current === prepared ? undefined : selected.current;
        const res = await fetch("/api/live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ op: "sync", version, prepare }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(5000)]),
        });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (ctrl.signal.aborted) return;
        if (prepare) prepared = prepare;
        status?.("");
        if (data) {
          version = data.version;
          setAccount(data.account);
          assign(data.owners);
          update(data.rules);
          record((prev) => {
            const next: Record<string, Activity> = data.events;
            for (const [id, e] of Object.entries(next))
              if (prev[id]?.at === e.at) next[id] = prev[id];
            return next;
          });
        }
      } catch {
        if (!ctrl.signal.aborted) status?.("Live account unavailable");
      }
      if (!ctrl.signal.aborted) timer = window.setTimeout(sync, 350);
    }
    void sync();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [status, setAccount]);
  useEffect(() => {
    const engine = browser.current;
    if (!engine || !hosted) return;
    const off = markets
      .split(",")
      .map((symbol) => listen(symbol, (frame) => engine.frame(symbol, frame)));
    return () => off.forEach((stop) => stop());
  }, [markets, hosted]);
  const publish = room?.publish,
    markers = room?.markers,
    id = room?.focus?.id;
  useEffect(() => {
    publish?.(events);
  }, [publish, events]);
  useEffect(() => {
    if (id)
      markers?.({
        agent: id,
        asset,
        points: liveMarkers(account, owners, id, asset),
      });
  }, [account, owners, id, asset, markers]);
  return { hosted, owners, send, rules, notice, notify, busy };
}
