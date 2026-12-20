import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { namedFiles, namedFonts } from "./references.ts";

type Bounds = [[number, number], [number, number]];
const png = z.object({
  pngBase64: z.string().startsWith("iVBORw0KGgo"),
  truncated: z.boolean(),
});
const labels = z.object({
  entities: z.array(
    z.object({
      geometry: z.object({
        insert: z.object({ x: z.number(), y: z.number() }),
        height: z.number(),
        value: z.string(),
      }),
    }),
  ),
});

// Only magnify details when multiple lines of small text actually form
// separate notes and title clusters near the sheet edge.
export function details(bounds: Bounds, entries: unknown): Bounds[] {
  const parsed = labels.safeParse(entries);
  if (!parsed.success) return [];
  const [[x0, y0], [x1, y1]] = bounds;
  const w = x1 - x0,
    h = y1 - y0;
  if (w <= 0 || h <= 0 || w < h) return [];
  const lines = parsed.data.entities
    .map((e) => e.geometry)
    .filter(
      (g) =>
        g.height > 0 &&
        g.height < w / 35 &&
        g.insert.x >= x0 + w * 0.68 &&
        g.insert.x < x1 &&
        g.insert.y >= y0 &&
        g.insert.y <= y1 &&
        g.value.trim(),
    );
  const windows: Bounds[] = [];
  for (const upper of [true, false]) {
    const group = lines.filter((g) => g.insert.y > y0 + h * 0.5 === upper);
    if (group.length < 2) continue;
    const pad = Math.max(...group.map((g) => g.height)) * 0.85;
    const left = Math.min(...group.map((g) => g.insert.x)) - pad;
    const low = Math.min(...group.map((g) => g.insert.y)) - pad;
    const high = Math.max(...group.map((g) => g.insert.y + g.height)) + pad;
    if (high - low > h * 0.45 || x1 - left < w * 0.06) continue;
    windows.push([
      [left, low],
      [x1 + pad * 0.25, high],
    ]);
  }
  return windows.length === 2 ? windows : [];
}

async function image(
  page: CraftPage,
  window: Bounds | null,
  side: number,
  alt: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const ratio = window
    ? (window[1][0] - window[0][0]) / (window[1][1] - window[0][1])
    : 1.6;
  const shape = Number.isFinite(ratio) && ratio > 0 ? ratio : 1.6;
  const width = Math.max(32, Math.round(side * Math.min(1, shape)));
  const height = Math.max(32, Math.round(side / Math.max(1, shape)));
  const raw = await page.request("ui.render", {
    width,
    height,
    fit: true,
    background: "#212830",
    ...(window ? { window } : {}),
  });
  const result = png.parse(raw);
  if (result.truncated)
    throw Error("CADCraft could only render part of the drawing.");
  const frame = document.createElement("img");
  frame.alt = alt;
  frame.draggable = false;
  frame.src = `data:image/png;base64,${result.pngBase64}`;
  await frame.decode();
  signal.throwIfAborted();
  return frame;
}

export async function previewDrawing(
  page: CraftPage,
  name: string,
  bounds: Bounds | null,
  warning: string | null,
  font: boolean,
  signal: AbortSignal,
) {
  const root = document.createElement("div");
  root.className = "cad-reading";
  const sheet = document.createElement("div");
  sheet.className = "cad-sheet";
  const area =
    bounds && bounds[1][0] > bounds[0][0] && bounds[1][1] > bounds[0][1]
      ? bounds
      : null;
  const main = await image(page, area, 2360, name, signal);
  sheet.append(main);
  root.append(sheet);
  if (!font) {
    const [outside, fonts] = await Promise.all([
      namedFiles(page),
      namedFonts(page),
    ]);
    signal.throwIfAborted();
    const notices: string[] = [];
    if (warning) notices.push(warning);
    if (outside.xrefs.length || outside.images.length)
      notices.push("External drawings or images are missing.");
    if (fonts.length) notices.push("Preview uses substitute fonts.");
    if (notices.length) {
      const note = document.createElement("p");
      note.textContent = notices.join(" ");
      root.append(note);
    }
    if (area) {
      const text = await page
        .execute("entities", { type: "Text", limit: 256 })
        .catch(() => null);
      const crops = details(area, text);
      if (crops.length) {
        const detail = document.createElement("div");
        detail.className = "cad-details";
        for (const rect of crops) {
          const crop = await image(
            page,
            rect,
            880,
            "Drawing detail",
            signal,
          ).catch(() => null);
          signal.throwIfAborted();
          if (crop) detail.append(crop);
        }
        if (detail.childElementCount === 2) sheet.append(detail);
      }
    }
  }
  return root;
}
