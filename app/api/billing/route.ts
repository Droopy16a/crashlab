import { randomUUID } from "node:crypto";
import {
  access,
  amounts,
  products,
  cookie,
  setCookie,
  sign,
  stripe,
} from "../../billing.ts";
function redirect(req: Request, url: string, name?: string, value?: string) {
  const headers = new Headers({
    Location: url,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  if (name && value) headers.append("Set-Cookie", setCookie(req, name, value));
  return new Response(null, { status: 303, headers });
}
export async function POST(req: Request) {
  const origin = new URL(req.url).origin;
  if (req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  const form = await req.formData();
  const plan = String(form.get("plan"));
  try {
    if (plan === "restore") {
      const token = String(form.get("token"));
      if (
        !(
          await access(
            new Request(req.url, {
              headers: { authorization: "Bearer " + token },
            }),
          )
        ).id
      )
        throw Error();
      return redirect(req, "/pricing?success=1", "sw_access", token);
    }
    const current = await access(req);
    if (current.id) {
      const portal = await stripe("billing_portal/sessions", {
        customer: current.customer,
        return_url: origin + "/pricing",
      });
      return redirect(req, portal.url);
    }
    if (!Object.hasOwn(products, plan)) throw Error();
    const tier = plan as keyof typeof products;
    const product = await stripe(
      "products/" + products[tier] + "?expand[]=default_price",
    );
    const price = product.default_price;
    if (
      !product.active ||
      !price?.active ||
      price.unit_amount !== amounts[tier] ||
      price.currency !== "eur" ||
      price.recurring?.interval !== "month"
    )
      throw Error();
    const nonce = randomUUID();
    const session = await stripe("checkout/sessions", {
      mode: "subscription",
      "line_items[0][price]": price.id,
      "line_items[0][quantity]": "1",
      client_reference_id: nonce,
      success_url: origin + "/api/billing?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: origin + "/pricing",
    });
    return redirect(req, session.url, "sw_checkout", sign(nonce));
  } catch {
    return redirect(
      req,
      "/pricing?error=" +
        (["portal", "restore"].includes(plan) ? plan : "checkout"),
    );
  }
}
export async function GET(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get("session_id") ?? "";
    if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) throw Error();
    const session = await stripe("checkout/sessions/" + id);
    if (
      !session.client_reference_id ||
      sign(session.client_reference_id) !== cookie(req, "sw_checkout") ||
      session.status !== "complete" ||
      session.payment_status !== "paid" ||
      session.mode !== "subscription"
    )
      throw Error();
    const token = sign(session.subscription);
    if (
      !(
        await access(
          new Request(req.url, {
            headers: { authorization: "Bearer " + token },
          }),
        )
      ).id
    )
      throw Error();
    return redirect(req, "/pricing?success=1", "sw_access", token);
  } catch {
    return redirect(req, "/pricing?error=verification");
  }
}
