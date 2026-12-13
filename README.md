# MarketCrashLab

A local trading simulator with searchable Binance Spot USDT markets. Binance supplies public market data. All trades, balances and fills are virtual. No exchange account or trading keys are used.

## Start

Use Node.js 24 and npm. Keep the server on loopback because Agent Lab is a single-user development API.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open [Markets](http://127.0.0.1:3000) or [Training](http://127.0.0.1:3000/training). Always use the same host and port to see the same saved sessions.

## Find a market

Select the pair above the chart to search by ticker, pair or a supported common name. Click a result or use the arrow keys and Enter to open it. Only **+** adds a favorite in this browser. Select the star to remove it. Open simulated positions keep their own feeds.

Training can switch directly among loaded markets. Selecting a different pair opens historical setup without discarding the active run. Synthetic scenarios support BTC, ETH and SOL. Additional historical markets load individually and require Binance data for the selected dates.

## Try a flash crash

1. Open Training → CrashLab. Choose seeded simulation, 120 minutes, a flash crash starting after 30 minutes and a 60-minute stress window. Set an execution event or a feed fault to combine disruptions.
2. Select the one-minute chart. Place a Long or Short and expand Positions to change exits, cancel an order or close a position. Multiple isolated positions can share one account.
3. Step forward or play. Speed changes candles per second. The engine processes each underlying minute even at higher chart intervals. Drawing undo and redo use Ctrl+Z and Ctrl+Shift+Z.
4. Open CrashLab → Sessions to save a named checkpoint before resetting or leaving. Checkpoints use browser IndexedDB and include the exact price tape, account, clock, chart interval and drawings. Restores start paused. Clearing site data removes these saves. Markets uses a separate temporary account.
5. Portfolio shows net equity, fees, drawdown, trade history and progress against the return objective. Export the report, closed trades or revealed candles. Each candle time is minutes from the epoch in the exported config. The first 14,400 minutes warm up the chart. Replay account timestamps use this same minute index. Live account timestamps use Unix milliseconds.
6. Open Agent Lab and select View activity next to a connected MCP client. Follow its read-only Training chart with Long, Short and Exit markers. Agent data temporarily replaces the chart and positions in the Training workspace. On narrow screens use the briefcase button to open positions. Stop watching returns to the paused personal replay. Expand Recent actions to see its last 20 decisions. See [Agent Lab](AGENTS-API.md) for client setup and trajectory exports.

## Trade-by-trade training

Open **Training → CrashLab → Binance history → Individual trades**. Choose a listed Spot USDT pair, a UTC start and 1–60 completed minutes. Try BTC on 2025-03-15 at 16:00 UTC for 15 minutes. A tick run locks the chart to one market. The Next.js server downloads [Binance public Spot trades](https://github.com/binance/binance-public-data) for the corresponding UTC days and verifies their SHA-256 checksums. The browser checks the selected trades against one-minute Binance OHLCV. If an archive is missing, inconsistent, over 256 MiB compressed or the selection exceeds 250,000 prints, loading stops. No synthetic fallback is used.

- At 1× the clock advances in 100 ms simulation increments. Faster playback batches more time per update. **Next trade** advances precisely one print, including consecutive trades with the same timestamp. Chart resolution changes presentation only. The forming candle uses just the observed prefix. After the last print one more step reaches the end of the window.
- Times in the tick account, fills and cursor are Unix microseconds. The ticket queues orders for future prints. Execution and cancellation delays default to 50 ms each. Stop entries and protective orders incur the configured latency after triggering. Liquidations lock the isolated loss at margin. Execution stress settings remain available. Synthetic price transformations and feed faults are disabled for raw trades.
- A market buy uses a buyer-aggressor print and a market sell uses a seller-aggressor print. A resting limit needs the opposite aggressor at or through its price and fills at the limit. Available print quantity is shared across simulated orders and exits, with an additional entry cap per minute. Unchanged partial entries for the same order combine at volume-weighted cost. Partial exits settle individually. The report includes a fill ledger linked to exchange trade IDs and simulated parent order IDs. Pending orders and residual positions may remain at the end.
- This is a trade-based liquidity model. Historical prints cannot establish actual queue priority, hidden depth, bid/ask quotes or the price impact of a hypothetical order. The model uses recorded trade prices by default. Spread and slippage settings add extra costs. Short positions and leverage are simulated on the Spot tape.
- Save a checkpoint to retain the tape and exact trade cursor. Portfolio → Ticks JSON exports only observed trades. Candles JSON exports completed minutes. The external agent endpoint remains synthetic.

## Data and execution

- Markets polls public Binance Spot prices about every five seconds. The Depth tab fetches the top ten bids and asks separately. Feed failures leave the last chart visible when available and prevent new fills from expired quotes.
- Historical candle replay requires completed, contiguous one-minute Binance USDT candles for the loaded market or the default BTC, ETH and SOL set over the requested period plus ten days of prior data. Select 1–2,880 minutes in UTC. Unavailable data fails explicitly. Market shocks applied to history are labeled Modified history. Synthetic runs use scripted paths with seeded variation.
- Candle training uses a simulated minute clock. Feed faults affect observations while resting orders continue to process at the simulated venue. Duplicate observations do not duplicate fills. Exchange outages suspend execution. Reproducibility requires the same tape, engine version, settings, seed and timed actions.
- Markets and candle replay use sampled prices and minute closes respectively. Intra-minute touches, queue priority, funding, contract specifications and tick-level matching are outside this model. Replay depth is illustrative. Entry capacity is shared in FIFO order per asset per minute. Partial entries create separate isolated lots. Exits fill in full with modeled spread and slippage. Fees settle on close. Open P&L includes estimated exit costs. Liquidation caps losses at isolated margin.
- Ask AI computes local 20-bar statistics by default. For optional model answers set `NEXT_PUBLIC_LOCAL_MODEL` to an installed model name in `.env.local` and restart or rebuild. The browser then posts the question, market, interval and last 20 bars to `http://127.0.0.1:11434/v1/chat/completions`. Your local service must allow the app origin and support non-streaming chat completions. No portfolio, credentials or trading actions are included. Model responses are informational. Agent experiments do not fine-tune models.

## Verification

```sh
npm test
npm run lint
npm run build
```

Tests cover replay boundaries, UTC aggregation, historical data validation, deterministic scenarios, delayed observations, orders, fees, liquidity, risk, account metrics, benchmarks and agent isolation. Browser workflows require network access for Binance and local storage permission for checkpoints.
