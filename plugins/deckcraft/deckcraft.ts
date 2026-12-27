import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  CraftPlace,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fileTools, removeTools, updateTools } from "./file-tools.ts";
import {
  decode,
  encode,
  extension as fileType,
  type Source,
  serialize,
  watchOutputs,
  workspace,
} from "./outputs.ts";
import { checkPackage } from "./package-format.ts";
import {
  restorePreferences,
  savePreferences,
  trackPreferences,
} from "./preferences.ts";
import { mainPart, readDeck } from "./presentation-package.ts";
import { presentationSource } from "./presentation-save.ts";
import { parse, slides } from "./presentation-xml.ts";
import { printSlides } from "./print.ts";
import {
  type Host,
  type Link,
  resolveLinks,
  saveLinked,
} from "./project-media.ts";

export const formats: Record<string, CraftFormat> = {
  pptx: { save: { encode: "pptx" } },
  deckcraft: { save: { encode: "deckcraft" } },
  potx: { save: { encode: "potx" } },
  ppsx: { save: { encode: "ppsx" } },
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

const state = async (page: CraftPage) => {
  const raw = await page.uiInspect({});
  if (!previews.has(page) && sources.has(page))
    savePreferences(z.object({ ui: z.unknown().optional() }).parse(raw).ui);
  return ui.parse(raw);
};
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

let host: Host | undefined;
type Session = Source & {
  links: Link[];
  transient?: boolean;
  preserve?: Awaited<ReturnType<typeof presentationSource>>;
  captureOrder?: number[];
};
async function slideOrder(page: CraftPage) {
  return (await inspect(page)).slides.map((item) => item.id);
}
// Each Work System File/Preview frame loads a fresh adapter module.
let readOnly = false;
let repairedName: string | undefined;
const previews = new WeakSet<CraftPage>();
const sources = new WeakMap<CraftPage, Session>();
function canvas() {
  const node = document.getElementById("deckcraft_canvas");
  if (!(node instanceof HTMLCanvasElement))
    throw new Error("Slides canvas unavailable.");
  return node;
}
// Native conversions can temporarily open another document. Keep Agent
// context, comments and writes bound to the single linked file.
function linked(page: CraftPage, screen: z.output<typeof ui>) {
  const source = sources.get(page);
  return (
    screen.documents.length === 1 &&
    (!source ||
      (!source.detached &&
        !source.transient &&
        screen.documents[0]?.path === source.path))
  );
}
function own(page: CraftPage, screen: z.output<typeof ui>) {
  const source = sources.get(page);
  if (
    readOnly ||
    !source?.writableFormat ||
    previews.has(page) ||
    !linked(page, screen) ||
    !source.path
  )
    throw new Error(
      "Only the linked presentation can be saved. Return to the original file.",
    );
  return source;
}

async function prepareTools(
  page: CraftPage,
  source: Session,
  connection: Host,
  refresh = false,
) {
  const io = workspace();
  if (!io?.resourceUri || new URL(io.resourceUri).search) return;
  const isCurrent = () =>
    sources.get(page) === source && !source.detached && !source.transient;
  const writable = async () =>
    isCurrent() &&
    !readOnly &&
    source.writableFormat &&
    linked(page, await state(page));
  const checkReload = async () => {
    const { doc, screen } = await current(page);
    if (!isCurrent() || !linked(page, screen) || doc.dirty || source.saving)
      throw new Error("Save changes and reopen the file to refresh media.");
  };
  if (source.writableFormat) {
    try {
      if (refresh) await checkReload();
      const clean = refresh
        ? await saveLinked(page, source.links, "deckcraft", isCurrent)
        : undefined;
      const resolved = await resolveLinks(page, connection, io, clean);
      if (!isCurrent()) return;
      if (resolved.bytes) {
        await checkReload();
        const node = canvas();
        node.inert = true;
        try {
          await page.execute("file.close", {});
          node.dispatchEvent(
            new CustomEvent("deckcraft:open", {
              detail: { name: source.name, bytes: resolved.bytes },
            }),
          );
          const reopened = await state(page);
          if (
            reopened.documents.length !== 1 ||
            reopened.documents[0]?.path !== source.name
          )
            throw new Error("Couldn't reopen linked media.");
          await page.execute("app.backstage", { on: false });
          source.path = source.name;
        } catch (error) {
          source.detached = true;
          throw error;
        } finally {
          node.inert = false;
        }
      }
      source.links = resolved.links;
    } catch (error) {
      if (refresh || source.detached) throw error;
      io.notice(
        "Some linked media could not be read. The original links are unchanged.",
      );
    }
  }
  if (!isCurrent()) return;
  removeTools();
  await fileTools({
    page,
    io,
    host: connection,
    links: source.links,
    name: source.name,
    current: isCurrent,
    async snapshot() {
      const { doc, screen, active, selection } = await current(page);
      return {
        undo: doc.undo !== null,
        redo: doc.redo !== null,
        slides: !!active,
        master: doc.selection.target.kind !== "slides",
        selected: selection.length > 0 || doc.selection.text != null,
        blocked:
          !!(screen.dialog || screen.backstage || screen.showing) ||
          !linked(page, screen),
      };
    },
    linked: async () => isCurrent() && linked(page, await state(page)),
    canInsert: () => !readOnly && source.writableFormat,
    writable,
    beforeReconnect: checkReload,
    refresh: () => prepareTools(page, source, connection, true),
  });
}

const clip = (s: string, n: number) =>
  s.length <= n ? s : `${s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
const fileCommands = new Set([
  "app.closePresentation",
  "app.print",
  "window.next",
]);

export const deckcraft: CraftAdapter = {
  id: "deckcraft",
  title: "Slides",
  formats,
  emptyTitle: "No presentations yet",
  query({ author }) {
    const params = new URLSearchParams({ blank: "1" });
    if (author) params.set("author", author);
    return `?${params.toString()}`;
  },
  bindHost(connection) {
    host = connection;
  },
  async ready(page, { preview }) {
    watchOutputs(
      canvas(),
      page,
      () => sources.get(page),
      preview,
      () => !readOnly && !!sources.get(page)?.writableFormat,
    );
    if (preview) {
      previews.add(page);
    } else {
      await restorePreferences(page);
      // Tool windows are transient, even if an older session kept its ribbon open.
      await page.request("ui.set", { ribbonCollapsed: true });
      trackPreferences(page);
    }
  },
  async theme(page, theme) {
    await page.execute("view.dark", { on: theme === "dark" });
  },
  async open(page, name, base64) {
    removeTools();
    sources.delete(page);
    repairedName = undefined;
    const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
    if (!Object.hasOwn(formats, extension) || /[\\/]/.test(name))
      throw new Error("Unsupported presentation name.");
    const writableFormat = formats[extension]?.save !== undefined;
    const bytes = decode(base64);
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
        opened.status || "Slides couldn't open this presentation.",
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
            "Slides imported a copy. The original cannot be safely overwritten.",
        );
    }
    await page.execute("app.backstage", { on: false });
    const session: Session = {
      name,
      path: opened.documents[0]?.path ?? null,
      writableFormat: writableFormat && repairedName === undefined,
      detached: false,
      links: [],
    };
    if (
      !previews.has(page) &&
      session.writableFormat &&
      extension !== "deckcraft"
    ) {
      // Capture the engine's unedited Office projection before resolving
      // project media, which can temporarily embed cached bytes.
      try {
        const normalized = decode(await serialize(page, extension));
        session.preserve = await presentationSource(
          bytes,
          normalized,
          extension,
          await slideOrder(page),
        );
      } catch {
        session.writableFormat = false;
        repairedName = name;
        workspace()?.notice(
          "Slides couldn't verify the original PowerPoint package. This file is read-only.",
        );
      }
    }
    sources.set(page, session);
    if (!previews.has(page) && host && workspace()?.resourceUri) {
      await prepareTools(page, session, host);
    }
  },
  async preview({ name, engine, signal }) {
    signal.throwIfAborted();
    const page = await engine();
    signal.throwIfAborted();
    const source = sources.get(page);
    if (
      !previews.has(page) ||
      !source ||
      source.name !== name ||
      !linked(page, await state(page)) ||
      !(await inspect(page)).slides.length
    )
      throw new Error("This presentation cannot be previewed.");
    signal.throwIfAborted();
    const pdf = await printSlides(page);
    signal.throwIfAborted();
    if (sources.get(page) !== source || !linked(page, await state(page)))
      throw new Error("The preview presentation changed.");
    return pdf;
  },
  async print(page, name) {
    const source = sources.get(page);
    await source?.changing;
    if (!source || source.name !== name || !linked(page, await state(page)))
      throw new Error("Return to the linked presentation before printing.");
    const bytes = await printSlides(page);
    if (sources.get(page) !== source || !linked(page, await state(page)))
      throw new Error("The presentation changed during printing.");
    return bytes;
  },
  async save(page) {
    await sources.get(page)?.changing;
    const source = own(page, await state(page));
    source.captureOrder = source.preserve ? await slideOrder(page) : undefined;
    source.saving = true;
    source.captured = undefined;
    try {
      const result = z
        .object({ path: z.string() })
        .parse(await page.execute("file.save", {}));
      if (
        result.path !== source.path ||
        own(page, await state(page)) !== source
      )
        throw new Error("The presentation changed during save.");
    } finally {
      source.saving = false;
    }
  },
  async encode(page, format) {
    const source = own(page, await state(page));
    if (fileType(source.name) !== format)
      throw new Error("Only the original presentation format can be saved.");
    const bytes = source.captured;
    source.captured = undefined;
    let data: string;
    if (source.links.some((link) => link.uri)) {
      source.transient = true;
      const node = canvas();
      node.inert = true;
      try {
        data = await saveLinked(
          page,
          source.links,
          format,
          () => sources.get(page) === source,
        );
      } finally {
        node.inert = false;
        source.transient = false;
      }
    } else if (bytes && source.path && fileType(source.path) === format) {
      await checkPackage(bytes, format);
      data = encode(bytes);
    } else {
      // A native Save As may have selected another writer. Serialize the
      // original format from the same live document without reopening it.
      data = await serialize(page, format);
    }
    if (own(page, await state(page)) !== source)
      throw new Error("The presentation changed during save.");
    return data;
  },
  async transformSave(page, name, encoded) {
    const source = own(page, await state(page));
    if (source.name !== name)
      throw new Error("The linked presentation changed.");
    if (fileType(name) === "deckcraft") return encoded;
    const order = source.captureOrder;
    source.captureOrder = undefined;
    const current = await slideOrder(page);
    if (
      !source.preserve ||
      !order ||
      order.length !== current.length ||
      current.some((id, i) => id !== order[i])
    )
      throw new Error("The slides changed during save.");
    try {
      const saved = await source.preserve(encoded, order);
      if (own(page, await state(page)) !== source)
        throw new Error("The presentation changed during save.");
      return saved;
    } catch (error) {
      if (sources.get(page) === source)
        workspace()?.notice(
          "Slides couldn't preserve this PowerPoint edit. The original is unchanged. Undo the last change or save a separate copy.",
        );
      throw error;
    }
  },
  readOnly(active) {
    if (readOnly === active) return;
    readOnly = active;
    updateTools();
  },
  async canOverwrite(_page, name, bytes) {
    const extension = fileType(name);
    if (extension === "deckcraft") return false;
    const deck = await readDeck(bytes, extension);
    const root = parse(await deck.zip.text(mainPart));
    if (root.getElementsByTagNameNS("*", "modifyVerifier").length) return false;
    for (const slide of deck.pages) {
      const node = parse(await deck.zip.text(slide.path));
      if (node.namespaceURI !== slides || node.localName !== "sld")
        return false;
    }
    return true;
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
            ((id.startsWith("file.") && id !== "file.saveAs") ||
              fileCommands.has(id)) &&
            shortcut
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
      `${structured.file} in Slides, slide ${active.index + 1} of ${doc.slides.length} (${structured.layout}).`,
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
