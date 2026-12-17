import { archives, identify, bridgeHash, disconnect } from "../../journal.ts";
import { createHash } from "node:crypto";
const clients = new Map<
  string,
  { until: number; connected: boolean; name: string; tool: string }
>();
function expire() {
  const now = Date.now();
  for (const [id, { until }] of clients) if (until <= now) clients.delete(id);
}
function local(request: Request) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(request.url).hostname,
  );
}
export function GET(request: Request) {
  if (!local(request)) return new Response(null, { status: 403 });
  expire();
  const agents = [...clients].flatMap(([key, client]) =>
    client.connected
      ? [
          {
            id: createHash("sha256").update(key).digest("hex"),
            name: client.name,
            tool: client.tool,
          },
        ]
      : [],
  );
  return Response.json(
    {
      count: agents.length,
      waiting: clients.size - agents.length,
      agents,
      archives: archives(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!local(request) || request.headers.has("origin"))
    return new Response(null, { status: 403 });
  const id = request.headers.get("x-mcp-bridge");
  if (!id || !/^[-a-f0-9]{36}$/.test(id))
    return new Response(null, { status: 400 });
  expire();
  let name;
  try {
    name = decodeURIComponent(request.headers.get("x-mcp-name") ?? "").slice(
      0,
      60,
    );
  } catch {
    return new Response(null, { status: 400 });
  }
  if (request.headers.get("x-mcp-disconnect") === "1") {
    clients.delete(id);
    disconnect(bridgeHash(id));
  } else {
    if (request.headers.get("x-mcp-state") !== "waiting")
      identify(bridgeHash(id), name || "MCP client");
    clients.set(id, {
      name: name || "MCP client",
      tool: request.headers.get("x-mcp-tool")?.slice(0, 24) ?? "",
      until: Date.now() + 15000,
      connected: request.headers.get("x-mcp-state") !== "waiting",
    });
  }
  return new Response(null, { status: 204 });
}
