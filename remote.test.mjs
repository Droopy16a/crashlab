import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { privateOrigin } from "./scripts/private-origin.mjs";
test("Private guard enforces secret, tenant and bridge concurrency without forwarding secrets", async (t) => {
  const secret = crypto.randomUUID(),
    account = "sub_test";
  const seen = [];
  const mock = createServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  async function start(server) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    return server.address().port;
  }
  const port = await start(mock),
    url =
      "http://127.0.0.1:" +
      (await start(privateOrigin({ secret, account, port })));
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  const send = async (id, extra = {}, path = "/api/live") =>
    (
      await fetch(url + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + secret,
          "x-safewreck-plan": "Pro",
          "x-safewreck-account": account,
          "x-mcp-bridge": id,
          ...extra,
        },
        body: "{}",
      })
    ).status;
  assert.equal(await send(a, { authorization: "Bearer test" }), 403);
  assert.equal(await send(a, { "x-safewreck-account": "sub_other" }), 403);
  assert.equal(await send(a, {}, "/api/ask"), 403);
  assert.equal(await send(a), 200);
  assert.equal(await send(b), 403);
  assert.equal(
    await send(a, { "x-mcp-disconnect": "1" }, "/api/mcp-presence"),
    200,
  );
  assert.equal(await send(b), 200);
  assert.equal(await send(a, { "x-safewreck-plan": "Developer" }), 200);
  assert.equal(seen.length, 4);
  assert.ok(seen.every((h) => !h.authorization && !h["x-safewreck-account"]));
});
test("Bridge refuses plaintext remote URLs and incomplete remote config", () => {
  for (const url of ["http://example.org", "", "https://example.org/agents"]) {
    const r = spawnSync(process.execPath, ["scripts/agent-mcp.mjs"], {
      input: "",
      encoding: "utf8",
      env: { ...process.env, SAFEWRECK_URL: url, SAFEWRECK_TOKEN: "dummy" },
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HTTPS origin/);
  }
});
test("Remote relay authorizes bridge operations and charges only run creation", async (t) => {
  const { registerHooks } = await import("node:module");
  const hook = registerHooks({
    resolve(specifier, ctx, next) {
      if (
        specifier === "../../../billing.ts" &&
        ctx.parentURL?.includes("/api/remote/")
      )
        return {
          shortCircuit: true,
          url:
            "data:text/javascript," +
            encodeURIComponent(`
export const access=async req=>({plan:req.headers.get("authorization").slice(7),id:"sub_test"})
export const consume=async (req,feature)=>{if(feature==="custom")throw Error("monthly limit")}
`),
        };
      return next(specifier, ctx);
    },
  });
  t.after(() => hook.deregister());
  const { POST } = await import("./app/api/remote/[...path]/route.ts");
  const old = process.env;
  process.env = {
    ...old,
    SAFEWRECK_BACKEND_ACCOUNT: "sub_test",
    SAFEWRECK_BACKEND_URL: "https://backend.invalid",
    SAFEWRECK_BACKEND_SECRET: crypto.randomUUID(),
  };
  t.after(() => {
    process.env = old;
  });
  const forward = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url.href, "https://backend.invalid/api/agents");
    assert.equal(
      opts.headers.get("authorization"),
      "Bearer " + process.env.SAFEWRECK_BACKEND_SECRET,
    );
    assert.equal(opts.headers.has("cookie"), false);
    assert.equal(opts.redirect, "error");
    return Response.json({ ok: true });
  });
  const send = async (plan, op, extra = {}) =>
    (
      await POST(
        new Request("https://safewreck.invalid/api/remote/agents", {
          method: "POST",
          headers: {
            "x-mcp-bridge": crypto.randomUUID(),
            authorization: "Bearer " + plan,
            cookie: "test=secret",
          },
          body: JSON.stringify({ op, ...extra }),
        }),
      )
    ).status;
  assert.equal(await send("Free", "read"), 403);
  assert.equal(await send("Pro", "benchmark"), 403);
  assert.equal(await send("Pro", "export"), 403);
  assert.equal(await send("Team", "manual"), 400);
  assert.equal(await send("Pro", "create", { scenario: {} }), 429);
  assert.equal(await send("Developer", "benchmark"), 200);
  assert.equal(await send("Pro", "step"), 200);
  assert.equal(forward.mock.callCount(), 2);
});
