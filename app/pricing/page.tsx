"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  IconActivity,
  IconArrowLeft,
  IconArrowUpRight,
  IconCheck,
  IconCopy,
  IconLock,
  IconPlayerPlay,
  IconChartCandle,
  IconCode,
  IconUsers,
} from "@tabler/icons-react";
import "./pricing.css";

const plans = [
  {
    name: "Free",
    price: "0",
    quota: "10",
    icon: IconPlayerPlay,
    features: [
      "Live market charts",
      "Simulated trading",
      "Preset market events",
      "Basic reports and local MCP",
    ],
  },
  {
    name: "Pro",
    price: "19.99",
    quota: "200",
    icon: IconChartCandle,
    features: [
      "Everything in Free",
      "Custom crash scenarios",
      "Historical market replay",
      "Remote MCP and journal with private backend",
    ],
  },
  {
    name: "Developer",
    price: "49.99",
    quota: "1,000",
    icon: IconCode,
    features: [
      "Everything in Pro",
      "CSV trade history",
      "JSON reports and datasets",
      "Multi-agent API and benchmarks with private backend",
    ],
  },
  {
    name: "Team",
    price: "149",
    quota: "5,000",
    icon: IconUsers,
    features: [
      "Everything in Developer",
      "Higher simulation allowance",
      "Shared workspace and private tests planned",
      "CI and priority support planned",
    ],
  },
];
type Access = {
  plan: string;
  remaining: number;
  quota: number;
  token?: string;
  test: boolean;
};
function Account({ info }: { info: Access }) {
  const [copied, status] = useState("");
  return (
    <div className="sw-account glass">
      <div className="sw-row">
        <div>
          <strong>{info.plan} plan</strong>
          <p>
            {info.remaining.toLocaleString("en-US")} of{" "}
            {info.quota.toLocaleString("en-US")} simulations remaining
          </p>
        </div>
        {info.token && (
          <form action="/api/billing" method="post">
            <button name="plan" value="portal">
              Manage billing <IconArrowUpRight size={16} />
            </button>
          </form>
        )}
      </div>
      {info.token ? (
        <details>
          <summary>Private access token</summary>
          <p>
            Keep a private copy to restore access on another device. Anyone with
            this token can use your plan.
          </p>
          <div className="sw-row">
            <input
              aria-label="Private access token"
              type="password"
              readOnly
              value={info.token}
              onFocus={(e) => e.target.select()}
            />
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(info.token!);
                  status("Copied");
                } catch {
                  status("Select the token and copy manually.");
                }
              }}
            >
              <IconCopy size={16} />
              Copy
            </button>
          </div>
          <span role="status">{copied}</span>
        </details>
      ) : (
        <details>
          <summary>Already subscribed? Restore access</summary>
          <form action="/api/billing" method="post" className="sw-row">
            <input
              type="password"
              name="token"
              autoComplete="off"
              placeholder="Private access token"
              aria-label="Private access token"
              required
            />
            <button name="plan" value="restore">
              Restore
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
export default function Pricing() {
  const [info, setInfo] = useState<Access>();
  const [error, warn] = useState("");
  const [success, complete] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/access", { signal: ctrl.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!ctrl.signal.aborted) {
          setInfo(data);
          const query = new URLSearchParams(location.search);
          const failed = query.get("error");
          if (failed)
            warn(
              new Map([
                ["checkout", "Checkout is unavailable. Try again later."],
                [
                  "restore",
                  "We couldn’t restore access. Check your private token.",
                ],
                [
                  "portal",
                  "The billing portal is unavailable. Try again later.",
                ],
                [
                  "verification",
                  "Payment verification is pending. Refresh to check your plan.",
                ],
              ]).get(failed) ?? "Please try again.",
            );
          if (query.get("success") === "1" && data.token) complete(true);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          warn("Plan information is unavailable. Refresh to try again.");
      });
    return () => ctrl.abort();
  }, []);
  return (
    <div className="sw-pricing">
      <div className="ambient" aria-hidden>
        <div className="mesh">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className={"node node-" + n} />
          ))}
        </div>
      </div>
      <div className="sw-wrap">
        <div className="sw-head">
          <Link href="/">
            <IconActivity size={31} />
            Safewreck
          </Link>
          <Link href="/">
            <IconArrowLeft size={17} />
            Workspace
          </Link>
        </div>
        <div role="main">
          <div className="sw-intro">
            <h1>Choose your plan</h1>
            <p>All prices in EUR. Paid plans renew monthly.</p>
            {info?.test && (
              <span className="sw-test">
                Stripe test mode · No real charges
              </span>
            )}
            {success && (
              <p role="status">
                Your plan is active. Save your private access token below.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
          <div className="sw-plans">
            {plans.map(({ name, price, quota, features, icon: Icon }) => {
              const current = info?.plan.toLowerCase() === name.toLowerCase();
              return (
                <div key={name} className="sw-card glass" data-plan={name}>
                  <h2>
                    <Icon size={22} stroke={1.6} />
                    {name}
                  </h2>
                  <div className="sw-price">
                    €{price}
                    <span>/ month</span>
                  </div>
                  <div className="sw-quota">{quota} simulations / month</div>
                  {current ? (
                    <Link className="sw-action" href="/">
                      Current plan <IconArrowUpRight size={16} />
                    </Link>
                  ) : name === "Free" ? (
                    <Link className="sw-action" href="/">
                      Open workspace
                    </Link>
                  ) : (
                    <form action="/api/billing" method="post">
                      <button
                        className="sw-action"
                        disabled={!info}
                        name="plan"
                        value={info?.token ? "portal" : name}
                      >
                        {info?.token ? "Change plan" : "Choose " + name}
                        <IconArrowUpRight size={16} />
                      </button>
                    </form>
                  )}
                  <ul>
                    {features.map((f) => (
                      <li key={f}>
                        <IconCheck size={16} />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          <div className="sw-below">
            <div>
              <strong>
                <IconLock size={16} />
                Stripe Checkout
              </strong>
              <p>
                Subscriptions cover simulator access. All trades use virtual
                funds. Remote MCP agents require a private backend.
              </p>
            </div>
            {info && <Account info={info} />}
          </div>
        </div>
      </div>
    </div>
  );
}
