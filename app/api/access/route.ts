import { access, consume, usageCookie, sign } from "../../billing.ts";
async function check(req: Request, feature?: string) {
  try {
    const user =
      feature === undefined ? await access(req) : await consume(req, feature);
    const { plan, remaining, quota, id, test } = user;
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    if (feature && !id) headers.set("Set-Cookie", usageCookie(req, user.used));
    return Response.json(
      { plan, remaining, quota, id, test, token: id ? sign(id) : undefined },
      { headers },
    );
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Access check failed" },
      { status: 403 },
    );
  }
}
export function GET(req: Request) {
  return check(req);
}
export async function POST(req: Request) {
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return new Response(null, { status: 415 });
  const body = await req.json().catch(() => null);
  return check(req, body?.feature ?? "");
}
