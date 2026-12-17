import { access } from "../../billing.ts";
import { archive } from "../../archive";
import { validAsset } from "../../markets";
import { type Asset } from "../../market";

let busy = false;
export async function GET(request: Request) {
  if ((await access(request)).plan === "Free")
    return Response.json({ error: "Replay requires Pro." }, { status: 403 });
  const url = new URL(request.url);
  const asset = url.searchParams.get("asset") as Asset;
  const from = Number(url.searchParams.get("from")),
    duration = Number(url.searchParams.get("duration"));
  if (
    !validAsset(asset) ||
    !Number.isSafeInteger(from) ||
    from % 60000 ||
    from < Date.UTC(2017, 6) ||
    !Number.isInteger(duration) ||
    duration < 1 ||
    duration > 60 ||
    from + duration * 60000 > Date.now()
  )
    return Response.json(
      { error: "Choose 1–60 completed minutes." },
      { status: 400 },
    );
  if (busy)
    return Response.json(
      { error: "Another trade archive is loading. Try again shortly." },
      { status: 429 },
    );
  busy = true;
  try {
    return Response.json(await archive(asset, from, duration, request.signal), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Archive unavailable.",
      },
      { status: 502 },
    );
  } finally {
    busy = false;
  }
}
