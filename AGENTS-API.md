# Local Agent Lab

Start the local app with `npm run dev -- --hostname 127.0.0.1`. The training endpoint runs synthetic and historical candle simulations. The MCP live tool shares the open Live markets account. It has no exchange credentials or order transport. The benchmark tool remains available through MCP and REST.

Use one local server process. Session IDs are random bearer tokens and should stay private. The server stores up to eight environments in memory for 30 minutes of inactivity each. A restart, code reload or different server worker can lose a session. This development service has no user authentication. Keep it on loopback.

## HTTP example

Use Node 22.18+ and save as `run.mjs`, then run `node run.mjs > training.json`.

```js
async function call(op, options) {
  const response = await fetch("http://127.0.0.1:3000/api/agents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op, ...options })
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

const settings = {
  asset: "BTC",
  capital: 10000,
  scenario: { seed: 127, duration: 120, event: "flash", onset: 30, length: 60 },
  execution: { feeBps: 5, latency: 1 }
}
const { session, state } = await call("create", settings)
try {
  let s = state
  while (!s.done) {
    const action = s.offline || s.pending || s.side ? "wait" : "long"
    const row = await call("step", {
      session, clock: s.clock, action, minutes: 5, fraction: 0.2
    })
    s = row.next
  }
  const run = await call("export", { session })
  const baselines = await call("benchmark", settings)
  console.log(JSON.stringify({ run, baselines }))
} finally {
  await call("delete", { session })
}
```

All operations accept JSON via POST to `/api/agents`. Limit requests to 8 KiB. Only local clients are supported.

| Operation | Arguments and results |
| --- | --- |
| create | Optional asset (BTC, ETH, SOL), capital (100 to 10 million USD), scenario and numeric execution overrides. Returns session and initial state. |
| read | Supply session to observe current state without advancing time. |
| step | Supply session, current clock and action. Advance 1 to 240 minutes (default 1), capped at episode end. A stale clock or completed run returns 409. Use read after a lost response. |
| export | Supply session for observed transitions. After completion, also includes account metrics, open positions, settled trades, engine version, settings and a tape fingerprint. |
| delete | Supply session to release memory. Missing or expired sessions return 404. |
| benchmark | Same arguments as create. Returns three independent reports for identical settings and prices. No session is created. |

Scenario fields and ranges are defined in [scenarios.ts](app/scenarios.ts). Duration is 1 to 2880 minutes. Event and feed fault share onset and length. Set `event` to `flash`, `gap`, `bear`, `rally`, `correlated`, `regime`, `volatility`, `reversal` or `none`. For `fault`, choose `offline`, `stale`, `delay`, `missing`, `duplicate`, `timeout` or `none`. Execution parameters follow [trades.ts](app/trades.ts). The HTTP interface accepts flat numeric overrides only. Execution randomness defaults to the scenario seed.

## Observations and evaluation

The session clock starts at 14400 after ten days of warm-up candles. The last visible close comes from candle `visible - 1`. During a feed disruption the exchange can advance while displayed prices lag. Use the status, deliveries and offline fields to detect this. Offline actions are skipped while time advances.

Choose `long` or `short` to request a market entry with a fraction of available margin (default 0.1, above zero and at most 1) and integer leverage (1 to 20, subject to execution limits). The external policy manages one allocation per environment. Use `flatten` to request closing positions and cancelling pending entries before reversing. Use `wait` to advance without trading. Check the result and next state for rejection or delayed execution.

Each trajectory row includes state, action, fraction, leverage, result, reward, next and done. Reward is the change in observed equity. Final reports mark remaining exposure using the final market close, which may differ from a stale observation. The trade history includes only settled trades. Keep configuration, engine version, dataset fingerprint and action sequence together for reproducibility. The fingerprint is a comparison aid, not a cryptographic integrity check.

Baselines check every 15 simulated minutes and allocate 20% of free margin. Hold long buys when flat. Momentum buys when the visible close is at least the close 15 bars earlier and shorts otherwise. Mean reversion takes the opposite signal. A reversal first flattens and reconsiders at the next decision. Repeat the benchmark with other seeds, events or costs to test sensitivity.

## Monitoring

In Training → Agent Lab, use View activity to inspect sessions created through that bridge. Each connection has a separate identifier, even when client names match. Select a session to follow its chart, position cards, 20 recent exits and 20 recent actions. The monitor polls once per second. Candles and execution markers stop at the most recently visible minute. Hover a trade marker to read its price and simulated UTC time. Monitoring does not step the simulation, expose its token or extend its lifetime. Deleted and expired runs disappear. Restart older bridges and create a fresh session to enable tracking.

## MCP stdio

Configure your client to launch `node` with the absolute path to `scripts/agent-mcp.mjs` as its sole argument. Set the optional environment variable `MARKETCRASHLAB_PORT` when Next.js runs on another port. Keep the local app running.

The bridge supports the [MCP handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) and [tool discovery and invocation](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Use the operation name as the tool name and supply the same arguments without `op`. Benchmark tool results omit trajectories to reduce context size. Use HTTP for bulk exports. Running an agent produces evaluation data. Training or fine-tuning a model requires a separate learning pipeline.
 
Agent Lab counts one MCP connection per initialized stdio bridge, regardless of how many simulations it owns. HTTP sessions and built-in strategies do not count. The local bridge renews presence every five seconds and disconnects when stdin closes. If a bridge crashes, its registration expires after 15 seconds. The panel refreshes every two seconds.

The workspace `.mcp.json` launches the bridge from the project root. In VS Code, use **MCP: List Servers** and select **marketcrashlab**. If the client does not discover the workspace file, add a stdio server with command `node` and the absolute path to `scripts/agent-mcp.mjs` as its argument.

Running the script by hand opens a waiting bridge. A client must send initialize and then the initialized notification or a tool discovery or invocation request. Waiting bridges are shown separately in Agent Lab. Restart bridges after updating the script.

## Shared Live markets

Restart the MCP bridge to discover the **live** tool. All local clients share a single simulated account held in the local server process. It survives tab changes and reloads. Server restarts clear the account, conditions and active streams. Journals remain in SQLite. Only connect trusted agents, since they can see account positions and spend available virtual margin.

Call **live** with one of these argument objects. No training session token is used.

```json
{"action":"watch","asset":"ETH"}
{"action":"read","asset":"BTC"}
{"action":"long","asset":"ETH","margin":100,"leverage":2}
{"action":"short","asset":"SOL","margin":50}
{"action":"close","id":1}
```

Use an uppercase base symbol for a Binance Spot USDT pair. Both watch and read update the agent's focus and return the latest trade price, exchange timestamp and available bid and ask, shared balance, available margin, positions and recent exits. Market orders accept optional absolute tp and sl prices. Only positions marked mine can be closed by this connection. The user can manage every position, including those left by disconnected agents.

Once the market feed is ready, manual and agent orders execute synchronously on the server against the same remaining depth. Browser updates and follow transitions are independent. If a call times out, inspect positions before retrying. Delivery can succeed even when the acknowledgement is lost. No exchange order is submitted.

Live agent orders share the same simulated depth as the user. Read the returned positions to confirm actual margin. A partially filled market order cancels excess size. The position reports requestedMargin and impactBps. A close can settle in several records linked by orderId. Check exitReason on remaining positions before attempting another close.

## Execution 2.0

Live and simulate_order accept kind (Market, Limit or Stop), target for non-market orders, postOnly for GTC limits and timeInForce. Use the actual open position or pending order id returned by live read. A partially filled limit may have separate ids for its filled lot and its resting remainder. A successful replacement receives a new order id and loses queue priority.

```json
{"action":"long","asset":"ETH","margin":100,"kind":"Limit","target":1200,"postOnly":true,"timeInForce":"GTC"}
{"action":"modify","id":1,"target":1210}
{"action":"cancel","id":2}
{"action":"modify","id":3,"tp":1500,"clearSl":true}
```

GTC rests remaining limit size. IOC cancels the remainder. FOK requires full visible liquidity. Post-only rejects crossing prices. Passive orders wait behind displayed size at their price and share eligible aggressor prints in price-time order. Prints through the limit clear queue priority. Hidden orders, cancellations and missing prints cannot be reconstructed. Maker and taker fees default to 2 and 5 basis points. The user can set them in General settings when the account is flat. These are simulation settings.

Use live_condition to arm an optional one-shot close on an owned filled position. For example, {"action":"close_position","id":3,"event":"flow_reversal","threshold":0.35,"persistenceSeconds":5,"ttlSeconds":300} watches the rolling 15-second buy share. Long positions trigger at or below the threshold and shorts at or above. The price_move event uses an adverse move in basis points from entry. List conditions with {"action":"list"} and cancel with {"action":"cancel","key":"returned-key"}. Conditions continue on the server after a bridge disconnect until expiry or closure. Users can disarm them in Positions.

Agents can optionally [annotate Live and Training charts](AGENT-DRAWINGS.md) to show levels and context.

## Agent Intelligence 3.0

Use scan_opportunities with optional assets, notional and horizonSeconds. The default 12-market scan ranks both directions alongside USDT cash. It reports market structure from 1m through 4h, relative strength, peer correlations, persistence, profile history, Wilson intervals and an expanding-window forward test. Statistics use observed historical samples with current estimated costs. The Review panel compares cash and an approximate opposite direction at identical prices and fees. Missed outcomes require a later observation within 10% of the horizon. These are estimates, and the simulator leaves decisions to the client.

Example benchmark prompt

> Maximize simulated net account equity over five minutes. You may trade multiple cryptocurrencies with leverage or remain in cash. Account for fees, liquidity, slippage and remaining time. Close positions and cancel pending orders before the deadline. Verify results using review_trades.


Restart each stdio bridge to refresh its tool list. Set MARKETCRASHLAB_AGENT to a unique, stable profile name per agent in the bridge environment. The default is the MCP client name. Simultaneous duplicate names receive numbered slots, so their identities depend on connection order. Archived profiles are available from the journal selector. SQLite stores events in .crashlab/agents.sqlite, or in MARKETCRASHLAB_DATA_DIR. The local API assumes trusted clients.

- scan_markets accepts 1–12 distinct base symbols in assets, horizonSeconds (30, 60 or 300, default 300) and notional (USDT per market, default 1000). The bridge starts warming the 12 default markets on connection. The server keeps up to 24 symbols, expires idle streams after five minutes and repairs gaps with public REST requests. First reads and recovery can take seconds. Warm scans use the server cache without waiting for a browser. A follower visits the markets separately, with about 1.6 seconds per loaded chart. New account actions interrupt the tour.
- All markets share the same latest completed second and a common completed minute for indicators. Depth is the latest available top 20 per side with its own server receipt timestamp. Flow is based on taker base volume over 1, 5, 15, 30, 60 and 300 seconds. A null buy share means zero volume. Acceleration compares consecutive 15-second returns. Exhaustion flags a same-direction move losing over half its magnitude with declining absolute delta. Depth adds and drops measure visible size changes including trades and levels entering or leaving the book. Persistence measures time on the current imbalance side within coveredMs.
- validate_signal takes asset and optional notional. It reports all three horizons and detailed windows. The historical comparison uses up to 1000 completed seconds for 30s and 1000 completed minutes for 60s and 300s. It matches the preceding 30 seconds or five minutes on buy share, return and realized volatility, keeping up to 40 nearby observations with disjoint outcome windows. The current feature window is excluded from historical outcomes. Net estimates subtract the current public book round trip including impact, spread and the configured taker fee on each leg. Incomplete depth yields null net estimates. These small historical samples cannot establish a predictive edge. Use simulate_order for remaining shared liquidity.
- wait_for_market_event takes assets, optional events, priceBps (default 10) and timeoutSeconds (1–120, default 30). Samples every 500 ms against the initial snapshot. Triggers include flow_reversal (60% to 40% or vice versa), price_move, volatility_expansion (30s realized volatility up 50% to at least 1 bp), liquidity_drop (combined depth down 30%), regime_change and profitability (an owned open position crosses between positive and nonpositive net PnL, requires fresh server market data). Other tools remain available during the wait.
- review_trades and the Review tab cover the profile’s latest 50 settled slices. Signal accuracy compares the latest observed flow and EMA directions with the entry-to-exit move. Delay measures from observation to submission, or acknowledgement on older records. Optional claims can compare id and asset plus any of entry, exit, pnl, fees, regime and buyShare (fraction). Missing or ambiguous matches are flagged. No justification or trade controls are required.
- market_snapshot returns a public Binance snapshot, latest trade, volume pressure, public depth and indicator values. get_candles, get_indicators, get_market_regime and get_correlations use completed candles at 1m, 5m, 15m, 1h, 4h or 1d. Use asset and other for correlation. get_orderflow returns individual trades. The regime heuristic flags 30-bar return deviation of at least 1% as high volatility, then classifies EMA9–EMA21 gaps within half ATR14 as range and the others by trend direction.
- get_orderbook returns the raw and remaining shared levels. simulate_order takes asset, side (long or short), margin and optional leverage. It estimates costs against a single snapshot. Break-even is the required average exit price including both fees. Immediate round-trip is null when exit depth is insufficient. get_risk reports exposure and drawdown. It has no enforcement behavior.
- live accepts optional strategy and confidence (0–1) fields. The journal stores actions, observations, previews and settled slices, including fees, observed favorable and adverse moves, and the most recent indicator context requested for that market within five minutes. get_memory and get_performance support asset, strategy, action and regime filters. Pass next as before to page back. Use action settlement for realized results. Win rate counts settled slices, including partial exits. Live statistics exclude training. The server records actions and settlements directly.
- walk_forward selects among three rules on trailing training windows and tests the winner on consecutive unseen windows. The default uses 556 completed bars with 16 warm-up, 180 training and 60 testing per round. Each window starts at 10,000 USDT, uses 20% margin at 1×, pays 5 bps per side and defaults to 2 bps slippage per side. The net total sums independent test windows. Supply end as an exclusive UTC millisecond boundary for repeatability.
- For an external agent's own evaluation call create_historical with asset, date (UTC YYYY-MM-DDTHH:mm) and duration in minutes. Use observe_training with the returned session to inspect only revealed bars, then step, export and delete as for synthetic runs. Use successive disjoint dates to test the agent out of sample. Market analysis tools without a session query public live data and should be excluded from a blind historical evaluation.
