import { validAsset } from "../../markets";

export async function GET(request: Request) {
  const asset = new URL(request.url).searchParams.get("asset");
  if (!validAsset(asset)) return new Response(null, { status: 400 });
  try {
    const r = await fetch(
      "https://app.hyperliquid.xyz/coins/" + encodeURIComponent(asset) + ".svg",
      {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
      },
    );
    if (!r.ok) throw Error("Unavailable logo");
    if (!r.headers.get("content-type")?.startsWith("image/svg+xml"))
      return new Response(null, { status: 404 });
    return new Response(r.body, {
      headers: {
        "Content-Type": "image/svg+xml",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
        "Content-Disposition": "attachment; filename=coin.svg",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
