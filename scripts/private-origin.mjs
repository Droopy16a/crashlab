#!/usr/bin/env node
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";

// Run one guard per private simulation origin. The concurrency lease belongs
// here, where all requests for this account meet, rather than in a lambda.
export function privateOrigin({ secret, account, port = 3000 }) {
  if (
    !secret ||
    secret.length < 32 ||
    !account ||
    !/^\d{1,5}$/.test(String(port))
  )
    throw Error(
      "Set SAFEWRECK_BACKEND_ACCOUNT, SAFEWRECK_BACKEND_SECRET (32+ characters), and a valid port",
    );
  const expected = Buffer.from("Bearer " + secret);
  const leases = new Map();
  return createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    function fail(code, error) {
      res.writeHead(code);
      res.end(JSON.stringify({ error }));
    }
    const auth = Buffer.from(req.headers.authorization ?? "");
    const key = req.headers["x-mcp-bridge"];
    const plan = req.headers["x-safewreck-plan"];
    if (
      req.method !== "POST" ||
      req.headers.origin ||
      !/^\/api\/(agents|live|mcp-presence)$/.test(req.url) ||
      auth.length !== expected.length ||
      !timingSafeEqual(auth, expected) ||
      account !== req.headers["x-safewreck-account"] ||
      !["Pro", "Developer", "Team"].includes(plan) ||
      !/^[-a-f0-9]{36}$/.test(key)
    )
      return fail(403, "Unauthorized");
    const now = Date.now();
    for (const [id, until] of leases) if (until <= now) leases.delete(id);
    const presence = req.url === "/api/mcp-presence";
    if (presence && req.headers["x-mcp-disconnect"] === "1") leases.delete(key);
    else if (!presence || req.headers["x-mcp-state"] !== "waiting") {
      if (plan === "Pro" && [...leases.keys()].some((id) => id !== key))
        return fail(403, "Multiple agents require Developer or Team");
      leases.set(key, now + 15000);
    }
    const headers = { "content-type": "application/json" };
    for (const field of ["bridge", "name", "tool", "state", "disconnect"]) {
      const name = "x-mcp-" + field;
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return fail(413, "Request too large");
        chunks.push(chunk);
      }
      const ctrl = new AbortController();
      res.once("close", () => ctrl.abort());
      const upstream = await fetch("http://127.0.0.1:" + port + req.url, {
        method: "POST",
        headers,
        redirect: "error",
        body: Buffer.concat(chunks),
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(143000)]),
      });
      if (
        upstream.status !== 204 &&
        !upstream.headers.get("content-type")?.includes("application/json")
      )
        return fail(502, "Unexpected response from simulation service");
      const data = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status);
      res.end(data);
    } catch {
      fail(502, "Simulation service unavailable");
    }
  });
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  privateOrigin({
    secret: process.env.SAFEWRECK_BACKEND_SECRET,
    account: process.env.SAFEWRECK_BACKEND_ACCOUNT,
    port: process.env.SAFEWRECK_PORT ?? 3000,
  }).listen(Number(process.env.SAFEWRECK_GUARD_PORT ?? 3100), "127.0.0.1");
}
