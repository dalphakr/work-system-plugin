import type {
  CraftComment,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

const id = z.number().int().nonnegative();
export const anchor = z.object({
  sequence: id,
  time: z.number().nonnegative(),
  clips: z.array(id).max(64),
  transitions: z.array(id).max(64),
});
const geometry = z.object({
  epoch: id,
  width: z.number().positive(),
  height: z.number().positive(),
  points: z.array(
    z.tuple([id, z.number(), z.number(), z.number().nonnegative()]),
  ),
});
type Geometry = z.output<typeof geometry>;
type Place = z.output<typeof anchor>;
type Pin = { x: number; y: number; time: number; ids: string[] };
export type OpenThreads = (
  ids: string[],
  x: number,
  y: number,
) => Promise<void>;
let epoch = 0;

// No thread identifiers, authors, labels or prose are sent to the engine.
// The index is valid only within this set and the current virtual document.
export function threadBindings(places: CraftComment[]) {
  const ids: string[] = [];
  const anchors: Place[] = [];
  const seen = new Set<string>();
  for (const { id, data } of places) {
    if (!id || seen.has(id)) continue;
    const place = anchor.safeParse(data).data;
    if (!place || !Number.isSafeInteger(place.time)) continue;
    ids.push(id);
    anchors.push(place);
    seen.add(id);
  }
  return { ids, anchors };
}

export function visiblePins(frame: Geometry, ids: string[]) {
  const groups = new Map<number, Pin>();
  for (const [index, x, y, time] of frame.points) {
    const id = ids[index];
    if (!id || x < 0 || y < 0 || x >= frame.width || y >= frame.height)
      continue;
    const pin = groups.get(time) ?? { x, y, time, ids: [] };
    if (!pin.ids.includes(id)) pin.ids.push(id);
    groups.set(time, pin);
  }
  return [...groups.values()];
}

function bubble(pin: Pin) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "film-thread";
  button.setAttribute("data-work-system-comment-ids", JSON.stringify(pin.ids));
  const secs = Math.floor(pin.time / 254016000000);
  const time = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  button.title = `${pin.ids.length} ${pin.ids.length === 1 ? "comment" : "comments"} at ${time}`;
  button.setAttribute("aria-label", button.title);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute(
    "d",
    "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z",
  );
  svg.append(path);
  button.append(svg);
  return button;
}

export function watchThreads(
  page: CraftPage,
  canvas: HTMLElement,
  path: string,
  places: CraftComment[],
  open: OpenThreads,
) {
  const { ids, anchors } = threadBindings(places);
  if (
    !ids.length ||
    canvas.dataset.preview !== "false" ||
    !canvas.parentElement
  )
    return;
  const token = ++epoch;
  const layer = document.createElement("div");
  layer.className = "film-threads";
  canvas.insertAdjacentElement("afterend", layer);
  const active = () =>
    layer.isConnected &&
    canvas.isConnected &&
    canvas.dataset.preview === "false" &&
    !canvas.inert;
  let last = "";
  const render = (event: Event) => {
    if (!active()) return;
    const raw = (event as CustomEvent).detail;
    if (typeof raw !== "string" || raw === last) return;
    let frame: Geometry;
    try {
      frame = geometry.parse(JSON.parse(raw));
    } catch {
      return;
    }
    if (frame.epoch !== token) return;
    last = raw;
    const elements = document.createDocumentFragment();
    for (const pin of visiblePins(frame, ids)) {
      const button = bubble(pin);
      // Both layer and canvas fill the same stage. Normalizing by the
      // egui viewport handles backing scale, display zoom and split panes.
      button.style.left = `${(100 * pin.x) / frame.width}%`;
      button.style.top = `${(100 * pin.y) / frame.height}%`;
      button.addEventListener("click", (click) => {
        if (
          !click.isTrusted ||
          click.button !== 0 ||
          click.detail < 1 ||
          !active() ||
          !button.isConnected ||
          raw !== last ||
          document.hidden
        )
          return;
        const { clientX: x, clientY: y } = click;
        if (document.elementFromPoint(x, y) !== button) return;
        void open([...pin.ids], x, y).catch(() => {});
      });
      elements.append(button);
    }
    layer.replaceChildren(elements);
  };
  const dispose = () => {
    canvas.removeEventListener("filmcraft:comment-frame", render);
    layer.remove();
    last = "";
  };
  canvas.addEventListener("filmcraft:comment-frame", render);
  void page
    .request("ui.timeline.comments", { epoch: token, path, places: anchors })
    .catch(dispose);
  return () => {
    dispose();
    void page
      .request("ui.timeline.comments", { epoch: ++epoch, places: [] })
      .catch(() => {});
  };
}
