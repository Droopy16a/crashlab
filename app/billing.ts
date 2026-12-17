import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
export const plans = { Free: 10, Pro: 200, Developer: 1000, Team: 5000 };
export type Plan = keyof typeof plans;
export const products = {
  Pro: process.env.STRIPE_PRO_PRODUCT || "prod_VpSsPspJ6TuPdl",
  Developer: process.env.STRIPE_DEVELOPER_PRODUCT || "prod_VpSspaxFBAYXBj",
  Team: process.env.STRIPE_TEAM_PRODUCT || "prod_VpSs7pVUEk7oza",
};
export const amounts = { Pro: 1999, Developer: 4999, Team: 14900 };
const key = process.env.STRIPE_SECRET_KEY;
const secret = process.env.SAFEWRECK_SESSION_SECRET || key || randomUUID();
export const test = !key?.startsWith("sk_live_");
export async function stripe(path: string, body?: Record<string, string>) {
  if (!key) throw Error("Stripe is not configured");
  const res = await fetch("https://api.stripe.com/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + key },
    body: body ? new URLSearchParams(body) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error("Stripe request failed");
  return res.json();
}
export function sign(value: string) {
  return (
    value + "." + createHmac("sha256", secret).update(value).digest("base64url")
  );
}
function verify(token: string) {
  const [value] = token.split(".");
  const expected = Buffer.from(sign(value)),
    given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(expected, given)
    ? value
    : "";
}
export function cookie(req: Request, name: string) {
  return (
    req.headers
      .get("cookie")
      ?.split(/;\s*/)
      .find((x) => x.startsWith(name + "="))
      ?.slice(name.length + 1) ?? ""
  );
}
export function setCookie(req: Request, name: string, value: string) {
  return (
    name +
    "=" +
    value +
    "; HttpOnly; Path=/; SameSite=Lax; Max-Age=31536000" +
    (new URL(req.url).protocol === "https:" ? "; Secure" : "")
  );
}
const month = () => new Date().toISOString().slice(0, 7);
export async function access(req: Request) {
  const token =
    req.headers.get("authorization")?.replace(/^Bearer /i, "") ??
    cookie(req, "sw_access");
  const id = verify(token);
  let plan: Plan = "Free",
    used = 0,
    customer = "";
  if (/^sub_[A-Za-z0-9]+$/.test(id)) {
    const sub = await stripe("subscriptions/" + id);
    const price = sub.items.data[0]?.price;
    const matched = (Object.keys(products) as (keyof typeof products)[]).find(
      (p) =>
        price?.product === products[p] &&
        price?.unit_amount === amounts[p] &&
        price?.currency === "eur" &&
        price.recurring?.interval === "month",
    );
    if (matched && sub.status === "active" && sub.livemode === !test) {
      plan = matched;
      customer = sub.customer;
      used =
        sub.metadata?.month === month() ? Number(sub.metadata.used) || 0 : 0;
    }
  } else {
    const [period, n] = verify(cookie(req, "sw_usage")).split(":");
    if (period === month()) used = Number(n) || 0;
  }
  return {
    plan,
    id: customer ? id : "",
    customer,
    used,
    quota: plans[plan],
    remaining: Math.max(0, plans[plan] - used),
    test,
  };
}
export async function consume(req: Request, feature: string) {
  const user = await access(req);
  if (!["preset", "custom", "replay", "export"].includes(feature))
    throw Error("Unknown simulation type");
  if (feature === "export") {
    if (user.plan !== "Developer" && user.plan !== "Team")
      throw Error("Full exports require Developer or Team.");
    return user;
  }
  if (feature !== "preset" && user.plan === "Free")
    throw Error("Advanced replay and custom scenarios require Pro or higher.");
  if (!user.remaining) throw Error("Monthly simulation limit reached.");
  user.used++;
  user.remaining--;
  if (user.id)
    await stripe("subscriptions/" + user.id, {
      "metadata[month]": month(),
      "metadata[used]": String(user.used),
    });
  return user;
}
export function usageCookie(req: Request, used: number) {
  return setCookie(req, "sw_usage", sign(month() + ":" + used));
}
