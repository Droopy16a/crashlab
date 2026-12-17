import { createPortal } from "react-dom";
import type { Send } from "./use-live-agents";
import { reconcile, freshBook, sweep, type Liquidity } from "./liquidity";
import { useLiveAgents, type Collaboration } from "./use-live-agents";
import { useExitValue } from "./use-exit-value";
import { useEffect, useState, type ReactNode } from "react";
import { IconTrendingUp, IconTrendingDown, IconX } from "@tabler/icons-react";
import Lab from "./lab";
import type { LabState } from "./session";
import { start, quoteText, priceText, type Asset } from "./market";
import { listen } from "./hyperliquid-stream";
import {
  initial,
  advanceTrades,
  advanceTicks,
  tickAccount,
  type ReplayPrices,
  type Account,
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
  feeSlot?: HTMLDivElement | null;
  room?: Collaboration;
  suspended?: boolean;
  lab: LabState;
  asset: Asset;
  price?: number;
  updated?: number;
  replay?: { clock: number; prices: ReplayPrices };
  children:
    | ReactNode
    | ((account: Account, owners: import("./live").Owners) => ReactNode);
};
const money = (n: number) => (Number.isFinite(n) ? priceText(n) : "—");

function LiveFeed({
  asset,
  update,
}: {
  asset: string;
  update: React.Dispatch<React.SetStateAction<Quotes>>;
}) {
  useEffect(() => {
    let depth: import("./liquidity").Depth | undefined;
    let last = -1,
      blocked = false;
    const off = listen(asset, (frame) => {
      const { failed } = frame;

      if (
        last === frame.last?.id &&
        blocked === failed &&
        depth === frame.book?.depth
      )
        return;
      depth = frame.book?.depth;
      last = frame.last?.id ?? -1;
      blocked = failed;
      const quote =
        frame.last && !failed
          ? {
              depth: frame.book?.depth,
              price: frame.last.price,
              updated: frame.last.time - frame.offset,
              exchangeTime: frame.last.time,
              bid: frame.book?.bid ?? frame.book?.bids[0][0],
              ask: frame.book?.ask ?? frame.book?.asks[0][0],
            }
          : undefined;
      update((prev) => ({ ...prev, [asset]: quote }));
    });
    return () => {
      off();
      update((prev) => {
        const next = { ...prev };
        delete next[asset];
        return next;
      });
    };
  }, [asset, update]);
  return null;
}
export default function TradeDock({
  asset,
  price,
  updated,
  children,
  room,
  feeSlot,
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
          : { ...initial, books: {} }),
  );
  const [processed, setProcessed] = useState(replay?.clock);
  const currency = account.currency === "USDT" ? "USDC" : account.currency;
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
    quotes[asset] = background[asset];
  }
  if (next !== account) setAccount(next);
  const { hosted, owners, send, rules, notice, notify, busy } = useLiveAgents(
    room,
    next,
    asset,
    setAccount,
  );
  const depth = background[asset]?.depth;
  const old = account.books?.[asset];
  const book =
    depth && (!old || depth.id > old.id) ? reconcile(old, depth) : old;
  const [following, follow] = useState<string>();
  if (following !== room?.focus?.id) {
    follow(room?.focus?.id);
    if (room?.focus) {
      expand(true);
      setPanel(null);
    }
  }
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
      {room &&
        feeSlot &&
        createPortal(
          <FeeSettings
            key={account.execution.feeBps + "-" + account.execution.makerFeeBps}
            account={account}
            send={send}
            blocked={busy}
          />,
          feeSlot,
        )}
      {(replay ? [] : [asset, ...symbols]).map((symbol) => (
        <LiveFeed key={symbol} asset={symbol} update={update} />
      ))}
      {lab.page && <Lab lab={lab} account={account} quotes={quotes} />}
      <Positions
        send={room ? send : undefined}
        rules={rules}
        owners={room && !hosted ? owners : undefined}
        focus={room?.focus?.id}
        blocked={
          busy ||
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
          {typeof children === "function"
            ? children(
                book
                  ? { ...account, books: { ...account.books, [asset]: book } }
                  : account,
                owners,
              )
            : children}
          {trigger("Short")}
          {(room ? notice : account.result) && !panel && (
            <button
              className="glass receipt"
              onClick={() =>
                room
                  ? notify("")
                  : setAccount((a) => ({ ...a, result: undefined }))
              }
            >
              {room ? notice : account.result}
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
                live={!replay}
                book={book}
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
                  if (
                    busy ||
                    !panel ||
                    !price ||
                    !fresh() ||
                    (!replay &&
                      (!quotes[asset] || !freshBook(book, Date.now())))
                  )
                    return false;
                  if (room)
                    send({ ...order, action: order.side.toLowerCase() });
                  else
                    setAccount((a) =>
                      place(a, order, quotes[asset]?.price ?? price),
                    );
                  if (room?.focus) room.follow(undefined);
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
  live,
  book,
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
  live: boolean;
  book?: Liquidity;
  submit: (order: Order) => boolean;
}) {
  const [kind, setKind] = useState<Order["kind"]>("Market");
  const [policy, setPolicy] = useState<"GTC" | "IOC" | "FOK" | "Post-only">(
    "GTC",
  );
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
    ...(live && kind === "Limit"
      ? {
          postOnly: policy === "Post-only",
          timeInForce: policy === "Post-only" ? ("GTC" as const) : policy,
        }
      : {}),
    margin: Number(margin),
    leverage,
    target,
    sl: sl ? Number(sl) : undefined,
    tp: tp ? Number(tp) : undefined,
  };
  const preview =
    live && kind === "Market"
      ? sweep(book, side === "Long", order.margin * leverage)
      : undefined;
  const error =
    live && !book?.active
      ? "Waiting for fresh depth"
      : preview && !preview.quantity && order.margin > 0
        ? "No visible liquidity"
        : ended
          ? "Replay complete. Restart to place orders."
          : validate(order, price, balance, settings, live);
  const estimated =
    preview?.average ||
    (kind === "Limit"
      ? target
      : executionPrice(target, side === "Long" ? 1 : -1, settings));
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
      {live && kind === "Limit" && (
        <>
          <div className="picks policy">
            {(["GTC", "Post-only", "IOC", "FOK"] as const).map((x) => (
              <button
                type="button"
                key={x}
                aria-pressed={x === policy}
                onClick={() => setPolicy(x)}
              >
                {x}
              </button>
            ))}
          </div>
          <div className="policy-hint">
            {
              {
                GTC: "Rest unfilled size until cancelled.",
                "Post-only": "Join the queue or reject if marketable.",
                IOC: "Fill immediately and cancel remaining size.",
                FOK: "Fill the entire order immediately or cancel.",
              }[policy]
            }
          </div>
        </>
      )}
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
        {live && kind === "Limit"
          ? "Entry fee · maker / taker"
          : "Est. entry fee"}
        <strong>
          {live &&
            kind === "Limit" &&
            money(
              (notional * (settings.makerFeeBps ?? settings.feeBps)) / 10000,
            ) + " / "}
          {money(((preview?.cost ?? notional) * settings.feeBps) / 10000)}{" "}
          {currency}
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
      {preview && preview.quantity > 0 && (
        <>
          <div className="ticket-row">
            Est. avg. fill<strong>{quoteText(preview.average)}</strong>
          </div>
          <div className="ticket-row">
            Depth impact<strong>{preview.impact.toFixed(2)} bps</strong>
          </div>
          {preview.cost < notional - 1e-8 && (
            <div role="status">
              Only {money(preview.cost)} USDC visible · unfilled remainder
              cancels
            </div>
          )}
        </>
      )}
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
function FeeSettings({
  account,
  send,
  blocked,
}: {
  account: Account;
  send: Send;
  blocked: boolean;
}) {
  const [maker, setMaker] = useState(
    String(account.execution.makerFeeBps ?? 2),
  );
  const [taker, setTaker] = useState(String(account.execution.feeBps));
  const disabled = blocked || !!account.positions.length;
  return (
    <form
      className="fee-settings"
      onSubmit={(e) => {
        e.preventDefault();
        send({
          op: "execution_settings",
          feeBps: +taker,
          makerFeeBps: +maker,
        });
      }}
    >
      <div className="exit-fields">
        {["Maker", "Taker"].map((name, i) => (
          <label key={name}>
            {name} · bps
            <input
              disabled={disabled}
              required
              type="number"
              min={0}
              max={100}
              step="any"
              value={i ? taker : maker}
              onChange={(e) => (i ? setTaker : setMaker)(e.target.value)}
            />
          </label>
        ))}
      </div>
      {account.positions.length > 0 ? (
        <p>Close positions and cancel pending orders to change fees.</p>
      ) : (
        <button
          disabled={
            disabled ||
            (+maker === account.execution.makerFeeBps &&
              +taker === account.execution.feeBps)
          }
        >
          Apply fees
        </button>
      )}
    </form>
  );
}
