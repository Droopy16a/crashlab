import { access, consume } from "../../../billing.ts";

const actions: Record<string, string[]> = {
  agents: [
    "create",
    "create_historical",
    "benchmark",
    "export",
    "step",
    "read",
    "delete",
    "observe_training",
    "draw_chart",
    "list_drawings",
    "clear_drawings",
  ],
  live: [
    "warm_markets",
    "live",
    "live_condition",
    "scan_markets",
    "validate_signal",
    "scan_opportunities",
    "wait_for_market_event",
    "review_trades",
    "get_candles",
    "get_orderflow",
    "get_indicators",
    "get_orderbook",
    "market_snapshot",
    "get_market_regime",
    "get_correlations",
    "walk_forward",
    "get_memory",
    "get_performance",
    "get_risk",
    "simulate_order",
  ],
  "mcp-presence": [],
};
const fail = (status: number, error: string) =>
  Response.json(
    { error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
export async function POST(req: Request) {
  const path = new URL(req.url).pathname.match(
    /^\/api\/remote\/(agents|live|mcp-presence)$/,
  )?.[1];
  if (!path) return fail(404, "Unknown endpoint");
  if (
    req.headers.has("origin") ||
    !/^Bearer [^\s]+$/i.test(req.headers.get("authorization") ?? "") ||
    !/^[-a-f0-9]{36}$/.test(req.headers.get("x-mcp-bridge") ?? "")
  )
    return fail(401, "Use the authenticated Safewreck bridge");
  const user = await access(req).catch(() => null);
  if (!user?.id || !["Pro", "Developer", "Team"].includes(user.plan))
    return fail(403, "A paid Safewreck subscription is required");
  const {
    SAFEWRECK_BACKEND_URL: url,
    SAFEWRECK_BACKEND_SECRET: secret,
    SAFEWRECK_BACKEND_ACCOUNT: account,
  } = process.env;
  if (
    !url ||
    !/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?\/?$/.test(url) ||
    !secret ||
    secret.length < 32 ||
    !account
  )
    return fail(503, "Private execution backend not configured");
  if (user.id !== account)
    return fail(403, "No dedicated backend assigned to this subscription");
  if (Number(req.headers.get("content-length")) > 8192)
    return fail(413, "Request too large");
  const raw = await req.text();
  if (Buffer.byteLength(raw) > 8192) return fail(413, "Request too large");
  if (path !== "mcp-presence") {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, "Expected JSON");
    }
    if (!actions[path].includes(body?.op))
      return fail(400, "Unsupported operation");
    if (["benchmark", "export"].includes(body.op) && user.plan === "Pro")
      return fail(403, "Requires Developer or Team");
    const feature =
      body.op === "create_historical"
        ? "replay"
        : body.op === "benchmark" || body.op === "create"
          ? body.scenario || body.execution
            ? "custom"
            : "preset"
          : null;
    if (feature)
      try {
        await consume(req, feature);
      } catch {
        return fail(429, "Monthly allowance unavailable");
      }
  } else if (raw) return fail(400, "Unexpected body");
  const headers = new Headers({
    "Content-Type": "application/json",
    authorization: "Bearer " + secret,
    "x-safewreck-plan": user.plan,
    "x-safewreck-account": user.id,
  });
  for (const k of ["bridge", "name", "tool", "state", "disconnect"]) {
    const v = req.headers.get("x-mcp-" + k);
    if (v) headers.set("x-mcp-" + k, v.slice(0, 1024));
  }
  try {
    const upstream = await fetch(new URL("/api/" + path, url), {
      method: "POST",
      headers,
      redirect: "error",
      cache: "no-store",
      body: raw,
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(145000)]),
    });
    if (upstream.status >= 500)
      return fail(502, "Execution backend unavailable");
    if (
      upstream.status !== 204 &&
      !upstream.headers.get("content-type")?.includes("application/json")
    )
      return fail(502, "Unexpected backend response");
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return fail(502, "Private execution backend unavailable");
  }
}
