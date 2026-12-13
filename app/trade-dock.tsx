import { useExitValue } from "./use-exit-value";
import { useEffect, useState, type ReactNode } from "react";
import { IconTrendingUp, IconTrendingDown, IconX } from "@tabler/icons-react";
import Lab from "./lab";
import type { LabState } from "./session";
import { start, quoteText, priceText, type Asset } from "./market";
import { useBinance } from "./use-binance";
import {
  initial,
  advanceTrades,
  advanceTicks,
  tickAccount,
  type ReplayPrices,
  mark,
  available,
  place,
  validate,
  executionAt,
  executionPrice,
  createAccount,
  type ExecutionSettings,
  liquidation,
  type Order,
} from "./trades";
import "./trade.css";
import Positions, { type Quotes } from "./positions";

type Side = Order["side"];
type Props = {
  suspended?: boolean;
  lab: LabState;
  asset: Asset;
  price?: number;
  updated?: number;
  replay?: { clock: number; prices: ReplayPrices };
  children: ReactNode;
};
const money = (n: number) => (Number.isFinite(n) ? priceText(n) : "—");

function BackgroundFeed({
  asset,
  update,
}: {
  asset: Asset;
  update: React.Dispatch<React.SetStateAction<Quotes>>;
}) {
  const { feed, failed } = useBinance(asset, 1, true);
  useEffect(() => {
    if (!failed && feed)
      update((previous) => ({
        ...previous,
        [asset]: { price: feed.bars.at(-1)!.close, updated: feed.updated },
      }));
    return () =>
      update((previous) => {
        if (!previous[asset]) return previous;
        const next = { ...previous };
        delete next[asset];
        return next;
      });
  }, [asset, feed, failed, update]);
  return null;
}

export default function TradeDock({
  asset,
  price,
  updated,
  children,
  suspended,
  replay,
  lab,
}: Props) {
  const [account, setAccount] = useState(
    () =>
      lab.restored ??
      (lab.run?.dataset.tape
        ? tickAccount(lab.run.dataset.tape, lab.run.capital, lab.run.execution)
        : lab.run
          ? createAccount(
              lab.run.capital,
              lab.run.scenario.source === "historical" ? "USDT" : "USD",
              lab.run.execution,
              start,
            )
          : initial),
  );
  const [processed, setProcessed] = useState(replay?.clock);
  const currency = account.currency;
  const [panel, setPanel] = useState<Side | null>(null);
  const ticket = useExitValue(panel);
  const [expanded, expand] = useState(false);
  const [background, update] = useState<Quotes>({});
  const symbols = replay
    ? []
    : [...new Set(account.positions.map((p) => p.asset))].filter(
        (a) => a !== asset,
      );
  const quotes: Quotes = Object.fromEntries(
    symbols.map((a) => [a, background[a]]),
  );
  let next = account;
  if (lab.run?.dataset.tape && lab.view.cursor) {
    quotes[asset] = price ? { price, updated: null } : undefined;
    next = advanceTicks(account, lab.run.dataset.tape, lab.view.cursor);
  } else if (replay) {
    for (const symbol of Object.keys(replay.prices))
      quotes[symbol] = {
        price: replay.prices[symbol][lab.visible - 1].close,
        updated: null,
      };
    if (processed !== replay.clock) {
      next = advanceTrades(
        account,
        replay.prices,
        processed ?? replay.clock,
        replay.clock,
      );
      setProcessed(replay.clock);
    }
  } else {
    quotes[asset] = price && updated ? { price, updated } : undefined;
    for (const symbol of Object.keys(quotes)) {
      const quote = quotes[symbol];
      if (quote?.updated) {
        if (quote.updated > next.clock)
          next = { ...next, clock: quote.updated };
        next = mark(next, symbol, quote.price);
      }
    }
  }
  if (next !== account) setAccount(next);
  const fresh = () =>
    !!replay || (!!updated && Math.abs(Date.now() - updated) < 30000);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setPanel(null);
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);

  function trigger(side: Side) {
    const Icon = side === "Long" ? IconTrendingUp : IconTrendingDown;
    return (
      <button
        className={"glass trade-action " + side}
        aria-expanded={panel === side}
        onClick={() => {
          setPanel(panel === side ? null : side);
          if (window.innerWidth <= 1000) expand(false);
        }}
      >
        <Icon />
        {side}
      </button>
    );
  }
  if (suspended) return null;
  return (
    <>
      {symbols.map((symbol) => (
        <BackgroundFeed key={symbol} asset={symbol} update={update} />
      ))}
      {lab.page && <Lab lab={lab} account={account} quotes={quotes} />}
      <Positions
        blocked={
          lab.blocked ||
          (!!lab.run?.dataset.tape &&
            lab.view.cursor?.us === lab.run.dataset.tape.to)
        }
        account={account}
        setAccount={setAccount}
        expanded={expanded}
        expand={(value) => {
          expand(value);
          if (value) setPanel(null);
        }}
        quotes={quotes}
      />
      <footer>
        <div className="trade-dock">
          {trigger("Long")}
          {children}
          {trigger("Short")}
          {account.result && !panel && (
            <button
              className="glass receipt"
              onClick={() => setAccount((a) => ({ ...a, result: undefined }))}
            >
              {account.result}
              <IconX />
            </button>
          )}
          {ticket && (
            <div
              key={ticket}
              inert={!panel}
              role="dialog"
              aria-label="Simulated trade"
              className={"glass ticket " + ticket}
            >
              <div className="ticket-row">
                <h2>
                  {ticket} {asset}/{currency}
                </h2>
                <span>Simulated</span>
                <button
                  aria-label="Dismiss ticket"
                  onClick={() => setPanel(null)}
                >
                  <IconX />
                </button>
              </div>
              <Ticket
                key={asset + ticket}
                asset={asset}
                price={lab.blocked ? 0 : (price ?? 0)}
                settings={executionAt(account)}
                ended={
                  !!lab.run &&
                  lab.view.clock >= start + lab.run.scenario.duration
                }
                side={ticket}
                currency={currency}
                balance={available(account)}
                submit={(order) => {
                  if (!panel || !price || !fresh()) return false;
                  setAccount((a) => place(a, order, price));
                  setPanel(null);
                  expand(true);
                  return true;
                }}
              />{" "}
            </div>
          )}
        </div>
      </footer>
    </>
  );
}

function Ticket({
  asset,
  side,
  price,
  currency,
  balance,
  submit,
  settings,
  ended,
}: {
  asset: Asset;
  side: Side;
  price: number;
  currency: string;
  balance: number;
  settings: ExecutionSettings;
  ended: boolean;
  submit: (order: Order) => boolean;
}) {
  const [kind, setKind] = useState<Order["kind"]>("Market");
  const [margin, size] = useState("100");
  const [leverage, lever] = useState(1);
  const [entry, setEntry] = useState("");
  const [sl, stop] = useState("");
  const [tp, take] = useState("");
  const [stale, warn] = useState(false);
  const target = kind === "Market" ? price : Number(entry);
  const order = {
    asset,
    side,
    kind,
    margin: Number(margin),
    leverage,
    target,
    sl: sl ? Number(sl) : undefined,
    tp: tp ? Number(tp) : undefined,
  };
  const error = ended
    ? "Replay complete. Restart to place orders."
    : validate(order, price, balance, settings);
  const estimated =
    kind === "Limit"
      ? target
      : executionPrice(target, side === "Long" ? 1 : -1, settings);
  const notional = Number(margin) * leverage;
  function field(label: string, value: string, set: (v: string) => void) {
    return (
      <label>
        {label}
        <input
          type="number"
          step="any"
          min="0"
          inputMode="decimal"
          placeholder="Optional"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!error) warn(!submit(order));
      }}
    >
      <div className="picks">
        {(["Market", "Limit", "Stop"] as const).map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setEntry(String(price));
            }}
          >
            {k}
          </button>
        ))}
      </div>
      <div className="ticket-row">
        Available
        <strong>
          {money(balance)} {currency}
        </strong>
      </div>
      <div className="pair">
        {field("Margin (" + currency + ")", margin, size)}
        {kind === "Market" ? (
          <label>
            Market price<output>{price ? quoteText(price) : "Offline"}</output>
          </label>
        ) : (
          field(kind + " price", entry, setEntry)
        )}
      </div>
      <div className="picks">
        {[10, 25, 50, 75, 100].map((n) => (
          <button
            type="button"
            key={n}
            onClick={() => size((Math.floor(balance * n) / 100).toFixed(2))}
          >
            {n}%
          </button>
        ))}
      </div>
      <label>
        <div className="ticket-row">
          Isolated leverage<strong>{leverage}×</strong>
        </div>
        <input
          aria-label="Leverage"
          type="range"
          min="1"
          max={settings.maxLeverage}
          value={leverage}
          onChange={(e) => lever(+e.target.value)}
        />
      </label>
      <div className="pair">
        {field("Take profit", tp, take)}
        {field("Stop loss", sl, stop)}
      </div>
      <div className="ticket-row">
        Position size
        <strong>
          {money(notional)} {currency}
        </strong>
      </div>
      <div className="ticket-row">
        Est. entry fee
        <strong>
          {money((notional * settings.feeBps) / 10000)} {currency}
        </strong>
      </div>
      <div className="ticket-row">
        Est. liquidation
        <strong>
          {target > 0
            ? quoteText(liquidation(order, estimated, settings))
            : "—"}
        </strong>
      </div>
      {(error || stale) && (
        <div role="alert">
          {error || "Quote expired. Retry after the next update."}
        </div>
      )}
      <button className="confirm" disabled={!!error}>
        Confirm {side} · {kind}
      </button>
    </form>
  );
}
