import type {
  CraftComment,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

type Open = (ids: string[], x: number, y: number) => Promise<void>;
export type Located = Pick<CraftComment, "id" | "author"> & {
  page: number;
  annotation?: number;
  pages?: number[];
};
type Target = [page: number, annotation: number | null, last: number];
type Group = {
  target: Target;
  ids: string[];
  names: string[];
};
const n = z.number().finite();
const geometry = z.object({
  revision: z.number().int().positive(),
  width: n.positive(),
  height: n.positive(),
  positions: z.array(z.tuple([n.int().nonnegative(), n, n, n, n, n, n])),
});

export function initials(name: string) {
  const parts = name.trim().split(/\s+/u);
  const first = Array.from(parts[0] ?? "")[0] ?? "";
  const last =
    parts.length > 1 ? (Array.from(parts.at(-1) ?? "")[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function groupThreads(places: Located[]) {
  const grouped = new Map<string, Group>();
  const seen = new Set<string>();
  for (const p of places) {
    const name = p.author.trim();
    if (!name || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    const target: Target = [
      p.page,
      p.annotation ?? null,
      Math.max(p.page, ...(p.pages ?? [])),
    ];
    const key = target.join("/");
    const group: Group = grouped.get(key) ?? { target, ids: [], names: [] };
    group.ids.push(p.id);
    if (!group.names.includes(name)) group.names.push(name);
    grouped.set(key, group);
  }
  return [...grouped.values()];
}

// Rust emits egui logical points. Use the canvas's live CSS extent, not the
// backing texture or window.devicePixelRatio. Never clamp an offscreen anchor.
export function threadLayout(
  groups: Group[],
  frame: z.output<typeof geometry>,
  width: number,
  height: number,
) {
  const sx = width / frame.width,
    sy = height / frame.height;
  const rows: { group: Group; x: number; y: number; w: number }[] = [];
  for (const [
    slot,
    edge,
    center,
    left,
    top,
    right,
    bottom,
  ] of frame.positions) {
    const group = groups[slot];
    if (!group) continue;
    const w = 28 + 16 * (Math.min(2, group.names.length) - 1);
    const limit = Math.min(width, right * sx);
    const paper = edge * sx;
    const y = center * sy - (group.target[1] === null ? 0 : 14);
    if (
      paper > limit ||
      paper <= left * sx ||
      y < Math.max(0, top * sy) ||
      y + 28 > Math.min(height, bottom * sy)
    )
      continue;
    const outside = paper + 12;
    const x = outside + w <= limit ? outside : Math.min(limit, paper + 14) - w;
    if (x < Math.max(left * sx, 0)) continue;
    // If several marks share a line, keep each anchor's height. Extend
    // horizontally into the free margin when it is wide enough.
    let pos = x;
    for (const other of rows)
      if (
        Math.abs(y - other.y) < 28 &&
        pos < other.x + other.w &&
        pos + w > other.x
      )
        pos = other.x + other.w + 4;
    if (pos + w > limit) {
      // Some rows at the same edge have no room for two buttons. Open
      // the real threads together at the first visible anchor in this row.
      const row = rows.find(
        (other) =>
          other.group.target[0] === group.target[0] &&
          Math.abs(y - other.y) < 28 &&
          x < other.x + other.w &&
          x + w > other.x,
      );
      if (row) {
        row.group = {
          ...row.group,
          ids: [...row.group.ids, ...group.ids],
          names: [...new Set([...row.group.names, ...group.names])],
        };
        const combined = 28 + 16 * (Math.min(2, row.group.names.length) - 1);
        row.x = Math.min(row.x, limit - combined);
        row.w = combined;
        continue;
      }
      pos = x;
    }
    rows.push({ group, x: pos, y, w });
  }
  return rows;
}

export class PdfThreads {
  private revision = 0;
  private layer?: HTMLDivElement;
  private doc?: number;
  private groups: Group[] = [];
  private open?: Open;
  private valid?: () => boolean;
  private pending = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private page: CraftPage,
  ) {
    canvas.addEventListener("pdfcraft:positions", (event) => {
      if (!this.groups.length || !this.valid?.()) return this.removeLayer();
      try {
        const frame = geometry.parse(
          JSON.parse((event as CustomEvent<string>).detail),
        );
        if (frame.revision !== this.revision) return;
        this.paint(frame);
      } catch {
        this.removeLayer();
      }
    });
  }

  private removeLayer() {
    this.layer?.remove();
    this.layer = undefined;
  }

  clear() {
    const doc = this.doc;
    const revision = ++this.revision;
    this.removeLayer();
    this.groups = [];
    this.pending = false;
    this.doc = undefined;
    this.open = undefined;
    this.valid = undefined;
    if (doc !== undefined)
      void this.page
        .request("ui.workspace", { id: "markers", doc, revision, targets: [] })
        .catch(() => {});
  }

  replace(doc: number, places: Located[], open: Open, valid: () => boolean) {
    const groups = groupThreads(places);
    if (!groups.length || !valid()) {
      this.clear();
      return;
    }
    this.open = open;
    this.valid = valid;
    if (
      this.doc === doc &&
      JSON.stringify(groups) === JSON.stringify(this.groups)
    )
      return;
    this.removeLayer();
    this.groups = groups;
    this.pending = false;
    this.doc = doc;
    const revision = ++this.revision;
    void this.page
      .request("ui.workspace", {
        id: "markers",
        doc,
        revision,
        targets: groups.map((g) => g.target),
      })
      .catch(() => {
        if (this.revision === revision) this.clear();
      });
  }

  private paint(frame: z.output<typeof geometry>) {
    const parent = this.canvas.parentElement;
    if (!parent || !this.canvas.isConnected) return this.removeLayer();
    const rect = this.canvas.getBoundingClientRect();
    const rows = threadLayout(this.groups, frame, rect.width, rect.height);
    if (!rows.length) return this.removeLayer();
    const layer = this.layer ?? document.createElement("div");
    layer.className = "pdf-threads";
    if (!this.layer) parent.append(layer);
    this.layer = layer;
    const buttons = rows.map(({ group, x, y }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pdf-thread";
      button.setAttribute(
        "data-work-system-comment-ids",
        JSON.stringify(group.ids),
      );
      const [page, annotation] = group.target;
      const where =
        annotation === null
          ? `Page ${page}`
          : `Page ${page}, annotation ${annotation}`;
      button.title = `Work System comments · ${where} · ${group.names.join(", ")}`;
      button.setAttribute("aria-label", button.title);
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
      for (const name of group.names.slice(0, 2)) {
        const avatar = document.createElement("span");
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = initials(name);
        button.append(avatar);
      }
      button.addEventListener("click", (event) => {
        if (
          !event.isTrusted ||
          !event.detail ||
          this.pending ||
          !button.isConnected ||
          frame.revision !== this.revision ||
          !this.valid?.() ||
          !this.open
        )
          return;
        const bounds = button.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          return;
        this.pending = true;
        void this.open([...group.ids], event.clientX, event.clientY)
          .catch(() => {})
          .finally(() => {
            if (frame.revision === this.revision) this.pending = false;
          });
      });
      return button;
    });
    layer.replaceChildren(...buttons);
  }
}
