import { useEffect, useState, useRef } from "react";
import {
  executeLive,
  liveMarkers,
  type Command,
  type Owners,
  type Activity,
} from "./live";
import type { Account } from "./trades";
import type { Quotes } from "./positions";
import type { Client } from "./agent-monitor";

export type Collaboration = {
  focus?: Client;
  follow: (client?: Client) => void;
  publish: (events: Record<string, Activity>) => void;
  markers: (points: ReturnType<typeof liveMarkers>) => void;
  status: (message: string) => void;
};
export function useLiveAgents(
  room: Collaboration | undefined,
  account: Account,
  asset: string,
  quotes: Quotes,
  setAccount: (a: Account) => void,
) {
  const [owners, assign] = useState<Owners>({});
  const [events, record] = useState<Record<string, Activity>>({});
  const [command, receive] = useState<Command>();
  const [now, tick] = useState(0);
  const [ack, reply] = useState<{ key: string; result: unknown }>();
  const outgoing = useRef<typeof ack>(undefined);
  const waiting = useRef(false);
  const status = room?.status;
  useEffect(() => {
    if (!status) return;
    const tab = crypto.randomUUID();
    let stopped = false,
      timer: number;
    async function poll() {
      try {
        const sent = outgoing.current;
        const res = await fetch("/api/live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ op: "poll", tab, ack: sent }),
          signal: AbortSignal.timeout(5000),
        });
        const data = await res.json();
        if (stopped) return;
        status?.(res.ok ? "" : data.error);
        if (res.ok) {
          if (outgoing.current === sent) outgoing.current = undefined;
          if (data) {
            waiting.current = true;
            receive(data);
          }
          if (waiting.current) tick(Date.now());
        }
      } catch {
        if (!stopped) status?.("Live agents unavailable");
      }
      if (!stopped) timer = window.setTimeout(poll, 750);
    }

    timer = window.setTimeout(poll, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [status]);
  useEffect(() => {
    outgoing.current = ack;
    if (ack) waiting.current = false;
  }, [ack]);
  const target =
    command?.action === "close"
      ? account.positions.find((p) => p.id === command.id)?.asset
      : command?.asset;
  if (command) {
    const quote = target ? quotes[target] : undefined;
    const fresh =
      (!account.books ||
        command.action === "read" ||
        command.action === "watch" ||
        !target ||
        account.books[target]?.active) &&
      quote?.updated &&
      Math.abs(now - quote.updated) < 30000;
    if (fresh || !target || now >= command.expires - 1000) {
      const result = executeLive(
        account,
        owners,
        command,
        fresh ? quote.price : 0,
        Math.max(now, (target && account.books?.[target]?.received) || 0),
        quote?.exchangeTime,
      );
      setAccount(result.account);
      assign(result.owners);
      if (target)
        record({
          ...events,
          [command.agent.id]: {
            asset: target,
            action: command.action,
            error: "error" in result.result ? result.result.error : undefined,
          },
        });
      reply({
        key: command.key,
        result: {
          ...result.result,
          ...(fresh
            ? {
                bid: quote.bid,
                ask: quote.ask,
                exchangeTime: quote.exchangeTime,
              }
            : {}),
        },
      });
      receive(undefined);
    }
  }
  const publish = room?.publish,
    markers = room?.markers,
    id = room?.focus?.id;
  useEffect(() => {
    publish?.(events);
  }, [publish, events]);
  useEffect(() => {
    if (id) markers?.(liveMarkers(account, owners, id, asset));
  }, [account, owners, id, asset, markers]);
  return { owners, target };
}
