import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { decode } from "./output.ts";

type Layer = {
  id: number;
  name: string;
  type: string;
  width?: number;
  height?: number;
  visible?: boolean;
};

const png = z.object({ format: z.literal("png"), data: z.string().min(1) });

// The overview always includes *all* visible page roots, even on a board.
// Only add a detail when the page has multiple frames. Keep the largest
// readable frame, not an assumed layer name or a crop of a screenshot.
export function detailFrame(rows: Layer[]) {
  const frames = rows.filter(
    (r) =>
      r.visible !== false &&
      r.type.toLowerCase() === "frame" &&
      (r.width ?? 0) > 0 &&
      (r.height ?? 0) > 0,
  );
  if (frames.length < 2) return;
  const area = (r: Layer) => (r.width ?? 0) * (r.height ?? 0);
  return frames.reduce((best, row) => (area(row) > area(best) ? row : best));
}

export async function previewDesign(
  page: CraftPage,
  uid: number,
  pageName: string,
  rows: Layer[],
  board: boolean,
  signal: AbortSignal,
) {
  const roots = rows.filter((r) => r.visible !== false);
  if (!roots.length) throw Error("This page has no visible layers.");
  async function draw(items: Layer[], limit: number) {
    signal.throwIfAborted();
    const longest = items.reduce(
      (n, item) => Math.max(n, item.width ?? 0, item.height ?? 0),
      1,
    );
    const image = png.parse(
      await page.request("ui.render", {
        document: uid,
        ids: items.map((r) => r.id),
        scale: Math.min(2, limit / longest),
      }),
    );
    signal.throwIfAborted();
    return decode(image.data);
  }
  const detail = !board && detailFrame(roots);
  const overview = await draw(roots, detail ? 960 : 1600);
  if (!detail) return overview;
  const frame = await draw([detail], 1600);
  const sheet = document.createElement("div");
  sheet.className = "fig-preview";
  for (const [title, data] of [
    [detail.name, frame],
    [pageName, overview],
  ] as const) {
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = title;
    const img = document.createElement("img");
    const url = URL.createObjectURL(new Blob([data], { type: "image/png" }));
    signal.addEventListener("abort", () => URL.revokeObjectURL(url), {
      once: true,
    });
    img.src = url;
    img.alt = title;
    img.draggable = false;
    await img.decode();
    signal.throwIfAborted();
    figure.append(caption, img);
    sheet.append(figure);
  }
  return sheet;
}
