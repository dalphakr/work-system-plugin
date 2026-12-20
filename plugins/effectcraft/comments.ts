import type {
  CraftAdapter,
  CraftComment,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

const id = z.number().int().nonnegative();
export const anchor = z.object({
  comp: id,
  time: z.number().nonnegative(),
  layers: z.array(id).max(128),
});

type Point = [comp: number, seconds: number, layers: number[]];
type Open = Parameters<NonNullable<CraftAdapter["comments"]>>[2];
export type WatchTimeline = (
  points: Point[],
  path?: string,
  onFrame?: (positions: unknown) => void,
) => void;

const unit = z.number().min(0).max(1);
const positions = z.array(z.tuple([id, unit, unit, z.string().min(1)]));
const svg = "http://www.w3.org/2000/svg";

function bubble(doc: Document, count: number, time: string) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "ec-timeline-comment";
  button.title = `${count} ${count === 1 ? "comment" : "comments"} at ${time}`;
  button.setAttribute("aria-label", button.title);
  const icon = doc.createElementNS(svg, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(svg, "path");
  path.setAttribute(
    "d",
    "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z",
  );
  icon.append(path);
  button.append(icon);
  return button;
}

// Only project coordinates go to the engine. Keep the host's thread IDs and
// gesture in this file frame, separate from the canvas and rendered frames.
export function showComments(
  canvas: HTMLCanvasElement,
  watch: WatchTimeline,
  path: string | undefined,
  places: CraftComment[],
  open: Open,
  current: () => boolean,
) {
  const points: Point[] = [];
  const threads: string[] = [];
  for (const place of places) {
    const parsed = anchor.safeParse(place.data);
    if (!parsed.success || !place.id) continue;
    const { comp, time, layers } = parsed.data;
    points.push([comp, time, layers]);
    threads.push(place.id);
  }
  if (!points.length) return;

  const doc = canvas.ownerDocument;
  const layer = doc.createElement("div");
  layer.className = "ec-timeline-comments";
  canvas.after(layer);
  let active = true;

  const clear = () => {
    if (!active) return;
    active = false;
    layer.remove();
    watch([]);
  };

  watch(points, path, (frame) => {
    if (!active) return;
    layer.replaceChildren();
    if (!current()) return;
    const result = positions.safeParse(frame);
    if (!result.success) return;

    // Multiple layers or threads can refer to precisely the same ruler point.
    const groups = new Map<
      string,
      { x: number; y: number; time: string; ids: Set<string> }
    >();
    for (const [index, x, y, time] of result.data) {
      const thread = threads[index];
      if (!thread) continue;
      const key = `${x},${y}`;
      const group = groups.get(key) ?? { x, y, time, ids: new Set<string>() };
      group.ids.add(thread);
      groups.set(key, group);
    }
    for (const { x, y, time, ids } of groups.values()) {
      const button = bubble(doc, ids.size, time);
      button.setAttribute(
        "data-work-system-comment-ids",
        JSON.stringify([...ids]),
      );
      button.style.left = `${x * 100}%`;
      button.style.top = `${y * 100}%`;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (
          !event.isTrusted ||
          event.button !== 0 ||
          !event.detail ||
          !active ||
          doc.hidden ||
          !button.isConnected ||
          !layer.contains(button) ||
          !current()
        )
          return;
        const rect = button.getBoundingClientRect();
        const { clientX, clientY } = event;
        if (
          clientX < rect.left ||
          clientX >= rect.right ||
          clientY < rect.top ||
          clientY >= rect.bottom
        )
          return;
        // Forward synchronously while the real click still has user activation.
        // A rejected open may mean the file's permissions just changed.
        void open([...ids], clientX, clientY).catch(clear);
      });
      layer.append(button);
    }
  });
  return clear;
}
