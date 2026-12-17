# Safewreck

Hosted trading uses isolated browser-tab simulation with session storage and pauses when the tab closes. The persistent local engine and its private MCP bridge need an always-on server. See [Remote MCP](REMOTE-MCP.md). Hosted access uses /pricing, Stripe Checkout and server-verified subscriptions. Set STRIPE_SECRET_KEY as a server secret. The default products are sandbox products. For production configure STRIPE_PRO_PRODUCT, STRIPE_DEVELOPER_PRODUCT and STRIPE_TEAM_PRODUCT with recurring EUR default prices. Changing the signing secret invalidates recovery tokens. Free usage is per browser, paid usage uses subscription metadata and is not atomic across simultaneous requests.

Hyperliquid candle data lacks aggressor volume. Flow needs streaming trades to warm up. Historical VWAP uses a typical-price approximation. Internal legacy USDT fields represent simulated quote amounts.

A local trading simulator with searchable Hyperliquid perpetual markets. Hyperliquid supplies public market data. All trades, balances and fills are virtual. No exchange account or trading keys are used.

## Start

Use Node.js 24 and npm. Keep the server on loopback because Agent Lab is a single-user development API.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open [Markets](http://127.0.0.1:3000) or [Training](http://127.0.0.1:3000/training). Always use the same host and port to see the same saved sessions.

## Follow agents on Live markets

Open **Agents → View agent** or click a connected agent’s avatar. Its latest live market, entry and exit markers and positions appear in your workspace. **Stop following** restores your market and all positions. Agents using the [MCP live tool](AGENTS-API.md#shared-live-markets) trade from the same virtual balance as you. The local server owns this simulation. It keeps running while the browser is closed and resets on server restart. Use General settings to configure fees. Reset a flat account from Positions. [Agent drawings](AGENT-DRAWINGS.md) appear only while following.

## Agent Intelligence 3.0

Open Agents or Training → Agent Lab to compare opportunities with cash, inspect signal persistence, review executions or run walk-forward tests. Restart existing MCP bridges to discover the new tools. Use Node.js 24 for the built-in SQLite journal. See [Agent tools and evaluation](AGENTS-API.md#agent-intelligence-30).

## Find a market

Select the pair above the chart to search by ticker, pair or a supported common name. Click a result or use the arrow keys and Enter to open it. Only **+** adds a favorite in this browser. Select the star to remove it. Open simulated positions keep their own feeds.

Training can switch directly among loaded markets. Selecting a different pair opens historical setup without discarding the active run. Synthetic scenarios support BTC, ETH and SOL. Additional historical markets load individually and require Hyperliquid data for the selected dates.

## Try a flash crash

1. Open Training → CrashLab. Choose seeded simulation, 120 minutes, a flash crash starting after 30 minutes and a 60-minute stress window. Set an execution event or a feed fault to combine disruptions.
2. Select the one-minute chart. Place a Long or Short and expand Positions to change exits, cancel an order or close a position. Multiple isolated positions can share one account.
3. Step forward or play. Speed changes candles per second. The engine processes each underlying minute even at higher chart intervals. Drawing undo and redo use Ctrl+Z and Ctrl+Shift+Z.
4. Open CrashLab → Sessions to save a named checkpoint before resetting or leaving. Checkpoints use browser IndexedDB and include the exact price tape, account, clock, chart interval and drawings. Restores start paused. Clearing site data removes these saves. Markets uses a separate temporary account.
5. Portfolio shows net equity, fees, drawdown, trade history and progress against the return objective. Export the report, closed trades or revealed candles. Each candle time is minutes from the epoch in the exported config. The first 1,440 minutes warm up the chart. Replay account timestamps use this same minute index. Live account timestamps use Unix milliseconds.
6. Open Agent Lab and select View activity next to a connected MCP client. Follow its read-only Training chart with Long, Short and Exit markers. Agent data temporarily replaces the chart and positions in the Training workspace. On narrow screens use the briefcase button to open positions. Stop watching returns to the paused personal replay. Expand Recent actions to see its last 20 decisions. See [Agent Lab](AGENTS-API.md) for client setup and trajectory exports.

## Trade-by-trade training

Open **Training → CrashLab → Hyperliquid history → Individual trades**. Choose a supported perpetual within the most recent 5,000 minutes, allowing 1,440 minutes of warm-up. Import chronological Hyperliquid trades as JSON for tick replay. Recent trades can only be used when they cover the requested window.

- At 1× the clock advances in 100 ms simulation increments. Faster playback batches more time per update. **Next trade** advances precisely one print, including consecutive trades with the same timestamp. Chart resolution changes presentation only. The forming candle uses just the observed prefix. After the last print one more step reaches the end of the window.
- Times in the tick account, fills and cursor are Unix microseconds. The ticket queues orders for future prints. Execution and cancellation delays default to 50 ms each. Stop entries and protective orders incur the configured latency after triggering. Liquidations lock the isolated loss at margin. Execution stress settings remain available. Synthetic price transformations and feed faults are disabled for raw trades.
- A market buy uses a buyer-aggressor print and a market sell uses a seller-aggressor print. A resting limit needs the opposite aggressor at or through its price and fills at the limit. Available print quantity is shared across simulated orders and exits, with an additional entry cap per minute. Unchanged partial entries for the same order combine at volume-weighted cost. Partial exits settle individually. The report includes a fill ledger linked to exchange trade IDs and simulated parent order IDs. Pending orders and residual positions may remain at the end.
- This is a trade-based liquidity model. Historical prints cannot establish actual queue priority, hidden depth, bid/ask quotes or the price impact of a hypothetical order. The model uses recorded trade prices by default. Spread and slippage settings add extra costs. Short positions and leverage are simulated on the Spot tape.
- Save a checkpoint to retain the tape and exact trade cursor. Portfolio → Ticks JSON exports only observed trades. Candles JSON exports completed minutes. The training endpoint supports synthetic and historical candle sessions.

## Data and execution

- The browser streams the visible chart and previews from Hyperliquid. The local server separately maintains public WebSockets for execution, including trades and top 20 depth. A warm server can process orders independently of browser rendering. First loads and repairs require public REST requests.
- Historical candle replay requires completed, contiguous one-minute Hyperliquid USDT candles for the loaded market or the default BTC, ETH and SOL set over the requested period plus ten days of prior data. Select 1–2,880 minutes in UTC. Unavailable data fails explicitly. Market shocks applied to history are labeled Modified history. Synthetic runs use scripted paths with seeded variation.
- Candle training uses a simulated minute clock. Feed faults affect observations while resting orders continue to process at the simulated venue. Duplicate observations do not duplicate fills. Exchange outages suspend execution. Reproducibility requires the same tape, engine version, settings, seed and timed actions.
- Live execution uses received public prints and stops filling on stale depth. Trades missed during a disconnect are not retroactively matched. Candle replay checks minute closes and can miss intra-minute touches. Live fills walk up to 20 Hyperliquid levels per side from the 100 ms depth stream. Buys consume asks and sells consume bids. The simulator carries consumed size forward across snapshots and releases it as displayed size drops. Prices are volume weighted. Depth impact measures the difference from the best displayed level, excluding spread and fees. Market and triggered stop entries cancel excess size after a partial fill. Marketable limits sweep visible levels up to their price. Passive orders enter an estimated queue and require eligible public prints. Partial exits settle in slices and keep working. Depth older than two seconds blocks new fills. Snapshots cannot reconstruct queue priority, hidden orders or historical depth during reconnects. Funding and contract specifications are not modeled.
- Candle replay depth is illustrative. Entry capacity is shared in FIFO order per asset per minute. Partial entries create separate isolated lots. Exits fill in full with modeled spread and slippage. Fees settle on close. Open P&L includes estimated exit costs. Liquidation caps losses at isolated margin.
- Live Ask AI posts the question and a snapshot to the local /api/ask route. It includes the last 20 chart candles, fresh remaining depth, shared balance, up to 20 positions and 10 recent exits, plus a requested trade such as #3. New live fills record the price and quantity at each executed level. Without a model, the server calculates fill explanations, chart statistics and account summaries. For conversational answers, set LOCAL_MODEL in .env.local to a model served by a local chat completions service at http://127.0.0.1:11434/v1/chat/completions and restart Next.js. NEXT_PUBLIC_LOCAL_MODEL is also supported for existing setups. The assistant is read-only.

## Verification

```sh
npm test
npm run lint
npm run build
```

Tests cover replay boundaries, UTC aggregation, historical data validation, deterministic scenarios, delayed observations, orders, fees, liquidity, risk, account metrics, benchmarks and agent isolation. Browser workflows require network access for Hyperliquid and local storage permission for checkpoints.
