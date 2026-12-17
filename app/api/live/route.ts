import { tape } from "../../market-cache.ts";
import { validAsset } from "../../markets.ts";
import { scan, waitForEvent } from "../../market-scan.ts";

import { opportunities } from "../../intelligence-opportunities.ts";
import { liveFees } from "../../live-fees.ts";
import {
  view,
  conditional,
  dispatch,
  announce,
  configure,
} from "../../live-server.ts";
import {
  journal,
  review,
  recordEvent,
  bridgeHash,
  identify,
} from "../../journal.ts";
import { marketTools, analyze } from "../../intelligence-market.ts";
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });
export function GET(req: Request) {
  const url = new URL(req.url);
  const agent = url.searchParams.get("agent");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !agent ||
    !/^[a-f0-9]{64}$/.test(agent)
  )
    return fail("Invalid local agent", 403);
  return Response.json(
    {
      review: review(agent),
      ...journal(agent, {
        limit: 15,
        before: Number(url.searchParams.get("before")) || undefined,
      }),
    },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}
export async function POST(req: Request) {
  const url = new URL(req.url),
    origin = req.headers.get("origin");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    (origin &&
      origin !== url.origin &&
      !(
        origin === url.protocol + "//" + req.headers.get("host") &&
        ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)
      )) ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return fail("Local clients only", 403);
  const body = await req.json().catch(() => null);
  if (!body) return fail("Invalid request");

  if (body.op === "evaluate") {
    try {
      return Response.json(await analyze({ ...body, op: "walk_forward" }));
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Test unavailable");
    }
  }

  try {
    if (body.op === "opportunity_preview")
      return Response.json(
        await opportunities(
          { ...body, feeBps: liveFees().feeBps },
          typeof body.agent === "string" ? body.agent : "",
          false,
        ),
      );
    if (body.op === "sync") {
      if (origin && validAsset(body.prepare))
        void tape(body.prepare).catch(() => {});
      return Response.json(view(body.version));
    }
    if (
      ["manual", "execution_settings", "cancel_condition"].includes(body.op)
    ) {
      if (!origin || req.headers.has("x-mcp-bridge"))
        return fail("Use the local workspace", 403);
      if (body.op === "execution_settings")
        return Response.json(configure(body));
      if (body.op === "cancel_condition")
        return Response.json(
          conditional(
            { action: "cancel", key: body.key },
            { id: "manual", name: "You" },
          ),
        );
      const result = await dispatch(body);
      return Response.json(result, { status: "error" in result ? 400 : 200 });
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Workspace unavailable");
  }
  const bridge = req.headers.get("x-mcp-bridge");
  if (origin || !bridge || !/^[-a-f0-9]{36}$/.test(bridge))
    return fail("Use the local MCP bridge", 403);
  const actor = bridgeHash(bridge);
  try {
    const agent = {
      id: actor,
      name: decodeURIComponent(
        req.headers.get("x-mcp-name") || "MCP client",
      ).slice(0, 60),
    };
    identify(actor, agent.name);
    if (body.op === "scan_opportunities") {
      const data = await opportunities(
        { ...body, feeBps: liveFees().feeBps },
        actor,
        true,
      );
      announce(
        actor,
        data.markets.map((m) => m.asset),
      );
      return Response.json(data);
    }
    if (body.op === "live_condition")
      return Response.json(conditional(body, agent));
    if (
      ["live", "get_orderbook", "get_risk", "simulate_order"].includes(body.op)
    ) {
      const result = await dispatch(
        { ...body, action: body.op === "live" ? body.action : body.op },
        agent,
      );
      return Response.json(result, { status: "error" in result ? 400 : 200 });
    }

    if (body.op === "warm_markets") {
      await opportunities({ feeBps: liveFees().feeBps }, "", false);
      return Response.json({ ok: true });
    }
    if (body.op === "review_trades")
      return Response.json(review(actor, body.claims));
    if (
      ["scan_markets", "validate_signal", "wait_for_market_event"].includes(
        body.op,
      )
    ) {
      const data =
        body.op === "wait_for_market_event"
          ? await waitForEvent(body, actor, req.signal)
          : await scan(body);
      for (const m of data.markets) {
        const {
          asset,
          flow,
          publicDepth,
          regime,
          ema9,
          ema21,
          rsi14,
          volatilityPct,
          asOf,
          price,
          interval,
          outcomes,
        } = m;
        recordEvent(actor, body.op, asset, {
          flow,
          publicDepth,
          regime,
          ema9,
          ema21,
          rsi14,
          volatilityPct,
          asOf,
          price,
          interval,
          outcomes,
        });
      }
      announce(
        actor,
        data.markets.map((m) => m.asset),
      );
      return Response.json(data);
    }
    if (body.op === "get_performance" || body.op === "get_memory")
      return Response.json(journal(actor, body));
    if (marketTools.includes(body.op)) {
      const analysis = await analyze(body);
      const summary = JSON.parse(JSON.stringify(analysis));
      if (summary.trades) {
        summary.count = summary.trades.length;
        delete summary.trades;
      }
      if (summary.bars) {
        summary.count = summary.bars.length;
        summary.close = summary.bars.at(-1)?.close;
        delete summary.bars;
      }
      if (Array.isArray(summary.windows))
        summary.windows = summary.windows.map(
          (w: { selected: string; outcome: unknown; start: number }) => ({
            start: w.start,
            selected: w.selected,
            outcome: w.outcome,
          }),
        );
      recordEvent(actor, body.op, body.asset, summary);
      return Response.json(analysis);
    }
  } catch (error) {
    return fail(
      error instanceof Error ? error.message : "Analysis unavailable",
    );
  }
  return fail("Unknown operation");
}
