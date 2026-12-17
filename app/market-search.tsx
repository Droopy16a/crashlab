import { Fragment, useEffect, useRef, useState } from "react";
import {
  IconSearch,
  IconX,
  IconCheck,
  IconPlus,
  IconStarFilled,
} from "@tabler/icons-react";
import {
  marketList,
  matches,
  names,
  persistMarkets,
  savedMarkets,
} from "./markets";
import { CoinLogo } from "./coin-logo";
import "./market-search.css";

let cache: { markets: string[]; expires: number } | undefined;
export default function MarketSearch({
  current,
  select,
  close,
  loaded,
  quote = "USDC",
}: {
  current: string;
  select: (a: string) => void;
  close: () => void;
  loaded?: string[];
  quote?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saved, save] = useState(savedMarkets);
  const [query, search] = useState("");
  const [markets, setMarkets] = useState<string[]>([]);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [active, focus] = useState(0);
  const [temporary, warn] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    node.querySelector("input")?.focus();
    return () => node.close();
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      try {
        if (!cache || Date.now() > cache.expires) {
          const r = await fetch("https://api.hyperliquid.xyz/info", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "meta" }),
            signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(12000)]),
          });
          if (!r.ok) throw Error();
          const markets = marketList(await r.json());
          cache = { markets, expires: Date.now() + 300000 };
        }
        if (!ctrl.signal.aborted) setMarkets(cache.markets);
      } catch {
        if (!ctrl.signal.aborted) fail(true);
      }
    }
    void load();
    return () => ctrl.abort();
  }, [attempt]);
  const preferred = [
    ...new Set([
      current,
      ...(loaded ?? []),
      ...saved.filter((a) => !markets.length || markets.includes(a)),
    ]),
  ];
  const list = matches([...new Set([...preferred, ...markets])], query);
  const index = Math.min(active, list.length - 1);
  useEffect(() => {
    ref.current
      ?.querySelector("[data-active=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  function store(items: string[]) {
    save(items);
    warn(!persistMarkets(items));
  }
  return (
    <dialog
      ref={ref}
      className="market-search"
      aria-label="Search markets"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="market-shell">
        <div className="market-input">
          <IconSearch />
          <input
            aria-label="Search crypto"
            autoComplete="off"
            placeholder="Search crypto or pair"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              focus(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (list[index]) select(list[index]);
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                focus(
                  Math.max(
                    0,
                    Math.min(
                      list.length - 1,
                      index + (e.key === "ArrowDown" ? 1 : -1),
                    ),
                  ),
                );
              }
            }}
          />
          <button
            type="button"
            aria-label="Close market search"
            onClick={close}
          >
            <IconX />
          </button>
        </div>
        <div className="market-caption">
          {query.trim()
            ? "Search results"
            : loaded
              ? "Replay & saved"
              : "Your markets"}
          <span>Hyperliquid Perps</span>
        </div>
        <div className="market-list">
          {list.map((a, i) => {
            const pinned = saved.includes(a);
            const replay = loaded?.includes(a);
            return (
              <Fragment key={a}>
                {!query.trim() && i === preferred.length && (
                  <p className="more-markets">All USDC markets</p>
                )}
                <div data-active={index === i}>
                  <button
                    type="button"
                    aria-label={"Select " + a}
                    onClick={() => select(a)}
                  >
                    <CoinLogo asset={a} />
                    <span>
                      {a}
                      <small>/{replay ? quote : "USDC"}</small>
                    </span>
                    <small>{names[a] ?? ""}</small>
                    {a === current && <IconCheck />}
                  </button>
                  <button
                    type="button"
                    aria-label={
                      (pinned ? "Remove " : "Add ") +
                      a +
                      (pinned ? " from watchlist" : " to watchlist")
                    }
                    title={
                      pinned ? "Remove from watchlist" : "Add to watchlist"
                    }
                    onClick={() =>
                      store(
                        pinned ? saved.filter((s) => s !== a) : [...saved, a],
                      )
                    }
                  >
                    {pinned ? <IconStarFilled /> : <IconPlus />}
                  </button>
                </div>
              </Fragment>
            );
          })}
          {failed ? (
            <button
              type="button"
              onClick={() => {
                fail(false);
                retry(attempt + 1);
              }}
            >
              Markets unavailable · Retry
            </button>
          ) : !markets.length ? (
            <p>Loading markets…</p>
          ) : (
            !list.length && <p>No matching USDC markets</p>
          )}
        </div>
        <div className="market-foot">
          {temporary
            ? "Browser storage unavailable. Changes are temporary."
            : loaded
              ? "Choose another market to set up a new historical replay."
              : "Select a pair to open it, or use + to save it for later."}
        </div>
      </div>
    </dialog>
  );
}
