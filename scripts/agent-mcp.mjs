#!/usr/bin/env node
// MCP stdio transport for the local simulation service. Never forwards to an exchange.
import { drawingTools } from "./drawing-tools.mjs";
import { intelligenceTools } from "./intelligence-tools.mjs";
import { createInterface } from "node:readline";
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const remote = process.env.SAFEWRECK_URL;
const token = process.env.SAFEWRECK_TOKEN;
if (
  !!remote !== !!token ||
  (remote && !/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?\/?$/.test(remote))
)
  throw Error(
    "Remote Safewreck requires SAFEWRECK_URL (HTTPS origin) and SAFEWRECK_TOKEN",
  );
const agentName =
  process.env.SAFEWRECK_AGENT ?? process.env.MARKETCRASHLAB_AGENT;
const port =
  process.env.SAFEWRECK_PORT ?? process.env.MARKETCRASHLAB_PORT ?? "3000";
if (!/^\d{1,5}$/.test(port)) throw new Error("Expected a numeric local port");
const endpoint = remote
  ? new URL(remote).origin + "/api/remote"
  : "http://127.0.0.1:" + port + "/api";
const auth = remote ? { Authorization: "Bearer " + token } : {};
const session = { type: "string", description: "Session token from create" };
const environment = {
  asset: { type: "string", enum: ["BTC", "ETH", "SOL"] },
  capital: { type: "number", minimum: 100, maximum: 10000000 },
  execution: {
    type: "object",
    description:
      "Numeric execution settings such as spreadBps, slippageBps, feeBps, latency or depth.",
  },
  scenario: {
    type: "object",
    description:
      "Synthetic scenario overrides, e.g. seed, duration in minutes, event, onset, length, intensity, fault.",
  },
};
function tool(name, description, properties, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}
const asset = {
  type: "string",
  description: "Uppercase Hyperliquid perpetual base symbol e.g. ETH",
};
const interval = {
  type: "string",
  enum: ["1m", "5m", "15m", "1h", "4h", "1d"],
};
const limit = { type: "integer", minimum: 1, maximum: 1000 };
const candles = { asset, interval, limit };
const history = {
  asset,
  action: { type: "string" },
  strategy: { type: "string" },
  regime: { type: "string" },
  before: { type: "integer" },
  limit: { type: "integer", minimum: 1, maximum: 100 },
};

const assets = {
  type: "array",
  items: asset,
  minItems: 1,
  maxItems: 12,
  uniqueItems: true,
};
const notional = {
  type: "number",
  exclusiveMinimum: 0,
  maximum: 1e9,
  description: "Simulated quote size in USDT per symbol. Default 1000.",
};
const orderOptions = {
  kind: { type: "string", enum: ["Market", "Limit", "Stop"] },
  target: { type: "number", exclusiveMinimum: 0 },
  postOnly: { type: "boolean" },
  timeInForce: { type: "string", enum: ["GTC", "IOC", "FOK"] },
};
const intelligence = [
  tool(
    "scan_markets",
    "Compare synchronized Spot markets in one server read. Closed 1/5/15/30/60/300 s flow, 1m trend, breadth, depth, round-trip costs and similar historical returns. Use actual notional. Net estimates may be negative or unavailable.",
    {
      assets,
      notional,
      horizonSeconds: { type: "integer", enum: [30, 60, 300] },
    },
    ["assets"],
  ),
  tool(
    "validate_signal",
    "Inspect one market. Historical 30/60/300 s return distributions after matching flow, volatility and momentum. Check sample counts and simulated net costs. Depth changes include executions and level shifts.",
    { asset, notional },
    ["asset"],
  ),
  tool(
    "wait_for_market_event",
    "Wait up to 120s for change since call start. Defaults to any event, 30s and 10 bps. Profitability tracks open positions owned by this connection in the Live tab.",
    {
      assets,
      events: {
        type: "array",
        minItems: 1,
        items: {
          type: "string",
          enum: [
            "flow_reversal",
            "price_move",
            "volatility_expansion",
            "liquidity_drop",
            "regime_change",
            "profitability",
          ],
        },
      },
      timeoutSeconds: { type: "number", minimum: 1, maximum: 120 },
      priceBps: { type: "number", exclusiveMinimum: 0, maximum: 10000 },
    },
    ["assets"],
  ),
  tool(
    "review_trades",
    "Review up to 50 simulated exits, signal accuracy, decision delays, fees and fill quality. Optionally compare reported fields against journal records. Buy share is a fraction.",
    {
      claims: {
        type: "array",
        maxItems: 50,
        items: {
          type: "object",
          properties: {
            asset,
            id: { type: "integer" },
            entry: { type: "number" },
            exit: { type: "number" },
            fees: { type: "number" },
            pnl: { type: "number" },
            buyShare: { type: "number" },
            regime: { type: "string" },
          },
          required: ["asset", "id"],
          additionalProperties: false,
        },
      },
    },
  ),

  tool(
    "market_snapshot",
    "Hyperliquid perpetual latest trade, rolling 15s flow when covered and multi-window pressure, closed candles, indicators and regime. Use get_orderbook for executable depth.",
    candles,
    ["asset"],
  ),
  tool(
    "get_candles",
    "Completed Hyperliquid perpetual candles in chronological order. Times in UTC milliseconds.",
    candles,
    ["asset"],
  ),
  tool(
    "get_orderbook",
    "Read shared remaining and raw top 20 asks and bids [price,base quantity] and depth imbalance.",
    { asset },
    ["asset"],
  ),
  tool(
    "get_orderflow",
    "Recent individual Spot trades, aggressive buy and sell quantities, delta and buy share.",
    { asset, limit },
    ["asset"],
  ),
  tool(
    "get_indicators",
    "RSI14, EMA9/21, ATR14, VWAP20, MACD12/26/9 and 30-bar return volatility. At least 35 closed candles.",
    candles,
    ["asset"],
  ),
  tool(
    "get_correlations",
    "Pearson correlation of aligned completed candle returns.",
    { ...candles, other: asset },
    ["asset", "other"],
  ),
  tool(
    "get_market_regime",
    "Classify completed candles using EMA separation, ATR and per-bar volatility. At least 35 candles.",
    candles,
    ["asset"],
  ),
  tool(
    "simulate_order",
    "Read-only shared depth sweep with fees, fill percentage, immediate round trip and break-even exit price.",
    {
      asset,
      ...orderOptions,
      side: { type: "string", enum: ["long", "short"] },
      margin: { type: "number", minimum: 1 },
      leverage: { type: "integer", minimum: 1, maximum: 20 },
    },
    ["asset", "side", "margin"],
  ),
  tool(
    "get_risk",
    "Read-only shared simulated account exposure, equity, drawdown and isolated margin.",
    {},
  ),
  tool(
    "get_performance",
    "Persistent live settlement totals by asset, strategy and regime plus recent observations. Win rate counts settled slices.",
    history,
  ),
  tool(
    "get_memory",
    "Read prior actions, observations, previews, training steps and settlements. Use action=settlement for closed trades. Pass next as before to page back.",
    history,
  ),
  tool(
    "walk_forward",
    "Compare hold long, momentum and mean reversion on historical Hyperliquid candles. Pick using train bars then evaluate on unseen test bars. Default 556 bars, train 180, test 60, 2 bps slippage per side. Supply end UTC ms for repeatability.",
    {
      ...candles,
      train: { type: "integer" },
      test: { type: "integer" },
      end: { type: "integer" },
      slippageBps: { type: "integer" },
    },
    ["asset"],
  ),
];
const tools = [
  tool(
    "live",
    "Shared simulated USDT account on the Safewreck server. Supply asset for watch/read/long/short, margin for entries, target for Limit/Stop. Post-only requires GTC Limit. Use id to close, cancel pending or modify. Replacing pending orders loses queue priority. Filled positions allow TP/SL edits only. Live observers see your activity.",
    {
      action: {
        type: "string",
        enum: ["read", "watch", "long", "short", "close", "modify", "cancel"],
      },
      ...orderOptions,
      clearTp: { type: "boolean" },
      clearSl: { type: "boolean" },
      asset: { type: "string" },
      id: { type: "integer" },
      margin: { type: "number", minimum: 1 },
      leverage: { type: "integer", minimum: 1 },
      tp: { type: "number" },
      sl: { type: "number" },
      strategy: { type: "string", maxLength: 64 },
      confidence: { type: "number", minimum: 0, maximum: 1 },
    },
    ["action"],
  ),
  tool(
    "create",
    "Create an isolated synthetic trading simulation.",
    environment,
  ),
  tool("read", "Observe only the current simulation state.", { session }, [
    "session",
  ]),
  tool(
    "step",
    "Simulate one action and advance the clock. The current clock is required.",
    {
      session,
      clock: { type: "integer" },
      action: { type: "string", enum: ["wait", "long", "short", "flatten"] },
      fraction: { type: "number", exclusiveMinimum: 0, maximum: 1 },
      minutes: { type: "integer", minimum: 1, maximum: 240 },
      leverage: { type: "integer", minimum: 1, maximum: 20 },
    },
    ["session", "clock", "action"],
  ),
  tool(
    "export",
    "Get the report and observed transitions so far. Can be large.",
    { session },
    ["session"],
  ),
  tool("delete", "Discard a simulated environment.", { session }, ["session"]),
  tool(
    "benchmark",
    "Compare three rule-based strategies on the same synthetic prices.",
    environment,
  ),
  tool(
    "create_historical",
    "Create a historical Hyperliquid perpetual training session with public market history. Supply UTC YYYY-MM-DDTHH:mm and 1-2880 completed minutes. Use observe_training and step.",
    {
      asset,
      date: { type: "string" },
      duration: { type: "integer", minimum: 1, maximum: 2880 },
      capital: environment.capital,
      execution: environment.execution,
    },
    ["asset", "date"],
  ),
  tool(
    "observe_training",
    "Read only the visible training candles, positions and recent exits. Times are replay minute indices. Use this tool for replay instead of live tools.",
    { session, interval: { type: "integer", enum: [1, 5, 15, 60, 240] } },
    ["session"],
  ),
  ...intelligence,
  ...intelligenceTools,
  ...drawingTools,
  tool(
    "live_condition",
    "Optional one-shot server-side close on your filled position. flow_reversal triggers when 15s buy share falls to threshold for longs or rises to it for shorts (defaults .35/.65). price_move uses adverse bps from entry (default 10). Set persistenceSeconds and ttlSeconds (default 300). One rule per position and event. Cancel by key.",
    {
      action: { type: "string", enum: ["close_position", "list", "cancel"] },
      id: { type: "integer" },
      event: { type: "string", enum: ["flow_reversal", "price_move"] },
      threshold: { type: "number" },
      persistenceSeconds: { type: "integer", minimum: 0 },
      ttlSeconds: { type: "integer", minimum: 1, maximum: 86400 },
      key: { type: "string" },
    },
    ["action"],
  ),
];
const send = (message) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
let initialized = false;
const bridgeId = crypto.randomUUID();
let connected = false;
let clientName = "MCP client";
let lastTool = "";
async function presence(disconnect = false) {
  try {
    await fetch(endpoint + "/mcp-presence", {
      method: "POST",
      headers: {
        ...auth,
        "x-mcp-bridge": bridgeId,
        "x-mcp-name": encodeURIComponent(clientName),
        "x-mcp-tool": lastTool,
        "x-mcp-state": connected ? "connected" : "waiting",
        "x-mcp-disconnect": disconnect ? "1" : "0",
      },
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    // Keep serving stdio while the local app restarts.
  }
}
if (process.stdin.isTTY) {
  console.error(
    "Waiting for an MCP client on stdin. To connect an agent, launch this bridge from your MCP client using .mcp.json.",
  );
}
let pending = presence();
function refresh() {
  pending = pending.then(() => presence());
}
const heartbeat = setInterval(refresh, 5000);

const waits = new Map();
const warm = new AbortController();
for await (const line of createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    send({ id: null, error: { code: -32700, message: "Parse error" } });
    continue;
  }
  const { method, params = {}, id } = message ?? {};
  const result = (value) => send({ id, result: value });
  const error = (code, message) =>
    send({ id: id ?? null, error: { code, message } });
  if (message?.jsonrpc !== "2.0" || typeof method !== "string") {
    error(-32600, "Invalid request");
    continue;
  }
  // Some clients start tool discovery directly after initialize.
  if (
    initialized &&
    !connected &&
    (method === "notifications/initialized" ||
      (id !== undefined &&
        (method === "tools/list" || method === "tools/call")))
  ) {
    connected = true;
    void fetch(endpoint + "/live", {
      method: "POST",
      headers: {
        ...auth,
        "Content-Type": "application/json",
        "x-mcp-bridge": bridgeId,
        "x-mcp-name": encodeURIComponent(clientName),
      },
      body: JSON.stringify({ op: "warm_markets" }),
      redirect: "error",
      signal: AbortSignal.any([warm.signal, AbortSignal.timeout(25000)]),
    }).catch(() => {});
    refresh();
  }
  if (method === "notifications/cancelled")
    waits.get(params.requestId)?.abort();
  if (id === undefined) continue;
  if (method === "initialize") {
    const name = params?.clientInfo?.name;
    if (agentName?.trim())
      clientName = agentName.trim().slice(0, 60).toWellFormed();
    else if (typeof name === "string" && name.trim())
      clientName = name.trim().slice(0, 60).toWellFormed();
    initialized = true;
    result({
      protocolVersion: versions.includes(params?.protocolVersion)
        ? params.protocolVersion
        : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "safewreck", version: "1.0.0" },
    });
  } else if (method === "ping") result({});
  else if (!initialized) error(-32002, "Initialize first");
  else if (method === "tools/list") result({ tools });
  else if (method === "tools/call") {
    const spec = tools.find((t) => t.name === params?.name);
    const args = params?.arguments ?? {};
    if (
      !spec ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      Object.keys(args).some(
        (k) => !Object.hasOwn(spec.inputSchema.properties, k),
      ) ||
      spec.inputSchema.required.some((k) => !Object.hasOwn(args, k))
    ) {
      error(-32602, "Invalid tool or arguments");
      continue;
    }
    lastTool = spec.name;
    const waiting = spec.name === "wait_for_market_event";
    const ctrl = new AbortController();
    async function invoke() {
      try {
        const response = await fetch(
          endpoint +
            (spec.name === "live" ||
            spec.name === "live_condition" ||
            intelligenceTools.includes(spec) ||
            intelligence.includes(spec)
              ? "/live"
              : "/agents"),
          {
            method: "POST",
            headers: {
              ...auth,
              "Content-Type": "application/json",
              "x-mcp-name": encodeURIComponent(clientName),
              "x-mcp-bridge": bridgeId,
            },
            body: JSON.stringify({ ...args, op: spec.name }),
            redirect: "error",
            signal: AbortSignal.any([
              ctrl.signal,
              AbortSignal.timeout(waiting ? 150000 : 30000),
            ]),
          },
        );
        const data = await response.json();
        if (spec.name === "benchmark" && response.ok) {
          for (const report of data) delete report.trajectory;
        }
        result({
          content: [{ type: "text", text: JSON.stringify(data) }],
          isError: !response.ok,
        });
      } catch {
        result({
          content: [
            {
              type: "text",
              text: remote
                ? "Safewreck remote service unavailable. Check your URL and token."
                : "Local simulation service unavailable. Start Next.js first.",
            },
          ],
          isError: true,
        });
      }
    }
    if (waiting) {
      waits.set(id, ctrl);
      void invoke().finally(() => waits.delete(id));
    } else await invoke();
  } else error(-32601, "Method not found");
}
warm.abort();
for (const ctrl of waits.values()) ctrl.abort();
clearInterval(heartbeat);
await pending;
await presence(true);
