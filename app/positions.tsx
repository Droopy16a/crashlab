import type { LiveRule, Send } from "./use-live-agents";
import { freshBook, sweep, type Liquidity } from "./liquidity";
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

type Quote = {
  depth?: import("./liquidity").Depth;
  bid?: number;
  ask?: number;
  exchangeTime?: number;
  price: number;
  updated: number | null;
};
export type Quotes = Partial<Record<Asset, Quote | undefined>>;
type Setter = Dispatch<SetStateAction<Account>>;
type Props = {
  rules?: LiveRule[];
  send?: Send;
  owners?: import("./live").Owners;
  focus?: string;
  account: Account;
  blocked: boolean;
  quotes: Quotes;
  setAccount: Setter;
  expanded: boolean;
  expand: (value: boolean) => void;
};

export function Holding({
  book,
  owner,
  currency,
  p,
  quote,
  settings,
  blocked,
  setAccount,
  send,
  rules,
}: {
  book?: Liquidity;
  owner?: string;
  currency: string;
  p: Position;
  quote?: Quote;
  settings: ExecutionSettings;
  blocked: boolean;
  setAccount?: Setter;
  send?: Send;
  rules?: LiveRule[];
}) {
  const [mode, setMode] = useState<"edit" | "close" | "details" | null>(null);
  const [tp, take] = useState("");
  const [sl, stop] = useState("");
  const [limit, change] = useState(String(p.target));
  const [stale, warn] = useState(false);
  const price = quote?.price;
  const quantity = p.entry ? (p.margin * p.leverage) / p.entry : 0;
  const preview =
    mode === "close" && book && quantity
      ? sweep(book, p.side === "Short", quantity, true)
      : undefined;
  const pnl = p.entry && price ? profit(p, price, settings) : undefined;
  const exits = {
    tp: tp ? Number(tp) : undefined,
    sl: sl ? Number(sl) : undefined,
  };
  const error =
    mode === "edit"
      ? p.entry
        ? exitError(p, exits, price)
        : !(Number(limit) > 0)
          ? "Choose a positive order price"
          : undefined
      : undefined;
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
    if (send) {
      send({
        action: mode === "edit" ? "modify" : p.entry ? "close" : "cancel",
        id: p.id,
        ...(mode === "edit"
          ? {
              ...exits,
              clearTp: !tp,
              clearSl: !sl,
              ...(!p.entry ? { target: Number(limit) } : {}),
            }
          : {}),
      });
      setMode(null);
      return;
    }
    const now = Date.now();
    setAccount((a) =>
      !p.entry
        ? cancel(a, p.id)
        : mode === "edit"
          ? updateExits(a, p.id, exits, price!)
          : a.books && !freshBook(a.books[p.asset], now)
            ? { ...a, result: "Waiting for fresh depth · retry close" }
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
        {owner && (
          <>
            <dt>Opened by</dt>
            <dd
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={owner}
            >
              {owner}
            </dd>
          </>
        )}
        <dt>{p.entry ? "Entry" : "Order price"}</dt>
        <dd>{quoteText(p.entry ?? p.target)}</dd>
        {p.impactBps !== undefined && (
          <>
            <dt>Entry impact</dt>
            <dd>{p.impactBps.toFixed(2)} bps</dd>
            {p.requestedMargin &&
            p.margin < p.requestedMargin - 1e-8 &&
            !p.exitReason ? (
              <>
                <dt>Filled</dt>
                <dd>{((100 * p.margin) / p.requestedMargin).toFixed(2)}%</dd>
              </>
            ) : null}
          </>
        )}
        {p.queueAhead !== undefined && (
          <>
            <dt>Queue ahead</dt>
            <dd>
              {quoteText(p.queueAhead)} {p.asset}
            </dd>
          </>
        )}
        {p.entryFill?.liquidity && (
          <>
            <dt>Liquidity</dt>
            <dd>{p.entryFill.liquidity}</dd>
          </>
        )}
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
        {preview && (
          <>
            <dt>Est. avg. exit</dt>
            <dd>{preview.average ? quoteText(preview.average) : "—"}</dd>
            <dt>Fillable now</dt>
            <dd>{((100 * preview.quantity) / quantity).toFixed(2)}%</dd>
            <dt>Depth impact</dt>
            <dd>
              {preview.average ? preview.impact.toFixed(2) + " bps" : "—"}
            </dd>
          </>
        )}
      </dl>
      {rules
        ?.filter((r) => r.id === p.id)
        .map((r) => (
          <div className="condition" key={r.key}>
            <span>
              {r.event === "flow_reversal"
                ? "Buy share " +
                  (p.side === "Long" ? "≤ " : "≥ ") +
                  priceText(r.threshold * 100) +
                  "%"
                : "Adverse move " + r.threshold + " bps"}{" "}
              · {r.persistenceSeconds}s
            </span>
            <button
              disabled={blocked}
              onClick={() => send?.({ op: "cancel_condition", key: r.key })}
            >
              Disarm
            </button>
          </div>
        ))}
      {mode === "edit" && !p.entry && (
        <div className="exit-fields">
          <label>
            Replace at
            <input
              type="number"
              step="any"
              value={limit}
              onChange={(e) => change(e.target.value)}
            />
          </label>
        </div>
      )}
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
          {preview
            ? "Close against visible depth? Any remaining size will keep trying to exit."
            : p.entry
              ? p.entryTradeId !== undefined
                ? "Request a close on eligible future trades?"
                : "Close this position at the latest simulated market price?"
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
                ? p.entry
                  ? "Save exits"
                  : "Replace"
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
            {setAccount && (p.entry || send) && !p.exitReason && !p.closeAt && (
              <button
                title="Edit take profit and stop loss"
                onClick={() => {
                  take(String(p.tp ?? ""));
                  stop(String(p.sl ?? ""));
                  setMode("edit");
                }}
              >
                {p.entry ? "TP / SL" : "Edit"}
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
  owners,
  focus,
  account,
  quotes,
  blocked,
  setAccount,
  send,
  rules,
  expanded,
  expand,
}: Props) {
  const currency = account.currency === "USDT" ? "USDC" : account.currency;
  const visible = !!useExitValue(expanded ? true : null, "(max-width: 1000px)");
  const positions = account.positions.filter(
    (p) => !focus || owners?.[p.orderId ?? p.id]?.id === focus,
  );
  const count = positions.length;
  const open = positions.filter((p) => p.entry).length;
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
              "Available · " + priceText(available(account)) + " " + currency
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
              {positions.map((p) => (
                <Holding
                  book={account.books?.[p.asset]}
                  owner={
                    owners
                      ? owners[p.orderId ?? p.id]
                        ? owners[p.orderId ?? p.id].name +
                          " #" +
                          owners[p.orderId ?? p.id].id.slice(0, 6)
                        : "You"
                      : undefined
                  }
                  key={p.id}
                  currency={currency}
                  p={p}
                  quote={quotes[p.asset]}
                  settings={executionAt(account)}
                  blocked={blocked}
                  send={send}
                  rules={rules}
                  setAccount={setAccount}
                />
              ))}
            </div>
          ) : (
            <div className="no-holdings">
              <IconBriefcase size={32} stroke={1.4} />
              <strong>No open positions</strong>
              <p>
                {focus
                  ? "Waiting for this agent to trade."
                  : "Choose Long or Short to simulate a trade."}
              </p>
            </div>
          )}
          <div className="position-balance">
            <span>
              <IconWallet size={18} />{" "}
              {owners
                ? "Shared balance"
                : send
                  ? "Tab balance"
                  : "Simulated balance"}
            </span>
            <strong>
              {priceText(account.balance)} {currency}
            </strong>
            <p>
              {priceText(available(account))} {currency} available
            </p>
            {send && (
              <button
                type="button"
                className="reset-account"
                disabled={blocked || account.positions.length > 0}
                onClick={() => {
                  if (
                    window.confirm(
                      owners
                        ? "Reset this shared simulation to 10,000 USDC? Saved agent journals are kept."
                        : "Reset this tab’s simulation to 10,000 USDC?",
                    )
                  )
                    send({ op: "execution_settings", reset: true });
                }}
              >
                Reset account
              </button>
            )}
          </div>
        </>
      )}
    </article>
  );
}
