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

function isFrame(r: Layer) {
  return (
    r.visible !== false &&
    r.type.toLowerCase() === "frame" &&
    (r.width ?? 0) > 0 &&
    (r.height ?? 0) > 0
  );
}
function largest(frames: Layer[]) {
  const area = (r: Layer) => (r.width ?? 0) * (r.height ?? 0);
  return frames.reduce((best, row) => (area(row) > area(best) ? row : best));
}
export function detailFrame(rows: Layer[]) {
  const frames = rows.filter(isFrame);
  if (frames.length >= 2) return largest(frames);
}

// The overview has one full-width slot followed by two half-width slots.
// Keep the page overview for mixed content or a page exceeding that capacity.
// Never drop roots, infer a crop from a name, or render the editor canvas.
export function frameOverview(roots: Layer[], detail: Layer) {
  if (roots.length > 3 || !roots.every(isFrame)) return;
  const rest = roots.filter((row) => row.id !== detail.id);
  const portraits = roots.filter((row) => (row.height ?? 0) > (row.width ?? 0));
  const mobile = portraits.length ? largest(portraits) : undefined;
  return {
    frames: [detail, ...rest],
    mobile: mobile?.id === detail.id ? undefined : mobile,
  };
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
  if (!detail) return draw(roots, 1600);
  const layout = frameOverview(roots, detail);
  const sheet = document.createElement("div");
  sheet.className = "fig-preview";
  const overview = document.createElement("div");
  overview.className = "fig-overview";
  // Cache by root only within this preview. Large and miniature views of
  // the same frame share one render, with URLs scoped to the guest's lifetime.
  async function figure(title: string, data: Uint8Array<ArrayBuffer>) {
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
    return figure;
  }
  if (layout) {
    for (const row of layout.frames) {
      const main = row.id === detail.id;
      const mobile = row.id === layout.mobile?.id;
      const item = await figure(
        row.name,
        await draw([row], main || mobile ? 1600 : 960),
      );
      if (main || mobile) {
        const focus = item.cloneNode(true) as HTMLElement;
        focus.className = mobile ? "fig-mobile" : "fig-detail";
        sheet.append(focus);
      }
      overview.append(item);
    }
  } else {
    sheet.append(await figure(detail.name, await draw([detail], 1600)));
    overview.append(await figure(pageName, await draw(roots, 960)));
  }
  sheet.append(overview);
  return sheet;
}
