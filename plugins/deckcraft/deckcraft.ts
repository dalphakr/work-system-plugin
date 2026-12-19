import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  CraftPlace,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { checkPackage } from "./package-format.ts";

export const formats: Record<string, CraftFormat> = {
  deckcraft: { save: "app" },
  pptx: { save: "app" },
  potx: { save: "app" },
  ppsx: { save: "app" },
  // Legacy native files migrate on write. Outlines and binary decks import as new presentations.
  slidecraft: {},
  ppt: {},
  pot: {},
  pps: {},
  txt: {},
  md: {},
  rtf: {},
};
const id = z.number().int().nonnegative();
const slide = z.object({
  index: id,
  id,
  title: z.string(),
  layout: z.string(),
  notes: z.string(),
  hidden: z.boolean(),
  animations: id,
  shapes: id,
});
const presentation = z.object({
  path: z.string().nullable(),
  dirty: z.boolean(),
  undo: z.string().nullable(),
  redo: z.string().nullable(),
  slides: z.array(slide),
  theme: z.string().nullable(),
  slideSize: z.array(z.number()),
  selection: z.object({
    slide: id,
    shapes: z.array(id),
    slides: z.array(id),
    target: z.object({ kind: z.string() }),
    text: z.unknown().nullable(),
  }),
});
const ui = z.object({
  documents: z.array(z.object({ path: z.string().nullable() })),
  status: z.string().nullish(),
  dialog: z.string().nullish(),
  backstage: z.string().nullish(),
  showing: z.object({ slide: id, step: id }).nullish(),
});
const shape = z.object({
  id,
  kind: z.string(),
  name: z.string(),
  text: z.string().optional(),
  altText: z.string().optional(),
  box: z.array(z.number()),
  hidden: z.boolean().optional(),
  table: z.object({ cells: z.array(z.array(z.string())) }).optional(),
  chart: z.object({ title: z.string().nullish(), type: z.string() }).optional(),
  children: z.array(z.unknown()).optional(),
});
const detail = z.object({ id, shapes: z.array(z.unknown()), comments: id });
const place = z.object({
  slideId: id,
  shapeIds: z.array(id).max(100),
  slideIds: z.array(id).max(100).optional(),
});
const commands = z.array(
  z.object({ id: z.string(), shortcut: z.string().nullish() }),
);

const state = async (page: CraftPage) => ui.parse(await page.uiInspect({}));
const inspect = async (page: CraftPage) =>
  presentation.parse(await page.docInspect({}));
async function current(page: CraftPage) {
  const [doc, screen] = await Promise.all([inspect(page), state(page)]);
  const active = doc.slides[screen.showing?.slide ?? doc.selection.slide];
  const selection =
    screen.showing || doc.selection.target.kind !== "slides"
      ? []
      : doc.selection.shapes;
  return { doc, screen, active, selection };
}
async function contents(page: CraftPage, item: z.output<typeof slide>) {
  const data = detail.parse(
    await page.execute("slide.inspect", { index: item.index }),
  );
  if (data.id !== item.id) throw new Error("The slide changed.");
  const shapes: z.output<typeof shape>[] = [];
  function visit(list: unknown[]) {
    for (const value of list) {
      const object = shape.parse(value);
      shapes.push(object);
      if (object.children) visit(object.children);
    }
  }
  visit(data.shapes);
  return { shapes, comments: data.comments };
}

type Source = {
  name: string;
  path: string | null;
  writableFormat: boolean;
  detached: boolean;
};
// Each Work System File/Preview frame loads a fresh adapter module.
let readOnly = false;
let repairedName: string | undefined;
const previews = new WeakSet<CraftPage>();
const sources = new WeakMap<CraftPage, Source>();
function canvas() {
  const node = document.getElementById("deckcraft_canvas");
  if (!(node instanceof HTMLCanvasElement))
    throw new Error("DeckCraft canvas unavailable.");
  return node;
}
// DeckCraft also has a New command in its palette. Never associate the other
// document with the linked file's Agent context, comments or writes.
function linked(page: CraftPage, screen: z.output<typeof ui>) {
  const source = sources.get(page);
  return (
    screen.documents.length === 1 &&
    (!source || (!source.detached && screen.documents[0]?.path === source.path))
  );
}
function own(page: CraftPage, screen: z.output<typeof ui>) {
  const source = sources.get(page);
  if (
    readOnly ||
    !source?.writableFormat ||
    previews.has(page) ||
    !linked(page, screen) ||
    source.path !== source.name
  )
    throw new Error(
      "Only the linked presentation can be saved. Return to the original file.",
    );
  return source.name;
}

const clip = (s: string, n: number) =>
  s.length <= n ? s : `${s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
const fileCommands = new Set([
  "app.closePresentation",
  "app.print",
  "app.backstage",
  "window.next",
]);

export const deckcraft: CraftAdapter = {
  id: "deckcraft",
  title: "DeckCraft",
  formats,
  emptyTitle: "No presentations yet",
  query({ author }) {
    const params = new URLSearchParams({ blank: "1" });
    if (author) params.set("author", author);
    return `?${params.toString()}`;
  },
  async ready(page, { preview }) {
    // DeckCraft sends exports with saveAs:false too. Only a save of this source belongs to the kit.
    canvas().addEventListener(
      "deckcraft:save",
      (event) => {
        const source = sources.get(page);
        const message = event instanceof CustomEvent ? event.detail : null;
        // A Save As changes the web session's path, even when a new deck
        // has the very same title. It cannot claim the original's identity.
        if (!readOnly && source && message?.saveAs === true)
          source.detached = true;
        if (
          readOnly ||
          !source?.writableFormat ||
          source.detached ||
          previews.has(page) ||
          message?.name !== source.name ||
          message.saveAs !== false
        )
          event.stopImmediatePropagation();
      },
      true,
    );
    canvas().addEventListener(
      "deckcraft:dirty",
      (event) => {
        // Save As is not a host write. Keep an existing unsaved edit pending.
        if (
          sources.get(page)?.detached &&
          event instanceof CustomEvent &&
          event.detail?.dirty === false
        )
          event.stopImmediatePropagation();
      },
      true,
    );
    if (preview) {
      previews.add(page);
      await page.request("ui.set", {
        ribbonCollapsed: true,
        notes: false,
        pane: null,
      });
    }
  },
  async theme(page, theme) {
    await page.execute("view.dark", { on: theme === "dark" });
  },
  async open(page, name, base64) {
    sources.delete(page);
    repairedName = undefined;
    const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
    if (!Object.hasOwn(formats, extension) || /[\\/]/.test(name))
      throw new Error("Unsupported presentation name.");
    const writableFormat = formats[extension]?.save === "app";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (writableFormat) await checkPackage(bytes, extension);
    const previous = await state(page);
    if (previous.showing) await page.execute("show.end", {});
    if (previous.dialog) await page.request("ui.dialog.close", {});
    // The web host opens beside earlier decks. Empty the session before dispatch so a
    // failed reload (including one with the same name) can never reuse the old document.
    for (const _ of previous.documents) await page.execute("file.close", {});
    // file.openBytes imports an untitled copy. Only a page open preserves the original path.
    canvas().dispatchEvent(
      new CustomEvent("deckcraft:open", { detail: { name, bytes } }),
    );
    const opened = await state(page);
    if (opened.documents.length !== 1)
      throw new Error(
        opened.status || "DeckCraft couldn't open this presentation.",
      );
    if (writableFormat && opened.documents[0]?.path !== name) {
      // DeckCraft deliberately drops the path after recovering a damaged deck.
      if (
        opened.documents[0]?.path === null &&
        opened.status?.includes("repaired copy")
      )
        repairedName = name;
      else
        throw new Error(
          opened.status ||
            "DeckCraft imported a copy. The original cannot be safely overwritten.",
        );
    }
    await page.execute("app.backstage", { on: false });
    sources.set(page, {
      name,
      path: opened.documents[0]?.path ?? null,
      writableFormat: writableFormat && repairedName === undefined,
      detached: false,
    });
    if (previews.has(page) && (await inspect(page)).slides.length)
      await page.execute("view.reading", {});
  },
  async save(page) {
    const name = own(page, await state(page));
    const result = z
      .object({ path: z.string() })
      .parse(await page.execute("file.save", {}));
    if (result.path !== name || own(page, await state(page)) !== name)
      throw new Error("The presentation changed during save.");
  },
  async encode(page, format) {
    if (formats[format]?.save !== "app")
      throw new Error("Unsupported presentation format.");
    own(page, await state(page));
    return z
      .object({ data: z.string().min(1) })
      .parse(await page.execute("file.saveBytes", { format })).data;
  },
  readOnly(active) {
    readOnly = active;
  },
  canSaveOpened(name) {
    return repairedName !== name;
  },
  async holdsSave() {
    return false;
  },
  async inspect(page) {
    const { doc, screen, active } = await current(page);
    // 0.20 exposes only the top undo/redo labels. Repeated edits can share
    // a label, so include the slide contents across the host save boundary.
    const content =
      active && !screen.showing && doc.selection.target.kind === "slides"
        ? await page.execute("slide.inspect", { index: active.index })
        : null;
    return {
      token: JSON.stringify([
        doc.undo,
        doc.redo,
        doc.slideSize,
        doc.theme,
        doc.slides,
        content,
      ]),
      // In the guard measure distance from the clean snapshot, even when
      // permission changes on a deck with existing undo entries.
      undo: readOnly ? Number(doc.dirty) : Number(doc.undo !== null),
      busy:
        screen.dialog != null ||
        screen.backstage != null ||
        (screen.showing != null && !previews.has(page)) ||
        // The web text editor applies every keystroke to the document. A
        // caret can remain after typing, so allow auto-save once it is dirty.
        (doc.selection.text != null && !doc.dirty),
    };
  },
  async undo(page) {
    if (!readOnly) {
      await page.execute("edit.undo", {});
      return;
    }
    // The engine compares the active document with its saved snapshot by
    // identity. Walk back a burst of edits, or redo a ribbon Undo, until
    // that exact snapshot is current. Stop on a grant or file change.
    const original = sources.get(page);
    const doc = await inspect(page);
    if (!doc.dirty) return;
    const first = doc.redo !== null ? "redo" : "undo";
    for (const action of [first, first === "undo" ? "redo" : "undo"] as const) {
      for (
        let i = 0;
        i < 100 && readOnly && sources.get(page) === original;
        i++
      ) {
        const now = await inspect(page);
        if (!now.dirty) return;
        if (now[action] === null) break;
        if (!readOnly || sources.get(page) !== original) return;
        await page.execute(`edit.${action}`, {});
      }
    }
  },
  async redo(page) {
    await page.execute("edit.redo", {});
  },
  async fileShortcuts(page) {
    return [
      ...new Set(
        commands
          .parse(await page.commands())
          .flatMap(({ id, shortcut }) =>
            (id.startsWith("file.") || fileCommands.has(id)) && shortcut
              ? [shortcut]
              : [],
          ),
      ),
    ];
  },
  async selection(page): Promise<CraftPlace | null> {
    const { doc, screen, active, selection } = await current(page);
    if (
      !active ||
      !linked(page, screen) ||
      (!screen.showing && doc.selection.target.kind !== "slides")
    )
      return null;
    const selectedSlides = doc.selection.slides;
    if (
      !screen.showing &&
      selection.length === 0 &&
      selectedSlides.length > 1 &&
      selectedSlides.length <= 100
    ) {
      const slideIds = [
        ...selectedSlides.filter((id) => id !== active.id),
        active.id,
      ];
      return {
        data: { slideId: active.id, slideIds, shapeIds: [] },
        label: `Slide ${active.index + 1} · ${slideIds.length} slides selected`,
      };
    }
    const shapeIds = selection.length <= 100 ? selection : [];
    const title = active.title.trim();
    const count = shapeIds.length;
    const label =
      `Slide ${active.index + 1}` +
      (count ? ` · ${count} object${count === 1 ? "" : "s"}` : "") +
      (title ? ` · ${title}` : "");
    return { data: { slideId: active.id, shapeIds }, label: clip(label, 200) };
  },
  async reveal(page, data) {
    const target = place.safeParse(data);
    if (!target.success) return;
    const { slideId, shapeIds, slideIds } = target.data;
    const { doc, screen } = await current(page);
    const item = doc.slides.find((s) => s.id === slideId);
    if (!item || !linked(page, screen)) return;
    if (screen.showing) await page.execute("show.end", {});
    if (screen.backstage) await page.execute("app.backstage", { on: false });
    await page.execute("view.normal", {});
    if (slideIds?.length) {
      const valid = new Set(doc.slides.map((s) => s.id));
      await page.execute("slide.selectSlides", {
        ids: slideIds.filter((id) => valid.has(id)),
      });
      return;
    }
    await page.execute("slide.go", { id: slideId });
    // selection.select unhides hidden objects, whereas edit.select only selects.
    if (shapeIds.length) await page.execute("edit.select", { ids: shapeIds });
  },
  async missing(page, places) {
    const { doc, screen } = await current(page);
    if (!linked(page, screen))
      throw new Error("The linked presentation is not active.");
    const slides = new Map(doc.slides.map((item) => [item.id, item]));
    const bySlide = new Map<number, Set<number>>();
    const missing = [];
    for (const data of places) {
      const target = place.safeParse(data).data;
      const item = target && slides.get(target.slideId);
      if (!item || !target || target.slideIds?.some((id) => !slides.has(id))) {
        missing.push(true);
        continue;
      }
      if (!target.shapeIds.length) {
        missing.push(false);
        continue;
      }
      let ids = bySlide.get(item.id);
      if (!ids) {
        ids = new Set((await contents(page, item)).shapes.map((s) => s.id));
        bySlide.set(item.id, ids);
      }
      missing.push(target.shapeIds.some((id) => !ids.has(id)));
    }
    return missing;
  },
  async context(page, name) {
    const { doc, screen, active, selection } = await current(page);
    if (
      !active ||
      !linked(page, screen) ||
      (!screen.showing && doc.selection.target.kind !== "slides")
    )
      return null;
    const { shapes, comments } = await contents(page, active);
    const chosen = new Set(selection);
    const objects = shapes
      .filter((s) => !s.hidden || chosen.has(s.id))
      .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)))
      .slice(0, 12)
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        name: clip(s.name, 80),
        box: s.box,
        text: clip(
          s.text ??
            s.altText ??
            s.chart?.title ??
            s.table?.cells
              .slice(0, 4)
              .map((row) => row.slice(0, 6).join(" | "))
              .join("\n") ??
            "",
          240,
        ),
      }));
    const structured: Record<string, Json> = {
      file: clip(name, 255),
      slideIndex: active.index,
      slideId: active.id,
      slideCount: doc.slides.length,
      title: clip(active.title, 160),
      layout: clip(active.layout, 80),
      slideSize: doc.slideSize,
      selectedShapeIds: selection.slice(0, 100),
      selectedSlideIds: screen.showing
        ? [active.id]
        : doc.selection.slides.slice(0, 100),
      objects,
      comments,
      animations: active.animations,
      notes: clip(active.notes, 480),
      presenting: !!screen.showing,
      slides: doc.slides.slice(0, 24).map((s) => ({
        index: s.index,
        id: s.id,
        title: clip(s.title, 70),
        hidden: s.hidden,
      })),
    };
    const lines = [
      `${structured.file} in DeckCraft, slide ${active.index + 1} of ${doc.slides.length} (${structured.layout}).`,
    ];
    if (active.title) lines.push(String(structured.title));
    for (const o of objects)
      lines.push(
        `${chosen.has(o.id) ? "Selected " : ""}${o.kind} #${o.id} ${o.text || o.name}`,
      );
    if (active.notes) lines.push(`Speaker notes\n${structured.notes}`);
    return { text: lines.join("\n"), structured };
  },
};
