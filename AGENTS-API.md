# Local Agent Lab

Start the local app with `npm run dev -- --hostname 127.0.0.1`. The training endpoint runs synthetic simulations. The MCP live tool shares the open Live markets account. It has no exchange credentials or order transport. The benchmark tool remains available through MCP and REST.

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

Restart the MCP bridge to discover the **live** tool. Keep one Live markets tab open on the local server. The first tab polling the server owns agent execution. Its shared simulated balance, positions and attribution reset when you reload or leave the page. A different tab can take over after six seconds of inactivity. Only connect trusted agents, since they can see account positions and spend available virtual margin.

Call **live** with one of these argument objects. No training session token is used.

```json
{"action":"watch","asset":"ETH"}
{"action":"read","asset":"BTC"}
{"action":"long","asset":"ETH","margin":100,"leverage":2}
{"action":"short","asset":"SOL","margin":50}
{"action":"close","id":1}
```

Use an uppercase base symbol for a Binance Spot USDT pair. Both watch and read update the agent's focus and return the latest trade price, exchange timestamp and available bid and ask, shared balance, available margin, positions and recent exits. Market orders accept optional absolute tp and sl prices. Only positions marked mine can be closed by this connection. The user can manage every position, including those left by disconnected agents.

Requests run in sequence in the browser using the same streamed quotes and simulation engine as manual trades. If a call times out, inspect positions before retrying. Delivery can succeed even when the acknowledgement is lost. No exchange order is submitted.

Live agent orders share the same simulated depth as the user. Read the returned positions to confirm actual margin. A partially filled market order cancels excess size. The position reports requestedMargin and impactBps. A close can settle in several records linked by orderId. Check exitReason on remaining positions before attempting another close.
