import { useExitValue } from "./use-exit-value";
import { useEffect, useState, type ReactNode } from "react";
import { IconTrendingUp, IconTrendingDown, IconX } from "@tabler/icons-react";
import { assets, priceText, type Asset } from "./market";
import { useBinance } from "./use-binance";
import {
  initial,
  advanceTrades,
  type ReplayPrices,
  mark,
  available,
  place,
  validate,
  fee,
  liquidation,
  type Order,
} from "./trades";
import "./trade.css";
import Positions, { type Quotes } from "./positions";

type Side = Order["side"];
type Props = {
  asset: Asset;
  price?: number;
  updated?: number;
  replay?: { clock: number; prices: ReplayPrices };
  children: ReactNode;
};
const money = (n: number) => (Number.isFinite(n) ? priceText(n) : "—");

function useBackground(asset: Asset, enabled: boolean) {
  const { feed, failed } = useBinance(asset, 1, enabled);
  if (enabled && feed && !failed)
    return { price: feed.bars.at(-1)!.close, updated: feed.updated };
}

export default function TradeDock({
  asset,
  price,
  updated,
  children,
  replay,
}: Props) {
  const [account, setAccount] = useState(() =>
    replay ? { ...initial, currency: "USD" as const } : initial,
  );
  const [processed, setProcessed] = useState(replay?.clock);
  const currency = account.currency;
  const [panel, setPanel] = useState<Side | null>(null);
  const ticket = useExitValue(panel);
  const [expanded, expand] = useState(false);
  const needs = (symbol: Asset) =>
    !replay &&
    symbol !== asset &&
    account.positions.some((p) => p.asset === symbol);
  const quotes: Quotes = {
    BTC: useBackground("BTC", needs("BTC")),
    ETH: useBackground("ETH", needs("ETH")),
    SOL: useBackground("SOL", needs("SOL")),
  };
  let next = account;
  if (replay) {
    for (const symbol of assets)
      quotes[symbol] = {
        price: replay.prices[symbol][replay.clock - 1].close,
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
    for (const symbol of assets) {
      const quote = quotes[symbol];
      if (quote) next = mark(next, symbol, quote.price);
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
  return (
    <>
      <Positions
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
                {/* <span>Simulated</span> */}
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
                price={price ?? 0}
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
              {/* <p>Session only · Sampled prices · 0.05% per fill</p> */}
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
}: {
  asset: Asset;
  side: Side;
  price: number;
  currency: string;
  balance: number;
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
  const error = validate(order, price, balance);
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
              setEntry(price.toFixed(2));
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
            Market price<output>{price ? money(price) : "Offline"}</output>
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
          max="20"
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
          {money(notional * fee)} {currency}
        </strong>
      </div>
      <div className="ticket-row">
        Est. liquidation
        <strong>{target > 0 ? money(liquidation(order, target)) : "—"}</strong>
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
