import type {
  CraftAdapter,
  CraftComment,
  CraftPage,
  CraftPlace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { toBase64 } from "../craft-kit/bytes.ts";
import { errorCode } from "../craft-kit/host.ts";
import { setFileActions } from "../craft-kit/menu.ts";
import { type ActionContext, availabilityKey, pdfActions } from "./actions.ts";
import { OutputQueue, workspace } from "./output.ts";
import { PdfPreferences } from "./preferences.ts";
import { printPdf } from "./print.ts";
import { PdfThreads } from "./threads.ts";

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
  annotation_color: z.string().nullish(),
  disabled_commands: z.array(z.string()).optional(),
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
      selected_comments: z
        .array(z.object({ page: positive, index: positive }))
        .optional(),
      selected_annotation: z.string().nullish(),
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
const binding = z.object({
  ran: z.literal("bind"),
  doc: id,
  protection: z.enum(["signed", "repaired", "unreadable"]).nullable(),
});
type Source = {
  doc: number;
  name: string;
  uri: string | undefined;
  snapshot: Uint8Array;
  protection: z.output<typeof binding>["protection"];
};
const place = z.strictObject({
  page: positive,
  pages: z.array(positive).min(1).max(64).optional(),
  annotation: positive.max(2147483647).optional(),
});
const commands = z.object({
  commands: z.array(
    z.object({
      id: z.string(),
      enabled: z.boolean().optional(),
      shortcut: z.string().nullish(),
    }),
  ),
});
const message = z.object({
  name: z.string(),
  bytes: z.instanceof(ArrayBuffer),
  saveAs: z.boolean(),
  export: z.boolean().optional(),
  id: z.string().optional(),
});

const stateOf = async (page: CraftPage) => {
  const raw = await page.docInspect({});
  globalThis.__pdfcraftSettings?.observed(raw);
  return stateSchema.parse(raw);
};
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
    saved.id !== undefined ||
    !pdfHeader(saved.bytes) ||
    !new TextDecoder().decode(saved.bytes.slice(-1024)).includes("%%EOF")
  )
    throw new Error("PDF Editor did not return the linked PDF.");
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
  readonly threads: PdfThreads;
  private capture?: { result?: unknown; duplicate?: boolean };
  private forwarding?: Event;
  private deferClean = false;
  hostReadOnly = false;
  // A host permission refresh cannot lift protection on the linked PDF.
  get protectedView() {
    return this.hostReadOnly || this.source?.protection != null;
  }
  private detached = false;
  private unconfirmed = false;
  private delivering?: Promise<boolean>;
  private lastOutput?: Promise<boolean>;
  private explicit?: Promise<boolean>;
  private unavailable?: string;
  private unregister?: () => void;
  private invoking = false;
  private revision = 0;
  private menuKey = "";
  private refreshTicket = 0;
  private readonly outputs = new OutputQueue(
    () => !!this.source && !this.preview && !this.protectedView,
  );

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly preview: boolean,
    private readonly page: CraftPage,
  ) {
    this.threads = new PdfThreads(canvas, page);
    canvas.addEventListener(
      "pdfcraft:save",
      (event) => {
        if (event === this.forwarding) return;
        // We route all PdfCraft outputs here. Never let an export reach the
        // kit again or resolve its pending in-place save.
        event.stopImmediatePropagation();
        if (!this.source || this.preview || this.protectedView) return;
        const detail = message.safeParse((event as CustomEvent).detail);
        if (!detail.success) return;
        const output = detail.data;
        if (output.id === "pdf-xfdf") {
          // XFDF is a new file, independent of the document save handshake.
          if (
            output.saveAs &&
            /\.xfdf$/i.test(output.name) &&
            output.bytes.byteLength
          ) {
            void this.outputs.deliver({
              name: output.name,
              bytes: output.bytes,
              mime: "application/vnd.adobe.xfdf",
            });
          }
          return;
        }
        if (output.id !== undefined) {
          // Distinct ids prevent derived PDFs from detaching the source, even
          // when they share its name or arrive during a conditional write.
          const extraction = /^pdf-extract-\d+-\d+$/.test(output.id);
          if (
            (extraction || output.id === "pdf-output") &&
            output.saveAs &&
            pdfHeader(output.bytes)
          ) {
            const job = this.outputs.deliver(output);
            if (extraction)
              void this.confirmExtraction(this.source, output.id, job);
          }
          return;
        }
        if (output.export || !/\.pdf$/i.test(output.name)) {
          if (!this.capture && (output.export || output.saveAs))
            void this.outputs.deliver(output);
          return;
        }
        this.deferClean = true;
        if (this.capture) {
          if (this.capture.result) this.capture.duplicate = true;
          this.capture.result = output;
          // In-place autosave may itself request a separate output, for
          // example after applying redactions. A timer cannot open a picker.
          if (output.saveAs || output.name !== this.source.name) {
            this.detached = true;
            this.threads.clear();
            this.updateActions();
            workspace()?.notice(
              "This PDF needs a separate file. Choose Export → PDF to select its destination.",
            );
          }
          return;
        }
        const job = this.routePdf(output, this.source).catch(() => {
          workspace()?.notice(
            "Couldn’t confirm the PDF to export. Return to the document and try again.",
          );
          return false;
        });
        this.delivering = job;
        this.lastOutput = job;
        void job.finally(() => {
          if (this.delivering === job) this.delivering = undefined;
        });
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

  private async confirmExtraction(
    source: Source,
    extraction: string,
    job: Promise<boolean>,
  ) {
    const saved = await job;
    if (
      mounted?.connection !== this ||
      source !== this.source ||
      this.protectedView ||
      this.preview
    )
      return;
    try {
      await this.page.request("ui.workspace", { extraction, saved });
      await this.refresh();
    } catch {
      if (saved && source === this.source)
        workspace()?.notice(
          "The PDF changed. Check the original pages before continuing.",
        );
    }
  }

  // The editor's Save sets saveAs:false even on newly created documents.
  // Resolve the document id after the synchronous event, outside wasm.
  private async routePdf(output: z.output<typeof message>, source: Source) {
    await Promise.resolve();
    const state = await stateOf(this.page);
    if (this.source !== source || this.protectedView) return false;
    const active = state.documents.find(
      (d) => d.active && d.doc === state.active?.doc,
    );
    const original = active?.doc === source.doc;
    if (
      original &&
      !this.detached &&
      !output.saveAs &&
      output.name === source.name
    ) {
      // Toolbar Save of the original. The pending dirty revision will be
      // captured by the kit, including its current If-Match.
      this.deferClean = false;
      if (!linked(state, source))
        workspace()?.notice(
          "Save and close the separate PDFs before saving the original.",
        );
      return false;
    }
    if (
      !pdfHeader(output.bytes) ||
      !new TextDecoder().decode(output.bytes.slice(-1024)).includes("%%EOF")
    ) {
      workspace()?.notice("PDF Editor did not return a complete PDF.");
      return false;
    }
    if (!output.saveAs && active?.name !== output.name) return false;
    // Save As changes the editor's own clean baseline. It cannot acquire a
    // new project URI. Continue saving this tab as independent copies.
    if (original && output.saveAs) {
      this.detached = true;
      this.threads.clear();
      this.updateActions();
    }
    this.unconfirmed = true;
    const done = await this.outputs.deliver(output);
    if (!done || this.source !== source || this.protectedView) return false;
    const latest = await stateOf(this.page);
    if (this.source !== source || this.protectedView) return false;
    this.unconfirmed = false;
    this.deferClean = false;
    const clean = !latest.documents.some((d) => d.dirty);
    if (clean)
      this.canvas.dispatchEvent(
        new CustomEvent("pdfcraft:dirty", { detail: { dirty: false } }),
      );
    if (original)
      workspace()?.notice(
        "This tab now saves separate copies. Reopen the project PDF to edit the original.",
      );
    return clean;
  }

  explainNativeAction(notice?: string | null) {
    if (this.preview || this.protectedView || notice === this.unavailable)
      return;
    this.unavailable = notice ?? undefined;
    if (
      notice &&
      (notice.includes("the browser saves through Files::save") ||
        notice.includes("file pickers for images") ||
        notice.includes("Local cross-PDF links require"))
    )
      workspace()?.notice(
        "This command requires a local file path. Use the file tab to open a project PDF.",
      );
  }

  get separate() {
    return this.detached;
  }
  get pending() {
    return !!this.delivering || !!this.explicit || this.unconfirmed;
  }

  // Only an explicit Work System Save reaches this method. Autosave must
  // never invoke a dialog or return a second document's bytes.
  async saveSeparate() {
    if (this.preview || this.protectedView || !this.source) return undefined;
    if (this.explicit) return this.explicit;
    if (this.delivering) {
      const accepted = await this.delivering;
      if (accepted || this.detached || this.unconfirmed) return accepted;
    }
    const source = this.source;
    const state = await stateOf(this.page);
    if (
      this.preview ||
      this.protectedView ||
      source !== this.source ||
      this.capture
    )
      return false;
    if (state.active?.doc === source.doc && !this.detached) {
      if (this.unconfirmed) {
        workspace()?.notice(
          "Save the separate PDF before saving the original.",
        );
        return false;
      }
      return undefined;
    }
    if (!state.active || blocked(state)) return false;
    if (this.explicit) return this.explicit;
    if (this.delivering) return this.delivering;
    const save = async () => {
      const sent = this.lastOutput;
      await this.page.execute("file.save_as", {});
      const result = this.lastOutput;
      if (result === sent) return false;
      return result ?? false;
    };
    this.explicit = save();
    try {
      return await this.explicit;
    } finally {
      this.explicit = undefined;
    }
  }

  clearActions() {
    ++this.revision;
    this.unregister?.();
    this.unregister = undefined;
    this.menuKey = "";
  }

  updateActions() {
    this.clearActions();
    void this.refresh();
  }

  async refresh() {
    const source = this.source;
    if (!source || this.preview || mounted?.connection !== this) return;
    const rev = this.revision;
    const ticket = ++this.refreshTicket;
    try {
      const state = await stateOf(this.page);
      if (
        source !== this.source ||
        mounted?.connection !== this ||
        rev !== this.revision ||
        this.refreshTicket !== ticket
      )
        return;
      this.explainNativeAction(state.notice);
      this.publish(state, source);
    } catch {
      // An unavailable frame must not keep serving the previous document's menu.
      if (rev === this.revision && ticket === this.refreshTicket)
        this.clearActions();
    }
  }

  private publish(state: State, source: Source) {
    const view = state.active;
    const target = state.documents.find((d) => d.active && view?.doc === d.doc);
    if (
      !view ||
      !target ||
      !state.documents.some(
        (d) => d.doc === source.doc && d.name === source.name,
      )
    ) {
      this.clearActions();
      return;
    }
    const width = this.canvas.clientWidth || 0;
    const writable = !this.protectedView;
    const key = JSON.stringify([
      target.doc,
      target.pages,
      view.page,
      view.selected_pages,
      view.selected_comment,
      view.zoom_percent,
      state.quick_tool,
      state.mode,
      view.selected_annotation,
      view.selected_comments,
      state.annotation_color,
      view.find_open,
      width > 1000,
      width > 600,
      width >= 900,
      writable,
      state.disabled_commands,
    ]);
    if (key === this.menuKey) return;
    this.menuKey = key;
    const revision = ++this.revision;
    const current = () =>
      mounted?.connection === this &&
      this.source === source &&
      !this.preview &&
      revision === this.revision &&
      writable === !this.protectedView;
    const invoke = async (command: string, pageNumber?: number) => {
      if (
        !current() ||
        this.invoking ||
        this.capture ||
        this.delivering ||
        this.explicit
      )
        return;
      this.invoking = true;
      try {
        const latest = await stateOf(this.page);
        if (!current() || this.capture || this.delivering || this.explicit)
          return;
        if (
          blocked(latest) ||
          latest.active?.doc !== target.doc ||
          latest.active.page !== view.page ||
          latest.documents.find((d) => d.active)?.pages !== target.pages ||
          JSON.stringify(latest.active.selected_pages) !==
            JSON.stringify(view.selected_pages) ||
          JSON.stringify(latest.active.selected_comment) !==
            JSON.stringify(view.selected_comment) ||
          JSON.stringify(latest.active.selected_comments) !==
            JSON.stringify(view.selected_comments) ||
          (command.startsWith("color") &&
            (latest.quick_tool !== state.quick_tool ||
              latest.annotation_color !== state.annotation_color)) ||
          latest.disabled_commands?.includes(availabilityKey(command)) ||
          !latest.documents.some(
            (d) => d.doc === source.doc && d.name === source.name,
          )
        ) {
          workspace()?.notice(
            "The PDF changed or is busy. Return to the page and try again.",
          );
          return;
        }
        this.canvas.focus?.({ preventScroll: true });
        await this.page.request("ui.workspace", {
          id: command,
          doc: target.doc,
          ...(pageNumber !== undefined && { page: pageNumber }),
        });
      } catch {
        if (current())
          workspace()?.notice("Couldn’t run this command on the current PDF.");
      } finally {
        this.invoking = false;
        await this.refresh();
      }
    };
    const context: ActionContext = {
      findOpen: view.find_open,
      activeColor: state.annotation_color ?? undefined,
      page: view.page,
      pages: target.pages,
      zoom: view.zoom_percent,
      tool: state.quick_tool,
      mode: state.mode,
      selectedAnnotation: view.selected_annotation ?? undefined,
      width,
      writable,
      disabled: new Set(state.disabled_commands),
      invoke,
    };
    this.unregister = setFileActions(
      "pdfcraft",
      pdfActions(context),
      pdfActions(context, true),
    );
  }

  comments(
    places: CraftComment[],
    open: Parameters<NonNullable<CraftAdapter["comments"]>>[2],
  ) {
    const source = this.source;
    const uri = workspace()?.resourceUri;
    const current = () =>
      mounted?.connection === this &&
      this.source === source &&
      !this.detached &&
      !this.preview &&
      !this.protectedView &&
      uri === workspace()?.resourceUri;
    if (!source || !current() || !places.length) {
      this.threads.clear();
      return;
    }
    this.threads.replace(
      source.doc,
      places.flatMap(({ id, author, data }) => {
        // The engine checks the current page count and /Annots slot on every pass.
        const location = targetFor(data, 0xffffffff);
        return location ? [{ id, author, ...location }] : [];
      }),
      open,
      current,
    );
  }

  async open(page: CraftPage, name: string, base64: string) {
    this.threads.clear();
    this.clearActions();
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
    this.detached = false;
    this.unconfirmed = false;
    this.lastOutput = undefined;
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
        const source: Source = {
          doc: s.active.doc,
          name,
          uri: workspace()?.resourceUri,
          snapshot: bytes,
          protection: null,
        };
        if (!linked(s, source))
          throw new Error("PDF Editor opened a different document.");
        if (!this.preview) {
          const result = binding.safeParse(
            await page.request("ui.workspace", {
              id: "bind",
              doc: source.doc,
              writable: !this.hostReadOnly,
            }),
          );
          if (!result.success || result.data.doc !== source.doc)
            throw new Error(
              "Could not verify the linked PDF’s edit permissions.",
            );
          source.protection = result.data.protection;
        }
        this.source = source;
        await this.refresh();
        return;
      }
      if (s.notice && s.notice !== old.notice)
        throw new Error(s.notice.slice(0, 400));
      await delay();
    } while (Date.now() < deadline);
    throw new Error("PDF Editor did not open the PDF.");
  }

  async print(name: string) {
    const source = this.source;
    const ready = async () => {
      const state = await stateOf(this.page);
      const current = linked(state, source);
      return (
        this.source === source &&
        current &&
        !current.file.dirty &&
        !this.preview &&
        !this.detached &&
        !this.capture &&
        !this.pending &&
        !blocked(state)
      );
    };
    if (!source || name !== source.name || !(await ready()))
      throw new Error(
        "Return to the linked PDF and finish saving before printing.",
      );
    const snapshot = source.snapshot;
    const bytes = await printPdf(this.page, snapshot);
    if (source.snapshot !== snapshot || !(await ready()))
      throw new Error("The open PDF changed during printing.");
    return bytes;
  }

  // A restored draft or explicit conflict overwrite can target a revision the
  // editor never opened. Compare against the linked file, not its display name.
  // The kit still owns the revision and If-Match. This read grants no write.
  private async checkTarget(source: Source) {
    const io = workspace();
    const uri = source.uri;
    if (!io || !uri || uri !== io.resourceUri)
      throw new Error("The linked PDF changed.");
    let current: Uint8Array;
    try {
      current = new Uint8Array(await (await io.projectFile(uri)).arrayBuffer());
    } catch (error) {
      // The kit can keep a draft for the old source or recreate a missing
      // file with a create-only write. Neither replaces an existing file.
      if (["source_changed", "not_found"].includes(errorCode(error) ?? ""))
        return;
      throw error;
    }
    if (this.source !== source || uri !== io.resourceUri || this.protectedView)
      throw new Error("The linked PDF changed.");
    if (
      current.length === source.snapshot.length &&
      current.every((byte, index) => byte === source.snapshot[index])
    )
      return;
    if (!(await this.canReplace(source, current))) {
      io.notice(
        "The current PDF cannot be safely overwritten. Reload it to check its protection.",
      );
      throw new Error("The current PDF is protected or could not be verified.");
    }
  }

  async canReplace(source: Source, current: Uint8Array) {
    const inspection = await this.page.request("ui.workspace", {
      id: "check-target",
      doc: source.doc,
      blob: toBase64(current),
    });
    return (
      this.source === source &&
      !this.protectedView &&
      source.uri === workspace()?.resourceUri &&
      z
        .object({ doc: z.literal(source.doc), replace: z.literal(true) })
        .safeParse(inspection).success
    );
  }

  async save(page: CraftPage) {
    const source = this.source;
    if (
      source &&
      !this.preview &&
      !this.protectedView &&
      !this.detached &&
      !this.pending
    )
      await this.checkTarget(source);
    const before = await stateOf(page);
    if (
      this.preview ||
      this.protectedView ||
      this.detached ||
      this.pending ||
      !source ||
      source !== this.source ||
      source.uri !== workspace()?.resourceUri ||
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
        this.detached ||
        this.pending ||
        source.uri !== workspace()?.resourceUri ||
        !linked(after, source) ||
        capture.duplicate ||
        (after.notice !== before.notice &&
          after.notice?.includes("reopening failed"))
      )
        throw new Error("The open document changed during save.");
      const saved = checkedSave(capture.result, source.name);
      source.snapshot = new Uint8Array(saved.bytes);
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
  if (!b) throw new Error("PDF Editor has not started.");
  return b;
}
async function current(page: CraftPage) {
  const connection = bridge(page);
  return connection.separate
    ? null
    : linked(await stateOf(page), connection.source);
}
export const pdfcraft: CraftAdapter = {
  id: "pdfcraft",
  title: "PDF Editor",
  emptyTitle: "No PDFs yet",
  formats: { pdf: { save: "app" } },
  async preview({ name, bytes, signal }) {
    signal.throwIfAborted();
    if (!/\.pdf$/i.test(name) || !pdfHeader(bytes.slice(0, 1024).buffer))
      throw new Error("This file cannot be previewed as a PDF.");
    return bytes;
  },
  query({ author, preview }) {
    globalThis.__pdfcraftSettings = new PdfPreferences(
      preview ? undefined : workspace()?.preferences,
      author,
    );
    const query = new URLSearchParams({ control: "1" });
    if (author) query.set("author", author);
    return `?${query.toString()}`;
  },
  async ready(page, { preview }) {
    const canvas = document.getElementById("pdfcraft_canvas");
    if (!(canvas instanceof HTMLCanvasElement))
      throw new Error("Missing PDF Editor canvas.");
    const connection = new Bridge(canvas, preview, page);
    bridges.set(page, connection);
    mounted?.connection.threads.clear();
    mounted?.connection.clearActions();
    mounted = { page, connection };
    if (!globalThis.__pdfcraftSettings?.language)
      await set(page, "language", "en");
    if (!preview && typeof window !== "undefined" && window.addEventListener) {
      let timer: ReturnType<typeof setTimeout>;
      const refresh = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (canvas.isConnected) void connection.refresh();
        }, 120);
      };
      for (const type of ["keyup", "pointerup", "paste", "drop"])
        window.addEventListener(type, refresh, true);
      window.addEventListener(
        "wheel",
        (event) => {
          if (event.isTrusted && (event.deltaX || event.deltaY)) refresh();
        },
        { passive: true, capture: true },
      );
      canvas.addEventListener("pdfcraft:dirty", refresh, true);
      if (typeof ResizeObserver !== "undefined")
        new ResizeObserver(refresh).observe(canvas);
    }
    if (preview) await set(page, "default-mode", "read");
  },
  async canOverwrite(page, name, bytes) {
    const connection = bridge(page);
    const source = connection.source;
    if (
      !source ||
      source.name !== name ||
      connection.protectedView ||
      !source.uri ||
      source.uri !== workspace()?.resourceUri
    )
      return false;
    return connection.canReplace(source, bytes);
  },
  canSaveOpened(name) {
    const source = mounted?.connection.source;
    return !!source && source.name === name && source.protection === null;
  },
  readOnly(active) {
    if (!mounted) return;
    const { connection, page } = mounted;
    if (connection.hostReadOnly === active) return;
    connection.hostReadOnly = active;
    const protectedView = connection.protectedView;
    if (protectedView) connection.threads.clear();
    if (connection.source && !connection.preview) {
      void page
        .request("ui.workspace", {
          id: "permission",
          doc: connection.source.doc,
          writable: !protectedView,
        })
        .catch(() => {});
      void set(page, "mode", protectedView ? "read" : "all").catch(() => {});
    }
    connection.updateActions();
  },
  async theme(page, theme) {
    await set(page, "theme", theme);
  },
  open(page, name, base64) {
    return bridge(page).open(page, name, base64);
  },
  print(page, name) {
    return bridge(page).print(name);
  },
  saveSeparate(page) {
    return bridge(page).saveSeparate();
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
      busy:
        !doc ||
        blocked(state) ||
        bridge(page).pending ||
        (bridge(page).separate && doc.file.dirty),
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
        ((c.id.startsWith("file.") && c.id !== "file.save_as") ||
          c.id === "print.dialog") &&
        c.shortcut
          ? [c.shortcut]
          : [],
      );
  },
  comments(page, places, open) {
    bridge(page).comments(places, open);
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
    await bridge(page).refresh();
  },
  async missing(page, places) {
    const doc = await current(page);
    if (!doc) throw new Error("The linked PDF is not active.");
    return places.map((p) => !targetFor(p, doc.file.pages));
  },
  async context(page, name) {
    const state = await stateOf(page);
    const doc = linked(state, bridge(page).source);
    if (!doc || bridge(page).separate) return null;
    const { file, view } = doc;
    const protection = bridge(page).source?.protection;
    const selectedPages = view.selected_pages.slice(0, 64);
    const visiblePages = view.pages_on_screen.slice(0, 32).map((p) => p.page);
    const text = [
      `${name.slice(0, 300)} is open in PDF Editor.`,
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
      protection ? `Read-only PDF (${protection}).` : "",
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
        protection: protection ?? null,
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
