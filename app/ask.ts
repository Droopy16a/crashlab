import { freshBook } from "./liquidity.ts";
import { available, type Account, type FillEvidence } from "./trades.ts";
import type { Owners } from "./live";
import type { Candle } from "./market";

function evidence(fill?: FillEvidence) {
  if (!fill) return;
  const filled = fill.levels.reduce(
    (sum, [p, q]) => sum + (fill.unit === "quote" ? p * q : q),
    0,
  );
  return { ...fill, filled, percentage: (100 * filled) / fill.requested };
}

export function askContext(
  question: string,
  asset: string,
  intervalMinutes: number,
  bars: Candle[] | undefined,
  account: Account,
  owners: Owners,
) {
  const now = Date.now();
  const book = account.books?.[asset];
  const id = Number(
    question.match(/(?:#|position\s+|order\s+|trade\s+|fill\s+)(\d+)/i)?.[1],
  );
  const trades = [...account.positions, ...account.history]
    .map((p) => {
      const closed = "closed" in p;
      const orderId = p.orderId ?? p.id;
      return {
        id: p.id,
        orderId,
        owner: owners[orderId]?.name ?? "You",
        manual: !owners[orderId],
        asset: p.asset,
        side: p.side,
        kind: p.kind,
        margin: p.margin,
        leverage: p.leverage,
        entry: p.entry,
        opened: p.opened,
        entryFill: evidence(p.entryFill),
        time: closed ? p.closed : (p.opened ?? p.readyAt ?? 0),
        ...(closed
          ? {
              status: "closed",
              exit: p.exit,
              exitFill: evidence(p.exitFill),
              reason: p.reason,
              pnl: p.pnl,
              fees: p.fees,
            }
          : {
              status: p.entry ? "open" : "pending",
              target: p.target,
              tp: p.tp,
              sl: p.sl,
              exitReason: p.exitReason,
            }),
      };
    })
    .sort((a, b) => b.time - a.time || b.id - a.id);
  const personal = trades.filter((t) => t.manual && t.entry);
  const target = id
    ? (trades.find((t) => t.id === id) ?? trades.find((t) => t.orderId === id))
    : (personal.find((t) => t.asset === asset) ?? personal[0]);
  return {
    question: question.trim(),
    asset,
    intervalMinutes,
    capturedAt: now,
    bars: bars?.slice(-20) ?? [],
    book:
      book && freshBook(book, now)
        ? {
            received: book.received,
            asks: book.asks.filter((r) => r[1] > 0),
            bids: book.bids.filter((r) => r[1] > 0),
          }
        : null,
    balance: account.balance,
    available: available(account),
    currency: account.currency,
    requestedId: id || undefined,
    target,
    positions: trades.filter((t) => t.status !== "closed").slice(0, 20),
    recentExits: trades.filter((t) => t.status === "closed").slice(0, 10),
  };
}
export type Context = ReturnType<typeof askContext>;
const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 8 });
export function explain(c: Context) {
  const q = c.question;
  const t = c.target;
  const last = c.bars.at(-1);
  const bid = c.book?.bids[0]?.[0],
    ask = c.book?.asks[0]?.[0];
  const depth =
    bid && ask
      ? "Current " +
        c.asset +
        " bid " +
        fmt(bid) +
        ", ask " +
        fmt(ask) +
        ", spread " +
        fmt(ask - bid) +
        " " +
        c.currency +
        "."
      : "Fresh two-sided depth unavailable.";
  if (c.requestedId && !t)
    return "No trade found for #" + c.requestedId + " in this session.";
  if (
    c.requestedId ||
    /fill|slippage|impact|order(?! book)|trade|exit|close[d]? position|liquidat|fee|stop loss/i.test(
      q,
    )
  ) {
    if (!t)
      return "No personal fills yet. Ask about a shared position by its #ID.";
    const closed = "exit" in t;
    const header =
      "#" + t.id + " · " + t.owner + " · " + t.side + " " + t.asset + ". ";
    if (!closed && !t.entry)
      return header + t.kind + " order pending at " + fmt(t.target!) + ".";
    const exit = closed && !/entry|open(?:ing)? price/i.test(q);
    const fill = exit ? t.exitFill : t.entryFill;
    const side = (t.side === "Long") !== exit ? "ask" : "bid";
    const price = exit ? t.exit : t.entry!;
    const lines = [
      header +
        (exit ? "Exit" : "Entry") +
        " averaged " +
        fmt(price) +
        " " +
        c.currency +
        ".",
    ];
    if (fill) {
      const unit = fill.unit === "quote" ? c.currency : t.asset;
      const count = fill.levels.length;
      const first = fmt(fill.levels[0][0]);
      const final = fmt(fill.levels[count - 1][0]);
      lines.push(
        `${fmt(fill.filled)} of ${fmt(fill.requested)} ${unit} filled (${fill.percentage.toFixed(2)}%).`,
      );
      lines.push(
        count === 1
          ? `The fill used one ${side} at ${first}.`
          : `The first ${side} had insufficient size. The order used ${count} levels from ${first} to ${final}, weighted by quantity.`,
      );
      lines.push(`Depth impact was ${fill.impactBps.toFixed(2)} bps.`);
      if (fill.percentage < 99.999999)
        lines.push(
          "Eligible visible liquidity ran out. " +
            (exit
              ? "The remaining size was queued for exit."
              : t.kind === "Limit"
                ? "The balance stayed pending."
                : "The unfilled amount was cancelled."),
        );
    } else lines.push("Execution-time depth was not recorded.");
    if (closed)
      lines.push(
        t.reason +
          ". Net P&L " +
          fmt(t.pnl) +
          " " +
          c.currency +
          " including " +
          fmt(t.fees) +
          " in fees.",
      );
    if (t.asset === c.asset && bid && ask) lines.push(depth);
    if (t.asset === c.asset && last)
      lines.push("Latest chart price " + fmt(last.close) + ".");
    return lines.join(" ");
  }
  if (/\b(depth|spread|bids?|asks?|book)\b/i.test(q)) return depth;
  if (/position|balance|margin|portfolio/i.test(q))
    return (
      "Shared balance " +
      fmt(c.balance) +
      " " +
      c.currency +
      ", " +
      fmt(c.available) +
      " available. " +
      (c.positions
        .slice(0, 5)
        .map(
          (p) =>
            "#" +
            p.id +
            " " +
            p.side +
            " " +
            p.asset +
            " · " +
            p.status +
            " · " +
            fmt(p.margin) +
            " margin",
        )
        .join(". ") || "No positions.")
    );
  if (!last) return "Waiting for chart data.";
  const volume = c.bars.reduce((sum, b) => sum + b.volume, 0);
  return (
    c.asset +
    " · " +
    c.bars.length +
    " candles at " +
    c.intervalMinutes +
    "m. Last " +
    fmt(last.close) +
    ", range " +
    fmt(Math.min(...c.bars.map((b) => b.low))) +
    "–" +
    fmt(Math.max(...c.bars.map((b) => b.high))) +
    ", volume " +
    fmt(volume) +
    " " +
    c.asset +
    ". " +
    depth
  );
}
