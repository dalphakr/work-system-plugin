import { z } from "zod";

export type PageRenderer =
  typeof import("../craft-kit/preview-pdf.ts").pdfPages;

const board = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});
const stored = z
  .object({
    rect: z.object({
      x0: z.number(),
      y0: z.number(),
      x1: z.number(),
      y1: z.number(),
    }),
  })
  .transform(({ rect }) => ({
    x: rect.x0,
    y: rect.y0,
    width: rect.x1 - rect.x0,
    height: rect.y1 - rect.y0,
  }))
  .pipe(board);

// The PDF renderer starts with up to 12 slots and adds more on demand.
// Only arrange a complete first batch. Paginated or overlapping boards
// must remain individually reachable in the fitted page stack.
export function artboardLayout(artboards: unknown[]) {
  if (artboards.length < 2 || artboards.length >= 12) return;
  const parsed = z.array(z.union([board, stored])).safeParse(artboards);
  if (!parsed.success) return;
  const rects = parsed.data;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const width = Math.max(...rects.map((r) => r.x + r.width)) - left;
  const height = Math.max(...rects.map((r) => r.y + r.height)) - top;
  const aspect = width / height;
  if (!Number.isFinite(aspect) || aspect <= 0) return;
  for (const [i, a] of rects.entries()) {
    if (
      rects
        .slice(i + 1)
        .some(
          (b) =>
            a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height,
        )
    )
      return;
  }
  return {
    aspect,
    slots: rects.map((r) => ({
      left: `${100 * ((r.x - left) / width)}%`,
      top: `${100 * ((r.y - top) / height)}%`,
      width: `${100 * (r.width / width)}%`,
      height: `${100 * (r.height / height)}%`,
    })),
  };
}

export async function previewPdf(
  pdf: Uint8Array,
  artboards: unknown[],
  signal: AbortSignal,
  render?: PageRenderer,
) {
  const layout = artboardLayout(artboards);
  if (!layout || !render) return pdf;

  // Reuse the kit's local decoder, page disposal and cancellation. Never
  // load a document into the editor to reconstruct a missing page layout.
  const root = document.createElement("div");
  root.className = "vc-artboards";
  await render(
    root,
    new Blob([pdf.slice().buffer], { type: "application/pdf" }),
    signal,
  );
  signal.throwIfAborted();
  const stack = root.querySelector<HTMLElement>(":scope > .craft-pages");
  if (!stack || stack.children.length !== layout.slots.length) return root;
  const pages = Array.from(
    stack.querySelectorAll<HTMLElement>(":scope > [data-page]"),
  );
  if (
    pages.length !== layout.slots.length ||
    !pages.every((p, i) => p.dataset.page === String(i + 1))
  )
    return root;
  stack.classList.add("vc-overview");
  stack.style.setProperty("--vc-aspect", String(layout.aspect));
  for (const [i, page] of pages.entries())
    Object.assign(page.style, layout.slots[i]);
  return root;
}
