import { createHash, randomUUID } from "node:crypto";
import { validAsset } from "../../markets.ts";
import type { Command } from "../../live.ts";

// One browser owns the live account. Never redeliver a dispatched trade,
// even if its acknowledgement is lost.
let host = "",
  seen = 0;
const pending = new Map<
  string,
  { command: Command; sent: boolean; finish: (response: Response) => void }
>();
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });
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
  const now = Date.now();
  if (body.op === "poll") {
    if (typeof body.tab !== "string" || !/^[-a-f0-9]{36}$/.test(body.tab))
      return fail("Invalid tab");
    if (host !== body.tab) {
      if (now - seen < 6000)
        return fail("Live agents are attached to another tab", 409);
      for (const item of pending.values())
        item.finish(
          fail("Live tab changed. Check positions before retrying.", 409),
        );
      host = body.tab;
    }
    seen = now;
    if (body.ack) {
      const item = pending.get(body.ack.key);
      if (item?.sent && body.ack.result)
        item.finish(
          Response.json(body.ack.result, {
            status: body.ack.result.error ? 400 : 200,
          }),
        );
    }
    const first = pending.values().next().value;
    if (!first || first.sent) return Response.json(null);
    first.sent = true;
    return Response.json(first.command);
  }
  const bridge = req.headers.get("x-mcp-bridge");
  if (
    origin ||
    body.op !== "live" ||
    !bridge ||
    !/^[-a-f0-9]{36}$/.test(bridge)
  )
    return fail("Use the local MCP bridge", 403);
  const { action, asset, id, margin, leverage, tp, sl } = body;
  if (
    !["watch", "read", "long", "short", "close"].includes(action) ||
    (action === "close" ? !Number.isSafeInteger(id) : !validAsset(asset))
  )
    return fail("Supply a base asset such as BTC, or a position id for close");
  if (!host || now - seen >= 6000)
    return fail("Open Live markets in the browser first", 409);
  if (pending.size >= 12) return fail("Live workspace busy", 429);
  const key = randomUUID();
  let name;
  try {
    name = decodeURIComponent(
      req.headers.get("x-mcp-name") || "MCP client",
    ).slice(0, 60);
  } catch {
    return fail("Invalid name");
  }
  const agent = { id: createHash("sha256").update(bridge).digest("hex"), name };
  const command = {
    key,
    agent,
    action,
    asset,
    id,
    margin,
    leverage,
    tp,
    sl,
    expires: now + 15000,
  };
  return new Promise<Response>((resolve) => {
    const timer = setTimeout(
      () =>
        finish(
          fail("Live request timed out. Check positions before retrying.", 504),
        ),
      17000,
    );
    function finish(response: Response) {
      clearTimeout(timer);
      pending.delete(key);
      resolve(response);
    }
    pending.set(key, { command, sent: false, finish });
  });
}
