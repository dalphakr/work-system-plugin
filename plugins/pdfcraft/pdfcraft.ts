import type {
  CraftAdapter,
  CraftPage,
  CraftPlace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

// PdfCraft 0.23.2 exposes ui.state through docInspect, and ui.command through
// execute. Page numbers are physical and one-based, including in ui.set.
const positive = z.number().int().positive();
const id = z.number().int().nonnegative();
const documentInfo = z.object({
  doc: id,
  name: z.string(),
  pages: positive,
  dirty: z.boolean(),
  active: z.boolean(),
});
const stateSchema = z.object({
  documents: z.array(documentInfo),
  active: z
    .object({
      doc: id,
      page: positive,
      zoom_percent: z.number(),
      fit: z.string(),
      layout: z.string(),
      continuous: z.boolean(),
      organize: z.boolean(),
      find_open: z.boolean(),
      selected_pages: z.array(positive),
      selected_comment: z.object({ page: positive, index: positive }).nullish(),
      comment_composer_open: z.boolean(),
      pages_on_screen: z.array(z.object({ page: positive })),
    })
    .nullable(),
  mode: z.string(),
  quick_tool: z.string(),
  dialog: z.string().nullish(),
  palette_open: z.boolean(),
  notice: z.string().nullish(),
  progress: z.unknown().nullish(),
  password_prompt: z.boolean(),
  close_prompt: z.boolean(),
});
type State = z.output<typeof stateSchema>;
type Source = { doc: number; name: string };
const place = z.strictObject({
  page: positive,
  pages: z.array(positive).min(1).max(64).optional(),
  annotation: positive.max(2147483647).optional(),
});
const commands = z.object({
  commands: z.array(
    z.object({ id: z.string(), shortcut: z.string().nullish() }),
  ),
});
const message = z.object({
  name: z.string(),
  bytes: z.instanceof(ArrayBuffer),
  saveAs: z.boolean(),
  export: z.boolean().optional(),
});

const stateOf = async (page: CraftPage) =>
  stateSchema.parse(await page.docInspect({}));
const set = (page: CraftPage, key: string, value: string | number) =>
  page.request("ui.set", { key, value });
const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 45));

function pdfHeader(bytes: ArrayBuffer) {
  return new TextDecoder().decode(bytes.slice(0, 1024)).includes("%PDF-");
}

export function checkedSave(detail: unknown, name: string) {
  const saved = message.parse(detail);
  if (
    saved.name !== name ||
    saved.saveAs ||
    saved.export ||
    !pdfHeader(saved.bytes) ||
    !new TextDecoder().decode(saved.bytes.slice(-1024)).includes("%%EOF")
  )
    throw new Error("PdfCraft did not return the linked PDF.");
  return saved;
}

// Split views of one document share a doc id. An unrelated tab, even if it
// has the same basename, must never become this source or supply its context.
export function linked(state: State, source?: Source) {
  const view = state.active;
  if (
    !source ||
    !view ||
    view.doc !== source.doc ||
    state.documents.some((d) => d.doc !== source.doc || d.name !== source.name)
  )
    return null;
  const file = state.documents.find((d) => d.active && d.doc === view.doc);
  return file && view.page <= file.pages ? { file, view } : null;
}

export function anchor(
  view: NonNullable<State["active"]>,
  count: number,
): CraftPlace | null {
  const selected = view.selected_pages.filter((n) => n <= count);
  const page = view.selected_comment?.page ?? selected[0] ?? view.page;
  if (page > count) return null;
  if (view.selected_comment) {
    const annotation = view.selected_comment.index;
    return {
      data: { page, annotation },
      label: `Page ${page}, annotation ${annotation}`,
    };
  }
  if (selected.length > 1 && selected.length <= 64) {
    const label = `Pages ${selected.join(", ")}`;
    return {
      data: { page, pages: selected },
      label: label.length > 200 ? `${label.slice(0, 199)}…` : label,
    };
  }
  return { data: { page }, label: `Page ${page}` };
}

export function targetFor(data: unknown, count: number) {
  const result = place.safeParse(data);
  if (!result.success) return null;
  const { page, pages } = result.data;
  if (
    page > count ||
    (pages && result.data.annotation !== undefined) ||
    (pages && (pages[0] !== page || pages.some((n) => n > count)))
  )
    return null;
  return result.data;
}

function blocked(s: State) {
  return !!(
    s.close_prompt ||
    s.password_prompt ||
    s.palette_open ||
    s.dialog ||
    s.active?.comment_composer_open ||
    s.progress != null
  );
}

// The browser shares one host dirty flag across all tabs. Capture only the
// in-place save requested by Work System, then validate the document again
// before letting the kit count those bytes as the source's saved state.
class Bridge {
  source?: Source;
  private capture?: { result?: unknown; duplicate?: boolean };
  private forwarding?: Event;
  private deferClean = false;
  // PdfCraft marks a Save As clean even if its host cannot create a copy.
  // Never allow a subsequent retry to promote those bytes into an in-place save.
  private separateOutput = false;
  protectedView = false;
  private outputNotice?: HTMLElement;

  private warnAboutCopy() {
    if (this.outputNotice || this.preview) return;
    const stage = document.getElementById("craft-stage");
    if (!stage) return;
    const notice = document.createElement("p");
    notice.className =
      "border-b bg-muted px-4 py-2 text-sm text-muted-foreground";
    notice.setAttribute("role", "alert");
    notice.textContent =
      "Work System couldn’t save a separate PDF. The original is unchanged. Reopen the original before editing it again.";
    stage.before(notice);
    this.outputNotice = notice;
  }
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly preview: boolean,
  ) {
    canvas.addEventListener(
      "pdfcraft:save",
      (event) => {
        if (event === this.forwarding) return;
        event.stopImmediatePropagation();
        const detail = message.safeParse((event as CustomEvent).detail);
        if (
          detail.success &&
          this.source &&
          !detail.data.export &&
          (detail.data.saveAs || detail.data.name !== this.source.name) &&
          pdfHeader(detail.data.bytes)
        ) {
          this.separateOutput = true;
          this.warnAboutCopy();
        }
        if (this.capture) {
          if (this.capture.result) this.capture.duplicate = true;
          this.capture.result = (event as CustomEvent).detail;
        }
        // A toolbar save must not clear the host edit before autosave runs.
        this.deferClean = true;
      },
      true,
    );
    canvas.addEventListener(
      "pdfcraft:dirty",
      (event) => {
        if (
          !this.source ||
          (this.deferClean && !(event as CustomEvent).detail.dirty)
        )
          event.stopImmediatePropagation();
      },
      true,
    );
  }

  async open(page: CraftPage, name: string, base64: string) {
    if (!/\.pdf$/i.test(name)) throw new Error("Choose a PDF file.");
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    if (!pdfHeader(bytes.buffer)) throw new Error("Missing PDF header.");
    const old = await stateOf(page);
    if (old.documents.length) {
      if (!linked(old, this.source))
        throw new Error(
          "Return to the linked PDF and close other documents first.",
        );
      // DocumentSync calls open again only for a new host snapshot, including
      // an explicit Reload choice. Discard the prior view only on that path.
      await page.execute("file.close_all", {});
      let closing = await stateOf(page);
      if (
        closing.close_prompt &&
        closing.documents.every((d) => d.doc === this.source?.doc)
      ) {
        // The web release has no native accessibility tree. Alt+D answers
        // only this close prompt (PdfCraft tests/it/editing.rs).
        await page.request("ui.key", { key: "D", modifiers: { alt: true } });
        for (let i = 0; i < 8 && closing.close_prompt; ++i) {
          await delay();
          closing = await stateOf(page);
        }
      }
      if (closing.documents.length)
        throw new Error("Finish the current PDF operation before reopening.");
    }
    this.source = undefined;
    this.deferClean = false;
    this.separateOutput = false;
    this.outputNotice?.remove();
    this.outputNotice = undefined;
    this.canvas.dispatchEvent(
      new CustomEvent("pdfcraft:open", {
        detail: { name, bytes: bytes.buffer },
      }),
    );
    const deadline = Date.now() + 15000;
    do {
      let s = await stateOf(page);
      if (s.password_prompt) {
        if (this.preview)
          throw new Error("Open this PDF in a file tab to enter its password.");
        // Let the application handle the prompt, without reading, relaying or
        // retaining its contents. A cancelled open must not bind another tab.
        const overlay = document.getElementById("craft-overlay");
        if (overlay) overlay.hidden = true;
        try {
          while (s.password_prompt && this.canvas.isConnected) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            s = await stateOf(page);
          }
        } finally {
          if (overlay) overlay.hidden = false;
        }
        if (s.documents.length !== 1)
          throw new Error("The password-protected PDF was not opened.");
      }
      // After the first open, app/input.rs queues byte opens behind
      // Home even after close_all. Advance to that single validated tab.
      if (
        !s.active &&
        s.documents.length === 1 &&
        s.documents[0]?.name === name
      ) {
        await page.execute("view.next_tab", {});
        s = await stateOf(page);
      }
      if (s.active) {
        const source = { doc: s.active.doc, name };
        if (!linked(s, source))
          throw new Error("PdfCraft opened a different document.");
        this.source = source;
        if (this.preview) {
          await set(page, "mode", "read");
          await set(page, "left", "closed");
          await set(page, "panel", "none");
          await page.execute("view.fit_one_page", {});
        } else if (
          this.canvas.clientWidth > 0 &&
          this.canvas.clientWidth < 760
        ) {
          // Leave room for the document in a narrow host frame.
          await set(page, "left", "closed");
        }
        return;
      }
      if (s.notice && s.notice !== old.notice)
        throw new Error(s.notice.slice(0, 400));
      await delay();
    } while (Date.now() < deadline);
    throw new Error("PdfCraft did not open the PDF.");
  }

  async save(page: CraftPage) {
    const source = this.source;
    const before = await stateOf(page);
    if (
      this.preview ||
      this.protectedView ||
      this.separateOutput ||
      !source ||
      this.capture ||
      !linked(before, source) ||
      blocked(before)
    )
      throw new Error(
        "Return to the linked PDF and finish the active operation before saving.",
      );
    const capture: { result?: unknown; duplicate?: boolean } = {};
    this.capture = capture;
    try {
      await page.execute("file.save", {});
      let after = await stateOf(page);
      // Fill & Sign may ask whether to lock placed marks. Leave that choice
      // to the member and wait only while the app still has its dialog open.
      while (
        !capture.result &&
        after.dialog === "lock-signatures" &&
        this.source === source
      ) {
        await delay();
        after = await stateOf(page);
      }
      if (
        this.source !== source ||
        this.protectedView ||
        this.separateOutput ||
        !linked(after, source) ||
        capture.duplicate ||
        (after.notice !== before.notice &&
          after.notice?.includes("reopening failed"))
      )
        throw new Error("The open document changed during save.");
      const saved = checkedSave(capture.result, source.name);
      this.forwarding = new CustomEvent("pdfcraft:save", { detail: saved });
      this.canvas.dispatchEvent(this.forwarding);
      this.deferClean = false;
      this.canvas.dispatchEvent(
        new CustomEvent("pdfcraft:dirty", { detail: { dirty: false } }),
      );
      if (after.documents.some((d) => d.dirty))
        this.canvas.dispatchEvent(
          new CustomEvent("pdfcraft:dirty", { detail: { dirty: true } }),
        );
    } finally {
      this.capture = undefined;
      this.forwarding = undefined;
    }
  }
}

// The kit supplies readOnly for the one frame, without a page argument.
let mounted: { page: CraftPage; connection: Bridge } | undefined;
const bridges = new WeakMap<CraftPage, Bridge>();
function bridge(page: CraftPage) {
  const b = bridges.get(page);
  if (!b) throw new Error("PdfCraft has not started.");
  return b;
}
async function current(page: CraftPage) {
  return linked(await stateOf(page), bridge(page).source);
}
export const pdfcraft: CraftAdapter = {
  id: "pdfcraft",
  title: "PdfCraft",
  emptyTitle: "No PDFs yet",
  formats: { pdf: { save: "app" } },
  query({ author }) {
    const query = new URLSearchParams({ control: "1" });
    if (author) query.set("author", author);
    return `?${query.toString()}`;
  },
  async ready(page, { preview }) {
    const canvas = document.getElementById("pdfcraft_canvas");
    if (!(canvas instanceof HTMLCanvasElement))
      throw new Error("Missing PdfCraft canvas.");
    const connection = new Bridge(canvas, preview);
    bridges.set(page, connection);
    mounted = { page, connection };
    if (!preview && typeof ResizeObserver !== "undefined") {
      let narrow = canvas.clientWidth < 760;
      new ResizeObserver(() => {
        if (!canvas.clientWidth) return;
        const next = canvas.clientWidth < 760;
        if (next && !narrow && connection.source)
          void set(page, "left", "closed").catch(() => {});
        narrow = next;
      }).observe(canvas);
    }
    await set(page, "language", "en");
    if (preview) await set(page, "default-mode", "read");
  },
  readOnly(active) {
    if (!mounted) return;
    const { connection, page } = mounted;
    if (connection.protectedView === active) return;
    connection.protectedView = active;
    if (active && connection.source && !connection.preview)
      void set(page, "mode", "read").catch(() => {});
  },
  async theme(page, theme) {
    await set(page, "theme", theme);
  },
  open(page, name, base64) {
    return bridge(page).open(page, name, base64);
  },
  save(page) {
    return bridge(page).save(page);
  },
  async encode() {
    throw new Error("Only in-place PDF saves are supported.");
  },
  async inspect(page) {
    const state = await stateOf(page);
    const doc = linked(state, bridge(page).source);
    // ui.state exposes dirty, not stack lengths. On a fresh protected
    // document undo returns to the clean boundary.
    return {
      token: JSON.stringify([doc?.file.doc, doc?.file.pages]),
      undo: doc?.file.dirty ? 1 : 0,
      busy: !doc || blocked(state),
    };
  },
  async holdsSave(page) {
    return !!(await stateOf(page)).dialog;
  },
  async undo(page) {
    // The kit calls this only for protected gestures. Roll back grouped
    // changes until PdfCraft reaches the last clean revision.
    const connection = bridge(page);
    for (let step = 0; step < 32 && connection.protectedView; step++) {
      if (!(await current(page))?.file.dirty) break;
      try {
        await page.execute("edit.undo", {});
      } catch {
        // An operation without an undo step remains protected by the host.
        break;
      }
    }
  },
  async redo(page) {
    await page.execute("edit.redo", {});
  },
  async fileShortcuts(page) {
    return commands
      .parse(await page.commands())
      .commands.flatMap((c) =>
        (c.id.startsWith("file.") || c.id === "print.dialog") && c.shortcut
          ? [c.shortcut]
          : [],
      );
  },
  async selection(page) {
    const doc = await current(page);
    return doc ? anchor(doc.view, doc.file.pages) : null;
  },
  async reveal(page, data) {
    const doc = await current(page);
    const target = doc && targetFor(data, doc.file.pages);
    if (!target) return;
    await set(page, "page", target.page);
    if (target.pages || doc.view.selected_pages.length)
      await set(page, "select", target.pages?.join(",") ?? "");
    if (target.annotation)
      await set(page, "comment", `${target.page}:${target.annotation}`);
  },
  async missing(page, places) {
    const doc = await current(page);
    if (!doc) throw new Error("The linked PDF is not active.");
    return places.map((p) => !targetFor(p, doc.file.pages));
  },
  async context(page, name) {
    const state = await stateOf(page);
    const doc = linked(state, bridge(page).source);
    if (!doc) return null;
    const { file, view } = doc;
    const selectedPages = view.selected_pages.slice(0, 64);
    const visiblePages = view.pages_on_screen.slice(0, 32).map((p) => p.page);
    const text = [
      `${name.slice(0, 300)} is open in PdfCraft.`,
      "Page " +
        view.page +
        " of " +
        file.pages +
        ", " +
        view.zoom_percent +
        "% zoom.",
      `Mode: ${state.mode}. Tool: ${state.quick_tool}.`,
      selectedPages.length
        ? `Selected pages: ${selectedPages.join(", ")}.`
        : "",
      file.dirty ? "Unsaved changes." : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      text,
      structured: {
        file: name.slice(0, 300),
        page: view.page,
        pages: file.pages,
        visiblePages,
        selectedPages,
        selectedCount: view.selected_pages.length,
        selectedComment: view.selected_comment ?? null,
        dirty: file.dirty,
        mode: state.mode,
        tool: state.quick_tool,
        zoomPercent: view.zoom_percent,
        layout: view.layout,
        fit: view.fit,
        continuous: view.continuous,
        organize: view.organize,
        findOpen: view.find_open,
      },
    };
  },
};
