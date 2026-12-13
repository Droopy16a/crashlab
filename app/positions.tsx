import { useExitValue } from "./use-exit-value";
import { useState, type Dispatch, type SetStateAction } from "react";
import {
  IconBriefcase,
  IconLayoutSidebarRightExpand,
  IconLayoutSidebarRightCollapse,
  IconWallet,
  IconClock,
} from "@tabler/icons-react";
import { quoteText, priceText, type Asset } from "./market";
import {
  executionAt,
  type ExecutionSettings,
  available,
  cancel,
  exitError,
  mark,
  profit,
  liquidation,
  updateExits,
  type Account,
  type Position,
} from "./trades";
import "./positions.css";

type Quote = { price: number; updated: number | null };
export type Quotes = Partial<Record<Asset, Quote | undefined>>;
type Setter = Dispatch<SetStateAction<Account>>;
type Props = {
  account: Account;
  blocked: boolean;
  quotes: Quotes;
  setAccount: Setter;
  expanded: boolean;
  expand: (value: boolean) => void;
};

export function Holding({
  currency,
  p,
  quote,
  settings,
  blocked,
  setAccount,
}: {
  currency: string;
  p: Position;
  quote?: Quote;
  settings: ExecutionSettings;
  blocked: boolean;
  setAccount?: Setter;
}) {
  const [mode, setMode] = useState<"edit" | "close" | "details" | null>(null);
  const [tp, take] = useState("");
  const [sl, stop] = useState("");
  const [stale, warn] = useState(false);
  const price = quote?.price;
  const pnl = p.entry && price ? profit(p, price, settings) : undefined;
  const exits = {
    tp: tp ? Number(tp) : undefined,
    sl: sl ? Number(sl) : undefined,
  };
  const error = mode === "edit" ? exitError(p, exits, price) : undefined;
  function submit() {
    if (
      p.entry &&
      (!quote ||
        (quote.updated !== null &&
          Math.abs(Date.now() - quote.updated) > 30000))
    ) {
      warn(true);
      return;
    }
    if (error || !setAccount) return;
    setAccount((a) =>
      !p.entry
        ? cancel(a, p.id)
        : mode === "edit"
          ? updateExits(a, p.id, exits, price!)
          : mark(a, p.asset, price!, p.id),
    );
    setMode(null);
  }
  return (
    <div className={"holding " + p.side} aria-label={"Trade " + p.id}>
      <div className="holding-title">
        <strong>
          {p.asset}/{currency} <small>#{p.id}</small>
        </strong>
        <span>
          {p.side} · {p.leverage}×
        </span>
      </div>
      <div className="holding-line">
        <p>
          {p.exitReason
            ? p.exitReason + " · Pending"
            : p.cancelAt
              ? "Cancel requested"
              : p.closeAt
                ? "Close requested"
                : p.entry
                  ? "Net P&L · " + currency
                  : p.kind + " · Pending"}
        </p>
        {p.entry && (
          <div className="holding-pnl" data-loss={(pnl ?? 0) < 0}>
            {pnl === undefined ? "—" : (pnl > 0 ? "+" : "") + priceText(pnl)}
          </div>
        )}
      </div>
      <dl>
        <dt>{p.entry ? "Entry" : "Order price"}</dt>
        <dd>{quoteText(p.entry ?? p.target)}</dd>
        <dt>Market</dt>
        <dd>{price ? quoteText(price) : "Offline"}</dd>
        <dt>Size · {currency}</dt>
        <dd>{priceText(p.margin * p.leverage)}</dd>
        {mode && (
          <>
            <dt>Margin · {currency}</dt>
            <dd>{priceText(p.margin)}</dd>
            <dt>Est. liquidation</dt>
            <dd>{quoteText(liquidation(p, p.entry ?? p.target, settings))}</dd>
          </>
        )}
        {(mode || p.tp || p.sl) && mode !== "edit" && (
          <>
            <dt>Take profit</dt>
            <dd>{p.tp ? quoteText(p.tp) : "—"}</dd>
            <dt>Stop loss</dt>
            <dd>{p.sl ? quoteText(p.sl) : "—"}</dd>
          </>
        )}
      </dl>
      {mode === "edit" && (
        <div className="exit-fields">
          <label>
            Take profit
            <input
              type="number"
              step="any"
              placeholder="None"
              value={tp}
              onChange={(e) => take(e.target.value)}
            />
          </label>
          <label>
            Stop loss
            <input
              type="number"
              step="any"
              placeholder="None"
              value={sl}
              onChange={(e) => stop(e.target.value)}
            />
          </label>
        </div>
      )}
      {mode === "close" && (
        <p>
          {p.entry
            ? p.entryTradeId !== undefined
              ? "Request a close on eligible future trades?"
              : "Close this position at the latest sampled price?"
            : "Cancel this pending order?"}
        </p>
      )}
      {(error || stale) && (
        <p role="alert">
          {error || "Quote expired. Retry after the next update."}
        </p>
      )}
      <div className="holding-actions">
        {mode === "edit" || mode === "close" ? (
          <>
            <button
              onClick={() => {
                setMode(null);
                warn(false);
              }}
            >
              Back
            </button>
            <button
              className="execute"
              disabled={blocked || !!error || (!!p.entry && !price)}
              onClick={submit}
            >
              {mode === "edit"
                ? "Save exits"
                : p.entry
                  ? "Confirm close"
                  : "Confirm cancel"}
            </button>
          </>
        ) : (
          <>
            <button
              aria-expanded={mode === "details"}
              onClick={() => setMode(mode ? null : "details")}
            >
              {mode ? "Less" : "Details"}
            </button>
            {setAccount && p.entry && !p.exitReason && !p.closeAt && (
              <button
                title="Edit take profit and stop loss"
                onClick={() => {
                  take(String(p.tp ?? ""));
                  stop(String(p.sl ?? ""));
                  setMode("edit");
                }}
              >
                TP / SL
              </button>
            )}
            {setAccount && (
              <button
                disabled={!!(p.exitReason || p.closeAt || p.cancelAt)}
                onClick={() => setMode("close")}
              >
                {p.entry ? "Close" : "Cancel order"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function Positions({
  account,
  quotes,
  blocked,
  setAccount,
  expanded,
  expand,
}: Props) {
  const visible = !!useExitValue(expanded ? true : null, "(max-width: 1000px)");
  const count = account.positions.length;
  const open = account.positions.filter((p) => p.entry).length;
  const pending = count - open;
  const Toggle = expanded
    ? IconLayoutSidebarRightCollapse
    : IconLayoutSidebarRightExpand;
  const label = expanded ? "Collapse positions" : "Expand positions";
  const Status = pending && !open ? IconClock : IconBriefcase;
  return (
    <article
      className="glass positions"
      data-expanded={visible}
      inert={visible && !expanded}
      aria-label="Positions"
      onKeyDown={(event) => {
        if (event.key === "Escape") expand(false);
      }}
    >
      <div className="position-heading">
        {visible && <h2>Positions</h2>}
        <button
          title={label}
          aria-label={label}
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <Toggle />
        </button>
      </div>
      {!visible ? (
        <>
          <i />
          <button
            className="position-count"
            title={"Positions and orders"}
            onClick={() => expand(true)}
          >
            <Status />
            {count > 0 && <span>{count}</span>}
          </button>
          <button
            className="wallet"
            title={
              "Available · " +
              priceText(available(account)) +
              " " +
              account.currency
            }
            aria-label="Show simulated balance"
            onClick={() => expand(true)}
          >
            <IconWallet />
          </button>
        </>
      ) : (
        <>
          <div className="position-summary">
            <span>
              Open positions <em>{open}</em>
            </span>
            <span>
              Pending <em>{pending}</em>
            </span>
          </div>
          {count ? (
            <div className="holdings">
              {account.positions.map((p) => (
                <Holding
                  key={p.id}
                  currency={account.currency}
                  p={p}
                  quote={quotes[p.asset]}
                  settings={executionAt(account)}
                  blocked={blocked}
                  setAccount={setAccount}
                />
              ))}
            </div>
          ) : (
            <div className="no-holdings">
              <IconBriefcase size={32} stroke={1.4} />
              <strong>No open positions</strong>
              <p>Choose Long or Short to simulate a trade.</p>
            </div>
          )}
          <div className="position-balance">
            <span>
              <IconWallet size={18} /> Simulated balance
            </span>
            <strong>
              {priceText(account.balance)} {account.currency}
            </strong>
            <p>
              {priceText(available(account))} {account.currency} available
            </p>
          </div>
        </>
      )}
    </article>
  );
}
