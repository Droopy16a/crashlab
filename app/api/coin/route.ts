import { validAsset } from "../../markets";

let directory: Promise<Map<string, string>> | undefined;
let expires = 0;

async function logos() {
  const response = await fetch(
    "https://www.binance.com/bapi/asset/v2/public/asset/asset/get-all-asset",
    { signal: AbortSignal.timeout(10000), cache: "no-store" },
  );
  if (!response.ok) throw Error("Unavailable asset list");
  const data: { assetCode: string; logoUrl: string }[] = (await response.json())
    .data;
  const urls = new Map<string, string>();
  for (const { assetCode, logoUrl } of data) {
    if (logoUrl?.startsWith("https://bin.bnbstatic.com/image/"))
      urls.set(assetCode, logoUrl);
  }
  if (!urls.size) throw Error("Empty asset list");
  return urls;
}

// Serve the original image on this origin so the chart can read its pixels.
export async function GET(request: Request) {
  const asset = new URL(request.url).searchParams.get("asset");
  if (!validAsset(asset)) return new Response(null, { status: 400 });
  try {
    if (!directory || Date.now() >= expires) {
      expires = Date.now() + 3600000;
      directory = logos().catch((error) => {
        directory = undefined;
        throw error;
      });
    }
    const url = (await directory).get(asset);
    if (!url) return new Response(null, { status: 404 });
    const r = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!r.ok) throw Error("Unavailable logo");
    const bytes = new Uint8Array(await r.arrayBuffer());
    const mime =
      bytes[0] === 137 && bytes[1] === 80
        ? "image/png"
        : bytes[0] === 255 && bytes[1] === 216
          ? "image/jpeg"
          : null;
    if (!mime) return new Response(null, { status: 415 });
    return new Response(bytes, {
      headers: {
        "Content-Type": mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
