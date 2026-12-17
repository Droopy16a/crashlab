# Safewreck remote MCP

The stdio bridge can use an HTTPS Safewreck installation. The public endpoint is an authenticated POST relay for the bridge. Browser execution runs independently. No orders are sent to any exchange.

## Private origin

Use one dedicated always-on Node 24 installation per subscription. The Vercel relay only routes one subscription per installation. Do not share a simulation process between unrelated customers. Agent balances, market state, training sessions and positions are process-local. Only the journal persists when the process restarts.

1. On the private host, build Safewreck with npm ci and npm run build. Start Next.js with npm run start -- --hostname 127.0.0.1 --port 3000. Use a persistent data directory for the journal.
2. Run node scripts/private-origin.mjs alongside it, using a process manager. The guard binds 127.0.0.1:3100 by default. SAFEWRECK_GUARD_PORT changes the guard port. SAFEWRECK_PORT selects the private Next.js port.
3. Configure a TLS reverse proxy or private tunnel forwarding the three POST paths /api/agents, /api/live and /api/mcp-presence to the guard only. Preserve the authorization and x-mcp-* and x-safewreck-* headers. Keep the underlying Next.js port on loopback. Never expose it directly.
4. Configure SAFEWRECK_BACKEND_ACCOUNT with the subscription ID and SAFEWRECK_BACKEND_SECRET with at least 32 cryptographically random bytes encoded in hex. Set the same values on the guard and as private Vercel environment variables. Set SAFEWRECK_BACKEND_URL on Vercel to the HTTPS origin of the guard without a path. Never expose backend secrets to clients or commit them.

## Connecting

Use the repository's .mcp.json with node scripts/agent-mcp.mjs. Configure SAFEWRECK_URL with the public Vercel HTTPS origin and SAFEWRECK_TOKEN with your account's bearer token in the MCP client's secret storage. Restart the bridge after changes. SAFEWRECK_AGENT optionally identifies an agent. When both URL and token are absent the bridge uses the loopback installation. The legacy MARKETCRASHLAB_AGENT and MARKETCRASHLAB_PORT variables remain accepted.

The bridge sends signed-in requests to /api/remote/agents, /api/remote/live and /api/remote/mcp-presence. Pro allows a single active bridge. Developer and Team allow concurrent bridges, benchmark and export. The guard counts a connected bridge until disconnect or 15 seconds of inactivity. A new simulation consumes an allowance before forwarding, including requests that later fail at the simulation server. Do not automatically retry a timed-out order. Check state first.

The public relay requires a valid paid subscription, the configured account and an available backend. A Vercel import by itself does not provision this backend. Hosting limits can truncate long event waits or large trajectory exports. Set timeouts according to the host's limits.
