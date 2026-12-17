import {
  annotate,
  emptyLayer,
  liveLayer,
  type Layer,
} from "../../agent-drawings.ts";
import { validAsset } from "../../markets.ts";
import { recordEvent } from "../../journal.ts";
import { createHash } from "node:crypto";
import { defaultExecution, createAccount } from "../../trades.ts";
import { assets } from "../../market.ts";
import { benchmark, createRun } from "../../agents.ts";
import {
  defaults,
  historical,
  synthetic,
  validScenario,
} from "../../scenarios.ts";

type Session = {
  run: ReturnType<typeof createRun>;
  expires: number;
  owner?: string;
  displayId: string;
  drawings: Layer;
};
const sessions = new Map<string, Session>();
const ttl = 30 * 60_000;
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => reply({ error }, status);

function local(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    (!origin || origin === url.origin)
  );
}

// Read-only monitoring never renews a session or returns its bearer token.
export function GET(request: Request) {
  if (!local(request)) return fail("Local clients only", 403);
  const agent = new URL(request.url).searchParams.get("agent");
  const interval = Number(
    new URL(request.url).searchParams.get("interval") ?? 1,
  );
  if (![1, 5, 15, 60, 240].includes(interval)) return fail("Invalid interval");
  if (!agent || !/^[a-f0-9]{64}$/.test(agent)) return fail("Invalid agent");
  if (new URL(request.url).searchParams.get("drawings") === "live")
    return reply(liveLayer(agent).items);
  const now = Date.now();
  return reply(
    [...sessions.values()]
      .filter((s) => s.owner === agent && s.expires > now)
      .map((s) => ({
        id: s.displayId,
        drawings: s.drawings.items,
        ...s.run.activity(interval),
      }))
      .reverse(),
  );
}

export async function POST(request: Request) {
  if (!local(request)) return fail("Local clients only", 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return fail("Expected application/json", 415);
  if (Number(request.headers.get("content-length")) > 8192)
    return fail("Payload too large", 413);
  const payload = await request.text();
  if (payload.length > 8192) return fail("Payload too large", 413);
  try {
    const body = JSON.parse(payload);
    if (!body || typeof body !== "object" || Array.isArray(body))
      return fail("Expected an object");
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expires <= now) sessions.delete(id);
    const { op, session } = body;

    if (["draw_chart", "list_drawings", "clear_drawings"].includes(op)) {
      const bridge = request.headers.get("x-mcp-bridge");
      if (
        request.headers.get("origin") ||
        !bridge ||
        !/^[-a-f0-9]{36}$/.test(bridge)
      )
        return fail("Use the local MCP bridge", 403);
      const actor = createHash("sha256").update(bridge).digest("hex");
      const training = sessions.get(session);
      if (session !== undefined && (!training || training.owner !== actor))
        return fail("Unknown training session", 404);
      try {
        const result = annotate(
          training?.drawings ?? liveLayer(actor, op === "draw_chart"),
          body,
          training?.run.state(),
        );
        if (op === "draw_chart")
          recordEvent(actor, op, result.asset, {
            run: training?.displayId,
            mode: body.mode,
            label: result.drawing?.label,
          });
        return reply(result);
      } catch (error) {
        return fail(error instanceof Error ? error.message : "Invalid drawing");
      }
    }
    const replay = op === "create_historical";
    if (replay || op === "create" || op === "benchmark") {
      const { asset = "BTC", capital = 10000, scenario = {} } = body;
      if (
        (replay ? !validAsset(asset) : !assets.includes(asset)) ||
        !Number.isFinite(capital) ||
        capital < 100 ||
        capital > 10000000
      )
        return fail("Invalid asset or capital");
      if (
        !scenario ||
        typeof scenario !== "object" ||
        Array.isArray(scenario) ||
        Object.keys(scenario).some((k) => !Object.hasOwn(defaults, k))
      )
        return fail("Invalid scenario fields");
      const config = replay
        ? {
            ...defaults,
            source: "historical" as const,
            date: body.date,
            duration: body.duration ?? 60,
          }
        : { ...defaults, ...scenario };
      if ((!replay && config.source !== "synthetic") || !validScenario(config))
        return fail("Invalid scenario or date");
      if (op !== "benchmark" && sessions.size >= 8)
        return fail("Session capacity reached. Delete an unused session.", 429);
      const settings = body.execution ?? {};
      if (
        typeof settings !== "object" ||
        Array.isArray(settings) ||
        Object.keys(settings).some(
          (k) =>
            !Object.hasOwn(defaultExecution, k) ||
            !Number.isFinite(settings[k]),
        )
      )
        return fail("Invalid execution overrides");
      const execution = { seed: config.seed, ...settings };
      try {
        createAccount(capital, "USD", execution);
      } catch {
        return fail("Invalid execution bounds");
      }
      const dataset = replay
        ? await historical(config, request.signal, [asset])
        : synthetic(config);
      if (replay && sessions.size >= 8)
        return fail("Session capacity reached", 429);
      const inputs = [
        dataset.prices,
        asset,
        config.duration,
        capital,
        execution,
        config,
      ] as const;
      if (op === "benchmark") return reply(benchmark(...inputs));
      const run = createRun(...inputs);
      const token = crypto.randomUUID();
      const key = request.headers.get("x-mcp-bridge");
      const owner = key
        ? createHash("sha256").update(key).digest("hex")
        : undefined;
      sessions.set(token, {
        run,
        expires: now + ttl,
        owner,
        displayId: crypto.randomUUID(),
        drawings: emptyLayer(),
      });
      return reply({ session: token, state: run.state() }, 201);
    }
    const entry = sessions.get(session);
    if (!entry) return fail("Unknown or expired session", 404);
    entry.expires = now + ttl;
    const run = entry.run;
    if (op === "delete") {
      sessions.delete(session);
      return reply({ deleted: true });
    }
    if (op === "observe_training") {
      const interval = body.interval ?? 1;
      if (![1, 5, 15, 60, 240].includes(interval))
        return fail("Invalid interval");
      const observed = run.activity(interval);
      return reply({
        source: observed.source,
        state: observed.state,
        interval,
        offset: observed.offset,
        bars: observed.bars,
        positions: observed.positions,
        closed: observed.closed,
      });
    }
    if (op === "read") return reply(run.state());
    if (op === "export")
      return run.state().done
        ? reply(run.summary())
        : reply({ trajectory: run.summary().trajectory });
    if (op === "step") {
      const { action, clock, minutes, fraction, leverage } = body;
      if (!["wait", "long", "short", "flatten"].includes(action))
        return fail("Invalid action");
      if (run.state().done || clock !== run.state().clock)
        return fail(
          "Complete session or stale clock. Read before stepping.",
          409,
        );
      const result = run.step(action, minutes, fraction, leverage);
      if (entry.owner)
        recordEvent(entry.owner, "training_step", result.state.asset, {
          run: entry.displayId,
          action,
          price: result.state.price,
          clock: result.state.clock,
          equity: result.next.equity,
          reward: result.reward,
          result: result.result,
        });
      if (entry.owner && result.done) {
        const metrics = run.summary();
        recordEvent(entry.owner, "training_result", metrics.asset, {
          run: entry.displayId,
          source: metrics.scenario.source,
          dataset: metrics.dataset,
          returnPct: metrics.returnPct,
          fees: metrics.fees,
          winRate: metrics.winRate,
          equity: metrics.equity,
          maxDrawdownPct: metrics.maxDrawdownPct,
        });
      }
      return reply(result);
    }
    return fail("Unknown operation");
  } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError)
      return fail("Invalid payload or bounds");
    if (
      error instanceof Error &&
      /^(Replay|Incomplete|Hyperliquid)/.test(error.message)
    )
      return fail(error.message);
    return fail("Simulation failed", 500);
  }
}
