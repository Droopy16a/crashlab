import { validAsset } from "./markets.ts";

export type Annotation = {
  id: string;
  asset: string;
  mode: "trend" | "horizontal" | "rectangle" | "arrow" | "brush" | "note";
  points: { price: number; time: number }[];
  label?: string;
  at: number;
};
export type Layer = { items: Annotation[]; updated: number };
export function emptyLayer(): Layer {
  return { items: [], updated: 0 };
}
const layers = new Map<string, Layer>();
export function liveLayer(owner: string, writing = false) {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [id, layer] of layers)
    if (layer.updated < cutoff) layers.delete(id);
  const layer = layers.get(owner) ?? emptyLayer();
  if (writing && !layers.has(owner)) {
    if (layers.size >= 64) throw Error("Drawing capacity reached");
    layers.set(owner, layer);
  }
  return layer;
}
export function annotate(
  layer: Layer,
  input: Record<string, unknown>,
  run?: { asset: string; visible: number },
) {
  const { asset, mode, op, points, label, id } = input;
  if (!validAsset(asset) || (run && run.asset !== asset))
    throw Error("Invalid drawing asset");
  if (op === "list_drawings")
    return {
      asset,
      drawings: layer.items.filter((item) => item.asset === asset),
    };
  if (op === "clear_drawings") {
    if (id !== undefined && (typeof id !== "string" || !id))
      throw Error("Invalid drawing id");
    const before = layer.items.length;
    layer.items = layer.items.filter(
      (item) => item.asset !== asset || (id !== undefined && item.id !== id),
    );
    return { asset, removed: before - layer.items.length };
  }
  if (
    op !== "draw_chart" ||
    !(
      mode === "horizontal" ||
      mode === "trend" ||
      mode === "rectangle" ||
      mode === "brush" ||
      mode === "arrow" ||
      mode === "note"
    )
  )
    throw Error("Unknown drawing mode");
  const single = mode === "horizontal" || mode === "note";
  if (
    !Array.isArray(points) ||
    points.length < (single ? 1 : 2) ||
    points.length > (single ? 1 : mode === "brush" ? 64 : 2)
  )
    throw Error("Invalid number of drawing points");
  if (
    (label !== undefined || mode === "note") &&
    (typeof label !== "string" || !label.trim() || label.length > 96)
  )
    throw Error("Use a caption of 1–96 characters");
  const at = Date.now(),
    anchor = run ? run.visible - 1 : at;
  const normalized = points.map((p) => {
    if (!p || !Number.isFinite(p.price) || p.price <= 0 || p.price > 1e15)
      throw Error("Invalid drawing price");
    const time = p.time === undefined ? anchor : p.time;
    if (
      !Number.isFinite(time) ||
      (run ? time < 0 || time > anchor : time < 1e12 || time > at + 86400000)
    )
      throw Error(
        run ? "Use revealed training bar times" : "Use UTC milliseconds",
      );
    return { price: p.price as number, time: time as number };
  });
  if (layer.items.length >= 64)
    throw Error("Clear older drawings before adding more");
  const drawing: Annotation = {
    id: crypto.randomUUID(),
    asset,
    mode,
    points: normalized,
    label: typeof label === "string" ? label.trim() : undefined,
    at,
  };
  layer.items.push(drawing);
  layer.updated = at;
  return { asset, drawing };
}
