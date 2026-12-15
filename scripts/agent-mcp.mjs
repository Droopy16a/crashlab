#!/usr/bin/env node
// MCP stdio transport for the local simulation service. Never forwards to an exchange.
import { createInterface } from "node:readline";
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const port = process.env.MARKETCRASHLAB_PORT ?? "3000";
if (!/^\d{1,5}$/.test(port)) throw new Error("Expected a numeric local port");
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
const tools = [
  tool(
    "live",
    "Join the open Live markets tab on the user's shared simulated USDT account. Watch or read a market, place a simulated market order with explicit margin, or close your own position by id. Supply asset (base symbol e.g. ETH) except for close. Your focus is visible to the user.",
    {
      action: {
        type: "string",
        enum: ["read", "watch", "long", "short", "close"],
      },
      asset: { type: "string" },
      id: { type: "integer" },
      margin: { type: "number", minimum: 1 },
      leverage: { type: "integer", minimum: 1 },
      tp: { type: "number" },
      sl: { type: "number" },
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
    await fetch("http://127.0.0.1:" + port + "/api/mcp-presence", {
      method: "POST",
      headers: {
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
    refresh();
  }
  if (id === undefined) continue;
  if (method === "initialize") {
    const name = params?.clientInfo?.name;
    if (typeof name === "string" && name.trim())
      clientName = name.trim().slice(0, 60).toWellFormed();
    initialized = true;
    result({
      protocolVersion: versions.includes(params?.protocolVersion)
        ? params.protocolVersion
        : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "marketcrashlab", version: "1.0.0" },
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
    try {
      const response = await fetch(
        "http://127.0.0.1:" +
          port +
          (spec.name === "live" ? "/api/live" : "/api/agents"),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-mcp-name": encodeURIComponent(clientName),
            "x-mcp-bridge": bridgeId,
          },
          body: JSON.stringify({ ...args, op: spec.name }),
          redirect: "error",
          signal: AbortSignal.timeout(30000),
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
            text: "Local simulation service unavailable. Start Next.js first.",
          },
        ],
        isError: true,
      });
    }
  } else error(-32601, "Method not found");
}
clearInterval(heartbeat);
await pending;
await presence(true);
