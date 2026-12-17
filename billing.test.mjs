import test from "node:test";
import assert from "node:assert/strict";
process.env.STRIPE_SECRET_KEY = "sk_test_mock";
const { access, consume, products, sign, usageCookie } =
  await import("./app/billing.ts");

const req = (cookie = "") =>
  new Request("https://safewreck.vercel.app/api/billing?session_id=cs_test_X", {
    headers: { cookie },
  });
test("Free plans have a monthly preset limit and no premium actions", async () => {
  assert.equal((await consume(req(), "preset")).remaining, 9);
  for (const feature of ["custom", "replay", "export"])
    await assert.rejects(consume(req(), feature));
  await assert.rejects(consume(req(usageCookie(req(), 10)), "preset"));
  assert.equal((await access(req("sw_access=sub_fake.bad"))).plan, "Free");
});
test("Checkout binds the browser and verifies the price and subscription status", async (t) => {
  process.env.STRIPE_SECRET_KEY = "sk_test_mock";
  const { GET: callback } = await import("./app/api/billing/route.ts");
  const sub = {
    status: "active",
    livemode: false,
    customer: "cus_A",
    items: {
      data: [
        {
          price: {
            active: true,
            product: products.Pro,
            unit_amount: 1999,
            currency: "eur",
            recurring: { interval: "month" },
          },
        },
      ],
    },
  };
  t.mock.method(globalThis, "fetch", async (path) =>
    Response.json(
      path.includes("checkout")
        ? {
            status: "complete",
            payment_status: "paid",
            client_reference_id: "xyz",
            mode: "subscription",
            subscription: "sub_1",
          }
        : sub,
    ),
  );
  assert.equal(
    (await callback(req())).headers.get("location"),
    "/pricing?error=verification",
  );
  const res = await callback(req("sw_checkout=" + sign("xyz")));
  assert.equal(res.headers.get("location"), "/pricing?success=1");
  const paid = req(res.headers.get("set-cookie"));
  assert.equal((await access(paid)).quota, 200);
  await assert.rejects(consume(paid, "export"));
  sub.status = "canceled";
  assert.equal((await access(paid)).plan, "Free");
});
