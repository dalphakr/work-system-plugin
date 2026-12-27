import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  CraftPlace,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 as decode } from "../craft-kit/bytes.ts";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { activeDrawingTools, drawingTools, invokeTool } from "./commands.ts";
import { openDxf, saveDxf } from "./dxf-save.ts";
import {
  base64Text,
  fontSample,
  fromBase64,
  isFont,
  registerFont,
} from "./fonts.ts";
import { notice, sendOutput, workspace } from "./outputs.ts";
import { Preferences } from "./preferences.ts";
import { previewDrawing } from "./preview.ts";
import { type DrawingFormat, printDrawing } from "./print.ts";
import {
  type Host,
  linkFonts,
  namedFiles,
  namedFonts,
  noReferences,
  type References,
  shxKey,
} from "./references.ts";

// CADCraft's page commands (window.cadcraft, the control channel of
// docs/control-protocol.md) behind the kit's adapter.

const drawingFile = z.object({
  index: z.number().int(),
  active: z.boolean(),
  dirty: z.boolean(),
  path: z.string().nullish(),
  title: z.string(),
  revision: z.number(),
  blockEditor: z.string().nullish(),
});
type DrawingFile = z.output<typeof drawingFile>;
const screen = z.object({
  measuring: z.boolean().optional(),
  session: z.object({
    documents: z.array(drawingFile),
    running: z.string().nullish(),
  }),
  ui: z.object({
    dialog: z.string().nullish(),
    showPalettes: z.boolean().optional(),
    webPalette: z.string().nullish(),
    showToolsets: z.boolean().optional(),
  }),
  closePrompt: z.unknown().nullish(),
});
const point = z.tuple([z.number(), z.number()]);
const drawing = z.object({
  title: z.string(),
  space: z.string(),
  entityCount: z.number(),
  counts: z.record(z.string(), z.number()),
  extents: z.tuple([point, point]).nullish(),
  layers: z.array(
    z.object({
      name: z.string(),
      on: z.boolean(),
      frozen: z.boolean(),
      locked: z.boolean(),
    }),
  ),
  currentLayer: z.string(),
  layouts: z.array(z.string()),
  selection: z.array(z.string()),
  undo: z.array(z.string()),
  skipped: z.object({ count: z.number() }),
  readNotes: z.array(z.string()),
});
type Drawing = z.output<typeof drawing>;
const opened = z.object({ warnings: z.array(z.string()).optional() });
const commands = z.array(
  z.object({
    id: z.string(),
    shortcut: z.string().nullish(),
    menu: z.array(z.string()).nullish(),
  }),
);
const bytes = z.object({ data: z.string() });
const writeReport = z.object({
  notSaved: z.record(z.string(), z.number()).optional(),
});
function verifyWriteReport(value: unknown) {
  const lost = writeReport.parse(value).notSaved;
  if (lost && Object.keys(lost).length)
    throw Error("CAD cannot preserve every object in this DXF version.");
}
const entity = z.object({
  handle: z.string(),
  type: z.string(),
  layer: z.string().nullish(),
  geometry: z.unknown().optional(),
});
const entities = z.object({ count: z.number(), entities: z.array(entity) });
const lisp = z.object({ value: z.string().nullish() });
const prompt = z.object({
  prompt: z.string().nullish(),
  running: z.string().nullish(),
});
const output = z.object({ name: z.string(), bytes: z.instanceof(ArrayBuffer) });
const handle = z.string().regex(/^[0-9A-Fa-f]{1,16}$/);
const place = z.object({
  space: z.string().min(1),
  handles: z.array(handle).min(1),
});

/** The web DWG decoder produces a view only. It has no linked writer. */
export const formats: Record<string, CraftFormat> = {
  dxf: { save: "app" },
  dwg: {},
};

const isDwg = (name: string) => /\.dwg$/i.test(name);

const binaryDxf = "AutoCAD Binary DXF\r\n\x1a\0";

/** The start of a file as Latin-1 text, from its base64. */
export function head(base64: string, size = 65_536) {
  const chars = Math.ceil(size / 3) * 4;
  try {
    return atob(base64.slice(0, chars));
  } catch {
    return "";
  }
}

/** Whether a DXF is binary, which a save must keep. */
export function isBinaryDxf(start: string) {
  return start.startsWith(binaryDxf);
}

/** The AutoCAD version a DXF's header declares ($ACADVER), such as AC1015. */
export function dxfVersion(start: string) {
  return /\$ACADVER[\s\S]{0,24}?(AC\d{4})/.exec(start)?.[1] ?? null;
}

const versions: Record<string, string> = {
  AC1006: "R10",
  AC1009: "R11/R12",
  AC1012: "R13",
  AC1014: "R14",
};
/** The DXF versions CADCraft writes, by their $ACADVER code. */
export const writtenVersions = new Set([
  "AC1015",
  "AC1018",
  "AC1021",
  "AC1024",
  "AC1027",
  "AC1032",
]);

/**
 * Why saving would not give this file back as it was, or null. CADCraft
 * writes DXF 2000 to 2018 (AC1015 to AC1032) and leaves out what its reader
 * left out (docs/file-format-parity.md), so such a file is never written over.
 */
export function saveRefusal(read: {
  version: string | null;
  skipped: number;
  notes: readonly string[];
}) {
  if (read.skipped > 0 || read.notes.length > 0) {
    const what =
      read.skipped > 0
        ? `${read.skipped} ${read.skipped === 1 ? "record" : "records"}`
        : "part of it";
    const notes = read.notes.length ? ` (${read.notes.join(" ")})` : "";
    return `CAD left out ${what} when it read this file${notes}, so it doesn't save over it.`;
  }
  if (!read.version)
    return "This DXF doesn't say which AutoCAD version it is. CAD would save it as DXF 2018, so it doesn't save over it.";
  const older = versions[read.version];
  if (older || read.version < "AC1015")
    return `This is an AutoCAD ${older ?? read.version} DXF. CAD saves DXF 2000 or later, so it doesn't save over it.`;
  if (!writtenVersions.has(read.version))
    return `This DXF is version ${read.version}, which CAD doesn't write, so it doesn't save over it.`;
  return null;
}

type Open = {
  /** The Work System file name the drawing was opened and is saved under. */
  name: string;
  /** The open drawing's name in CADCraft (path, else title), which Save As changes. */
  key: string;
  /** The file's $ACADVER, which every save keeps. */
  version: string | null;
  binary: boolean;
  /** Never advance on capture. Only opening another revision replaces this pair. */
  baseline?: ReturnType<typeof openDxf>;
  /** Why saving over the file is refused. */
  refusal: string | null;
  /** The drawing's unsaved changes as last told to the kit. */
  dirty: boolean;
  /**
   * Saved while the Block Editor was open, so the saved file lacks what it
   * changes until it closes.
   */
  inBlockEditor: boolean;
  /**
   * A Save As made a copy while the drawing had unsaved changes. CADCraft
   * then counts it as saved, but the Work System file still lacks them, so
   * it stays unsaved until the screen saves it.
   */
  copied: boolean;
  /** The fonts, xrefs and images the drawing names, as linked or not. */
  references: References;
  /** An SHX font shown as sample text, not a drawing. */
  font: boolean;
  reflectTools?: (state: z.output<typeof screen>) => void;
};

const files = new WeakMap<CraftPage, Open>();
const previews = new WeakMap<CraftPage, boolean>();
/** Why saving is refused, by the Work System file name opened in this frame. */
const refusals = new Map<string, string | null>();
const refusalListeners = new Set<(refusal: string | null) => void>();
const referenceListeners = new Set<(references: References) => void>();
/** The host's reads for this File screen, absent in a Preview or attachment. */
let host: Host | undefined;
/** Counts opens, so an earlier file's lookups are dropped. */
let opens = 0;

/** Hears why saving is refused for the file shown, or null when it isn't. */
export function onSaveRefusal(listener: (refusal: string | null) => void) {
  refusalListeners.add(listener);
  return () => refusalListeners.delete(listener);
}

function tellRefusal(refusal: string | null) {
  for (const listener of refusalListeners) listener(refusal);
}

/** Hears which fonts, xrefs and images of the file shown were linked or not. */
export function onReferences(listener: (references: References) => void) {
  referenceListeners.add(listener);
  return () => referenceListeners.delete(listener);
}

function tellReferences(references: References) {
  for (const listener of referenceListeners) listener(references);
}

async function inspectScreen(page: CraftPage) {
  return screen.parse(await page.uiInspect({}));
}

async function inspectDrawing(page: CraftPage) {
  return drawing.parse(await page.docInspect({ entities: false }));
}

const nameOf = (file: DrawingFile) => file.path ?? file.title;

/** The open drawing of the Work System file, when exactly one has its name. */
export function drawingOf(files: readonly DrawingFile[], key: string) {
  const found = files.filter((file) => nameOf(file) === key);
  return found.length === 1 ? found[0] : undefined;
}

// The page's own events, for the file's drawing only. CADCraft posts every
// file it would download as cadcraft:save (Save As, exports, WBLOCK, other
// drawings) and one dirty flag for all its drawings. Only a save under the
// file's own name is the file. Every other file is the member's output, which
// the host saves as a new file.
const relayed = new WeakSet<Event>();
let listening = false;
// The web engine also uses saveAs:false for downloads with the same
// suggested filename. Only the adapter's own capture can acknowledge Save.
let sourceSave: Open | undefined;

/**
 * CADCraft's web engine writes WBLOCK's file nowhere: wblock builds the bytes
 * and keeps them only on the desktop (engine/src/cmd/blocks/wblock.rs).
 */
export const wblockNotice =
  "CAD's web engine doesn't write WBLOCK files. Export the drawing, or ask the Agent to write the block with the CAD skill.";

function listen(page: CraftPage) {
  if (listening) return;
  listening = true;
  const canvas = document.getElementById("cadcraft_canvas");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wblockOpen = false;
  const report = async () => {
    const file = files.get(page);
    if (!file || !canvas) return;
    const shown = await inspectScreen(page).catch(() => undefined);
    if (!shown || files.get(page) !== file) return;
    file.reflectTools?.(shown);
    // Said once each time the Write Block dialog opens, before it "writes".
    const wblock = shown.ui.dialog === "wblock";
    if (wblock && !wblockOpen && !previews.get(page)) notice(wblockNotice);
    wblockOpen = wblock;
    const list = shown.session.documents;
    // With other drawings open, CADCraft's one dirty flag can stay set while
    // this drawing changes, so look again while they are open.
    if (list.length > 1) later(1000);
    const target = drawingOf(list, file.key);
    const dirty = (target?.dirty ?? false) || file.copied;
    if (file.inBlockEditor && target && target.blockEditor == null) {
      // The Block Editor closed after a save made while it was open: what it
      // put in the drawing is a new edit, though the drawing never stopped
      // being dirty.
      file.inBlockEditor = false;
      if (dirty && file.dirty) relay(file, false);
    }
    if (dirty === file.dirty) return;
    relay(file, dirty);
  };
  const relay = (file: Open, dirty: boolean) => {
    file.dirty = dirty;
    const event = new CustomEvent("cadcraft:dirty", { detail: { dirty } });
    relayed.add(event);
    canvas?.dispatchEvent(event);
  };
  const later = (delay = 120) => {
    clearTimeout(timer);
    timer = setTimeout(() => void report(), delay);
  };
  window.addEventListener(
    "cadcraft:save",
    (event) => {
      const file = files.get(page);
      const message = output.safeParse(
        event instanceof CustomEvent ? event.detail : undefined,
      );
      if (file && sourceSave === file && message.data?.name === file.name)
        return;
      // Another file, which only the host creates.
      event.stopImmediatePropagation();
      if (!file || !message.success || previews.get(page)) return;
      const { name, bytes } = message.data;
      if (isDwg(name)) {
        notice("CAD cannot write a DWG file.");
        return;
      }
      // A Save As copy leaves CADCraft's drawing saved, not the file.
      if (file.dirty) file.copied = true;
      void follow(page, file, name);
      void sendOutput(
        name.toLowerCase() === file.name.toLowerCase()
          ? name.replace(/\.dxf$/i, " copy.dxf")
          : name,
        bytes,
      );
    },
    true,
  );
  window.addEventListener(
    "cadcraft:dirty",
    (event) => {
      if (relayed.has(event)) return;
      event.stopImmediatePropagation();
      void report();
    },
    true,
  );
  for (const type of ["keyup", "pointerup"])
    window.addEventListener(type, () => later(), true);
}

/** After a Save As of the file's drawing, it goes by the new name. */
async function follow(page: CraftPage, file: Open, name: string) {
  const shown = await inspectScreen(page).catch(() => undefined);
  if (!shown) return;
  const list = shown.session.documents;
  if (drawingOf(list, file.key)) return;
  const active = list.find((item) => item.active);
  if (active && nameOf(active) === name && drawingOf(list, name))
    file.key = name;
}

/** Comment places hold at most this many object handles (4 KB anchors). */
const maxHandles = 200;

/** Below this width CADCraft's side palettes leave little of the drawing. */
export const narrowWidth = 960;

/**
 * In a narrow frame, such as a Drawer, hides the Tool Sets, Layers and
 * Properties palettes, and shows the ones it hid again once the frame is wide.
 * A palette the member opens while it is narrow stays open. Returns the
 * palettes it hides now, which the member's settings still show.
 */
function fitPalettes(page: CraftPage): () => Record<string, boolean> {
  const stage = document.getElementById("craft-stage");
  let hidden: Record<string, boolean> = {};
  const shown = () => ({ ...hidden });
  if (!stage || typeof ResizeObserver === "undefined") return shown;
  let narrow = false;
  let queue = Promise.resolve();
  new ResizeObserver(([entry]) => {
    const width = entry?.contentRect.width ?? 0;
    if (!width || width < narrowWidth === narrow) return;
    narrow = width < narrowWidth;
    const now = narrow;
    queue = queue
      .then(async () => {
        if (now) {
          const { ui } = await inspectScreen(page);
          hidden = {};
          if (ui.showPalettes) hidden.showPalettes = true;
          if (ui.showToolsets) hidden.showToolsets = true;
          if (Object.keys(hidden).length)
            await page.request("ui.set", {
              showPalettes: false,
              showToolsets: false,
            });
        } else if (Object.keys(hidden).length) {
          await page.request("ui.set", hidden);
          hidden = {};
        }
      })
      .catch(() => {});
  }).observe(stage);
  return shown;
}

/** A selection as a comment place: its space and first handles. */
export function anchorPlace(
  space: string,
  handles: readonly string[],
  types: readonly string[],
): CraftPlace | null {
  if (!handles.length || space.length > 255) return null;
  const kept = handles.slice(0, maxHandles);
  const where = space === "Model" ? "" : `${space} · `;
  let what: string;
  if (handles.length === 1) what = `${types[0] ?? "Object"} ${handles[0]}`;
  else {
    const distinct = [...new Set(types)];
    const named = distinct.slice(0, 3).join(", ");
    what = `${handles.length} objects${named ? `: ${named}${distinct.length > 3 ? ", …" : ""}` : ""}`;
  }
  const label = where + what;
  return {
    data: { space, handles: kept },
    label: label.length > 200 ? `${label.slice(0, 199)}…` : label,
  };
}

/** A LISP list of strings for handles already checked as hex. */
function lispHandles(handles: readonly string[]) {
  return `(list ${handles.map((h) => `"${h}"`).join(" ")})`;
}

/** Which of the handles name an object of the drawing, in any space. */
async function present(page: CraftPage, handles: readonly string[]) {
  if (!handles.length) return [];
  const { value } = lisp.parse(
    await page.execute("lisp", {
      code: `(mapcar (function (lambda (h) (if (handent h) T nil))) ${lispHandles(handles)})`,
    }),
  );
  const found = (value ?? "").replace(/[()]/g, " ").trim().split(/\s+/);
  return handles.map((_, index) => found[index] === "T");
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function summary(value: unknown, limit: number) {
  const text = JSON.stringify(value) ?? "";
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Keys of a CADCraft shortcut that belong to the host's file handling. */
const hostFileCommands = new Set(["ui.open", "ui.quit"]);

const moves = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Tab",
  "Enter",
  "Escape",
]);
// Copy, select all and find leave the drawing as it is.
const viewCommandKeys = new Set(["c", "a", "f"]);

/**
 * Whether a key edits the drawing in a read-only screen. Typed text goes to
 * CADCraft's command line, which runs commands, and Delete erases the
 * selection. Function keys switch drafting aids such as Grid and Ortho.
 */
export function editsOnKey(
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
  >,
) {
  if (event.isComposing) return true;
  const { key } = event;
  if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta")
    return false;
  if (event.metaKey || event.ctrlKey)
    return !(moves.has(key) || viewCommandKeys.has(key.toLowerCase()));
  if (moves.has(key) || /^F([1-9]|1[0-2])$/.test(key)) return false;
  return key.length === 1 || key === "Backspace" || key === "Delete";
}

async function renderDrawing(
  page: CraftPage,
  name: string,
  format: DrawingFormat = "pdf",
) {
  const file = files.get(page);
  const shown = await inspectScreen(page);
  const target = file && drawingOf(shown.session.documents, file.key);
  if (!file || file.name !== name || !target?.active)
    throw new Error("Return to the project drawing before rendering.");
  if (
    shown.session.running ||
    shown.ui.dialog ||
    shown.closePrompt ||
    target.blockEditor != null
  )
    throw new Error(
      "Finish the current drawing command or close the editor before rendering.",
    );
  const bytes = await printDrawing(page, format);
  const current = drawingOf(
    (await inspectScreen(page)).session.documents,
    file.key,
  );
  if (
    files.get(page) !== file ||
    !current?.active ||
    target.revision !== current.revision
  )
    throw new Error("The drawing changed during rendering.");
  return bytes;
}

let readOnly = false;
let activePage: CraftPage | undefined;
let releaseActions: (() => void) | undefined;

function drawingActions(page: CraftPage, file: Open) {
  const io = workspace();
  const uri = io?.resourceUri;
  if (
    !io?.exportFile ||
    !uri?.startsWith("ws-file://") ||
    new URL(uri).searchParams.has("ref")
  )
    return;
  const current = () => files.get(page) === file && uri === io.resourceUri;
  let working = false;
  const formats: DrawingFormat[] = ["dxf", "pdf", "png", "svg"];
  const actions: FileAction[] = formats.map((format) => ({
    id: `export-${format}`,
    group: "export",
    label:
      format === "dxf"
        ? "Drawing version (.dxf)"
        : `${format.toUpperCase()} (.${format})`,
    async run() {
      if (!current() || working) return;
      working = true;
      try {
        if (format === "dxf") {
          const shown = await inspectScreen(page);
          if (!current()) return;
          if (
            !drawingOf(shown.session.documents, file.key)?.active ||
            shown.closePrompt ||
            shown.session.documents.some((d) => d.blockEditor != null)
          )
            throw Error("Return to the project drawing to export.");
          await invokeTool(page, "Drawing version", file.name);
          return;
        }
        const bytes = await renderDrawing(page, file.name, format);
        const base = file.name.replace(/\.(dxf|dwg)$/i, "");
        if (current()) await io.exportFile?.(`${base}.${format}`, bytes);
      } catch (error) {
        if (current())
          notice(
            error instanceof Error && error.name === "Error"
              ? error.message
              : "Couldn’t export the drawing.",
          );
      } finally {
        working = false;
      }
    },
  }));
  for (const { command, edits, ...tool } of drawingTools) {
    actions.push({
      ...tool,
      disabled: !!edits && (readOnly || !!file.refusal),
      async run() {
        if (!current() || working) return;
        const shown = await inspectScreen(page);
        if (!current()) return;
        if (
          shown.session.running ||
          shown.ui.dialog ||
          shown.closePrompt ||
          !drawingOf(shown.session.documents, file.key)?.active
        )
          return notice(
            "Finish the current command and return to the project drawing.",
          );
        if (edits && (readOnly || file.refusal)) return;
        working = true;
        try {
          await invokeTool(page, command, file.name);
          if (current()) void refresh();
          if (current())
            document
              .getElementById("cadcraft_canvas")
              ?.focus({ preventScroll: true });
        } finally {
          working = false;
        }
      },
    });
  }
  let dispose = setFileActions("cadcraft", actions);
  let active = "";
  let released = false;
  const reflect = (state: z.output<typeof screen>) => {
    if (released || !current()) return;
    const ids = activeDrawingTools(state);
    const key = ids.join(",");
    if (key === active) return;
    active = key;
    dispose = setFileActions(
      "cadcraft",
      actions.map((action) =>
        ids.includes(action.id) ? { ...action, checked: true } : action,
      ),
    );
  };
  async function refresh() {
    const state = await inspectScreen(page).catch(() => undefined);
    if (state) reflect(state);
  }
  file.reflectTools = reflect;
  void refresh();
  return () => {
    released = true;
    if (file.reflectTools === reflect) delete file.reflectTools;
    dispose();
  };
}

export const cadcraft: CraftAdapter = {
  id: "cadcraft",
  title: "CAD",
  formats,
  emptyTitle: "No drawings yet",

  // CADCraft reads ?webgl, ?cpu and ?sample only. The host mode comes from
  // data-host="page" on the canvas, and it has no author setting.
  query() {
    return "";
  },

  async ready(page, { preview }) {
    previews.set(page, preview);
    await page.execute("ui.language", { lang: "en" });
    // The member's settings from earlier sessions, before the screen's own.
    // A Preview keeps CADCraft's defaults and saves nothing.
    if (preview) {
      await page.request("ui.set", {
        showToolsets: false,
        showPalettes: false,
        showViewcube: false,
        showCommandLine: false,
        showStatusBar: false,
        showToolbar: false,
        showFileTabs: false,
        inWindowMenu: false,
      });
      return;
    }
    const storage = workspace()?.preferences;
    let shown = (): Record<string, boolean> => ({});
    const kept = storage
      ? new Preferences(page, storage, () => shown())
      : undefined;
    await page.request("ui.set", {
      showToolsets: false,
      showPalettes: false,
      showViewcube: false,
      historyLines: 0,
    });
    await kept?.restore().catch(() => {});
    // File controls live in the Work System menu. Keep CAD tools and the command line.
    await page.request("ui.set", {
      showFileTabs: false,
      inWindowMenu: false,
      showToolbar: false,
    });
    shown = fitPalettes(page);
    if (kept)
      for (const type of ["keyup", "pointerup"])
        window.addEventListener(type, () => kept.later(), true);
  },

  readOnly(active) {
    if (readOnly === active) return;
    readOnly = active;
    const page = activePage;
    const file = page && files.get(page);
    if (!page || !file || file.font || previews.get(page)) return;
    releaseActions?.();
    releaseActions = drawingActions(page, file);
  },

  // Reads of the project's SHX fonts for the file shown.
  bindHost(bound) {
    host = bound;
  },

  async theme(page, theme) {
    await page.execute("ui.theme", { theme });
  },

  async open(page, name, base64) {
    const start = head(base64);
    const dwg = isDwg(name);
    if (!isFont(name) && dwg !== /^AC10\d{2}/.test(start))
      throw new Error("The drawing contents do not match the file extension.");
    if (!previews.get(page)) {
      releaseActions?.();
      releaseActions = undefined;
      listen(page);
      activePage = page;
    }
    files.delete(page);
    if (!previews.get(page)) refusals.clear();
    if (isFont(name)) return showFont(page, name, base64);
    const before = (await inspectScreen(page)).session.documents;
    const result = opened.parse(
      await page.execute("open", { name, data: base64 }),
    );
    // The file is CADCraft's only drawing: close the ones shown before,
    // the last first so the earlier indexes stay put.
    for (const file of before.toSorted((a, b) => b.index - a.index))
      await page.execute("close", { index: file.index });
    // A stored paper layout or viewport can leave most of Model off screen.
    // Both commands adjust the view only, without editing the DXF.
    await page.execute("layout.set", { name: "Model" });
    await page.execute("zoom.extents", {});
    const read = await inspectDrawing(page);
    let refusal = dwg
      ? "DWG is read-only. Custom objects and 3D features may be missing from this view."
      : saveRefusal({
          version: dxfVersion(start),
          skipped: read.skipped.count,
          notes: [...new Set([...read.readNotes, ...(result.warnings ?? [])])],
        });
    const version = dwg ? null : dxfVersion(start);
    const binary = isBinaryDxf(start);
    let baseline: Open["baseline"];
    if (!refusal && version && !previews.get(page)) {
      try {
        // Measure writer normalization separately from any subsequent edit.
        // document.bytes leaves the undo stack and the file's identity alone.
        const snapshot = await page.execute("document.bytes", {
          format: "dxf",
          version,
          binary,
        });
        verifyWriteReport(snapshot);
        baseline = openDxf(decode(base64), decode(bytes.parse(snapshot).data));
        if (
          baseline.source.version !== version ||
          baseline.source.binary !== binary
        )
          throw Error("The DXF header does not match the opened document.");
      } catch (error) {
        baseline = undefined;
        refusal =
          error instanceof Error && error.name === "Error"
            ? error.message
            : "CAD cannot verify the original DXF records.";
      }
    }
    files.set(page, {
      name,
      key: name,
      version,
      binary,
      baseline,
      refusal,
      dirty: false,
      inBlockEditor: false,
      copied: false,
      references: noReferences(),
      font: false,
    });
    if (previews.get(page)) return;
    refusals.clear();
    refusals.set(name, refusal);
    tellRefusal(refusal);
    const entry = files.get(page);
    tellReferences(noReferences());
    if (entry) {
      releaseActions = drawingActions(page, entry);
      void lookUp(page, entry, ++opens);
    }
  },

  // A DXF CADCraft can't give back as it was opens read-only.
  canSaveOpened(name) {
    return /\.dxf$/i.test(name) && refusals.get(name) === null;
  },

  async transformSave(page, name, encoded) {
    const file = files.get(page);
    if (
      !file?.baseline ||
      file.name !== name ||
      file.refusal ||
      previews.get(page)
    )
      throw Error("The original drawing is no longer available for saving.");
    try {
      const result = saveDxf(file.baseline, encoded);
      tellRefusal(null);
      return result;
    } catch (error) {
      const reason =
        error instanceof Error && error.name === "Error"
          ? error.message
          : "CAD could not verify the updated DXF.";
      tellRefusal(
        reason +
          " The original is unchanged. Undo the last edit or export a separate drawing.",
      );
      throw error;
    }
  },

  // Save As under the file's own name, at the version and encoding the file
  // was opened with, whatever CADCraft's Default Save Format says: CADCraft
  // writes the drawing, posts it as cadcraft:save and counts it as saved.
  async save(page) {
    const file = files.get(page);
    if (previews.get(page) || file?.font)
      throw new Error("This file is read-only.");
    if (!file) throw new Error("No drawing is open.");
    if (file.refusal || !file.version || !file.baseline)
      throw new Error(file.refusal ?? "This DXF has no version.");
    const list = (await inspectScreen(page)).session.documents;
    const target = drawingOf(list, file.key);
    if (!target) throw new Error("CAD no longer shows this file's drawing.");
    const active = list.find((item) => item.active);
    if (!target.active)
      await page.execute("document.switch", { index: target.index });
    try {
      sourceSave = file;
      const report = await page.execute("saveas", {
        path: file.name,
        version: file.version,
        binary: file.binary,
      });
      verifyWriteReport(report);
      file.key = file.name;
      file.inBlockEditor = target.blockEditor != null;
      file.copied = false;
    } finally {
      sourceSave = undefined;
      if (!target.active && active)
        await page
          .execute("document.switch", { index: active.index })
          .catch(() => {});
    }
  },

  async preview({ name, signal, engine }) {
    signal.throwIfAborted();
    const page = await engine();
    signal.throwIfAborted();
    if (!previews.get(page))
      throw new Error("Preview unavailable for this file.");
    const file = files.get(page);
    if (!file || file.name !== name) throw Error("Drawing unavailable.");
    const info = await inspectDrawing(page);
    const warning = isDwg(name)
      ? "DWG view. Custom objects and 3D features may be missing."
      : info.skipped.count || info.readNotes.length
        ? "Some drawing records could not be shown."
        : null;
    return previewDrawing(
      page,
      name,
      info.extents ?? null,
      warning,
      file.font,
      signal,
    );
  },
  print: renderDrawing,

  async encode(page, format) {
    return bytes.parse(await page.execute("document.bytes", { format })).data;
  },

  async inspect(page) {
    const [shown, read] = await Promise.all([
      inspectScreen(page),
      inspectDrawing(page),
    ]);
    const list = shown.session.documents;
    const file = files.get(page);
    const target =
      (file && drawingOf(list, file.key)) ?? list.find((item) => item.active);
    return {
      token: JSON.stringify([target?.index, target?.revision, read.undo]),
      undo: read.undo.length,
      // A command waiting for input, a dialog, a close prompt or the Block
      // Editor, whose changes aren't in the drawing until it closes.
      busy:
        shown.session.running != null ||
        shown.ui.dialog != null ||
        shown.closePrompt != null ||
        list.some((item) => item.blockEditor != null),
    };
  },

  // Saving with JSON parameters never opens a dialog.
  async holdsSave() {
    return false;
  },

  async undo(page) {
    await page.execute("u", {});
  },

  async redo(page) {
    await page.execute("redo", {});
  },

  async fileShortcuts(page) {
    return commands
      .parse(await page.commands())
      .flatMap(({ id, shortcut, menu }) =>
        shortcut && (menu?.[0] === "File" || hostFileCommands.has(id))
          ? [shortcut]
          : [],
      );
  },

  editsOnKey,

  async selection(page) {
    // A font's sample text is made when it opens: comments are on the file.
    if (files.get(page)?.font) return null;
    const read = await inspectDrawing(page);
    if (!read.selection.length) return null;
    const { entities: picked } = entities.parse(
      await page.execute("entities", { selected: true, limit: maxHandles }),
    );
    const types = new Map(picked.map((item) => [item.handle, item.type]));
    return anchorPlace(
      read.space,
      read.selection,
      read.selection.map((h) => types.get(h) ?? "Object"),
    );
  },

  async reveal(page, data) {
    if (files.get(page)?.font) return;
    const target = place.safeParse(data);
    if (!target.success) return;
    const read = await inspectDrawing(page);
    const { space, handles } = target.data;
    if (space !== read.space) {
      if (space !== "Model" && !read.layouts.includes(space)) return;
      await page.execute("layout.set", { name: space });
    }
    const found = await present(page, handles);
    const shown = handles.filter((_, index) => found[index]);
    if (!shown.length) return;
    await page.execute("select", { handles: shown });
    await page.execute("zoom.object", { handles: shown });
  },

  // A comment whose objects are all gone, or whose layout is, is Outdated.
  async missing(page, places) {
    if (files.get(page)?.font) return places.map(() => false);
    const read = await inspectDrawing(page);
    const parsed = places.map((data) => place.safeParse(data).data);
    const all = [...new Set(parsed.flatMap((item) => item?.handles ?? []))];
    const found = await present(page, all);
    const known = new Set(all.filter((_, index) => found[index]));
    return parsed.map(
      (item) =>
        !item ||
        (item.space !== "Model" && !read.layouts.includes(item.space)) ||
        !item.handles.some((h) => known.has(h)),
    );
  },

  async context(page, name) {
    const file = files.get(page);
    if (file?.font)
      return {
        text: `${name} is an SHX font, open read-only in CAD. It shows the font's letters, digits and the degree, plus-minus and diameter signs as text in that font. Drawings in the same project folder whose text styles name ${shxKey(name) ?? name} draw with it in CAD.`,
        structured: { file: name, kind: "SHX font" },
      };
    const [read, line] = await Promise.all([
      inspectDrawing(page),
      page.request("cmdline.state", {}).then((value) => prompt.parse(value)),
    ]);
    return describe(
      name,
      read,
      line,
      file?.refusal ?? null,
      file?.references ?? noReferences(),
      page,
    );
  },
};

/**
 * Shows an SHX font: opens a sample drawing whose text uses it in place of
 * the drawings shown before, then registers the font, which draws the
 * sample again. A font CADCraft can't read fails the open with its reason.
 */
async function showFont(page: CraftPage, name: string, base64: string) {
  const key = shxKey(name);
  if (!key)
    throw new Error("CAD reads SHX fonts by a file name ending in .shx.");
  if (!previews.get(page)) ++opens;
  const before = (await inspectScreen(page)).session.documents;
  const title = `${name}.dxf`;
  await page.execute("open", {
    name: title,
    data: base64Text(fontSample(key)),
  });
  // The drawings shown before are going: nothing of theirs is saved now.
  files.delete(page);
  for (const file of before.toSorted((a, b) => b.index - a.index))
    await page.execute("close", { index: file.index });
  await registerFont(key, fromBase64(base64));
  await page.execute("zoom.extents", {});
  files.set(page, {
    name,
    key: title,
    version: null,
    binary: false,
    refusal: null,
    dirty: false,
    inBlockEditor: false,
    copied: false,
    references: noReferences(),
    font: true,
  });
  if (previews.get(page)) return;
  refusals.clear();
  refusals.set(name, null);
  tellRefusal(null);
  tellReferences(noReferences());
}

/**
 * Finds what the drawing names outside itself and reads the SHX fonts from
 * its project. Fonts change only how text is drawn, never the drawing.
 */
async function lookUp(page: CraftPage, file: Open, generation: number) {
  const current = () => opens === generation && files.get(page) === file;
  try {
    const [fonts, outside] = await Promise.all([
      namedFonts(page),
      namedFiles(page),
    ]);
    const found =
      host && fonts.length
        ? await linkFonts(host, file.name, fonts, current)
        : { linked: [], missing: fonts };
    if (!current()) return;
    file.references = { ...found, ...outside };
    tellReferences(file.references);
  } catch {
    // The drawing shows as it is; the references are just not listed.
  }
}

async function describe(
  name: string,
  read: Drawing,
  line: z.output<typeof prompt>,
  refusal: string | null,
  references: References,
  page: CraftPage,
) {
  const where =
    read.space === "Model" ? "model space" : `the layout ${read.space}`;
  const counts = Object.entries(read.counts)
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => `${type} ${count}`);
  const lines = [
    `${name} is open in CAD, showing ${where}.`,
    `Objects here: ${read.entityCount}${counts.length ? ` (${counts.join(", ")})` : ""}.`,
  ];
  const structured: Record<string, Json> = {
    file: name,
    space: read.space,
    layouts: read.layouts,
    entityCount: read.entityCount,
    counts: read.counts,
    currentLayer: read.currentLayer,
  };
  if (read.extents) {
    const [[x0, y0], [x1, y1]] = read.extents;
    structured.extents = [
      [round(x0), round(y0)],
      [round(x1), round(y1)],
    ];
    lines.push(
      `Extents: (${round(x0)}, ${round(y0)}) to (${round(x1)}, ${round(y1)}).`,
    );
  }
  const layers = read.layers.slice(0, 100);
  structured.layers = layers.map((layer) => ({ ...layer }));
  lines.push(
    `Layers (${read.layers.length}): ` +
      layers
        .map((layer) => {
          const state = [
            !layer.on && "off",
            layer.frozen && "frozen",
            layer.locked && "locked",
          ].filter(Boolean);
          return state.length
            ? `${layer.name} (${state.join(", ")})`
            : layer.name;
        })
        .join(", ") +
      (read.layers.length > layers.length ? ", …" : "") +
      `. Current layer: ${read.currentLayer}.`,
  );
  if (read.layouts.length) lines.push(`Layouts: ${read.layouts.join(", ")}.`);
  if (read.selection.length) {
    const { entities: picked } = entities.parse(
      await page.execute("entities", { selected: true, limit: 20 }),
    );
    structured.selection = {
      count: read.selection.length,
      objects: picked.map((item) => ({
        handle: item.handle,
        type: item.type,
        layer: item.layer ?? null,
        geometry: summary(item.geometry, 400),
      })),
    };
    lines.push(
      `Selected: ${read.selection.length} ${read.selection.length === 1 ? "object" : "objects"}${picked.length < read.selection.length ? ` (the first ${picked.length} below)` : ""}:`,
      ...picked.map(
        (item) =>
          `- ${item.type} ${item.handle} on layer ${item.layer ?? "?"}: ${summary(item.geometry, 300)}`,
      ),
    );
  }
  if (line.running) {
    structured.command = { running: line.running, prompt: line.prompt ?? null };
    lines.push(`Command in progress: ${line.prompt ?? line.running}`);
  }
  if (read.readNotes.length) {
    structured.readNotes = read.readNotes.slice(0, 20);
    lines.push(
      `Reading the file left out: ${read.readNotes.slice(0, 5).join(" ")}`,
    );
  }
  if (refusal) {
    structured.saving = refusal;
    lines.push(refusal);
  }
  const { linked, missing, xrefs, images } = references;
  if (linked.length || missing.length || xrefs.length || images.length) {
    structured.references = {
      fontsFromProject: linked,
      missingFonts: missing,
      xrefs: xrefs.map((x) => ({ ...x })),
      images: images.map((i) => ({ ...i })),
    };
    if (linked.length)
      lines.push(`SHX fonts read from the project: ${linked.join(", ")}.`);
    if (missing.length)
      lines.push(
        `SHX fonts not found in the project, drawn with CAD's own font: ${missing.join(", ")}.`,
      );
    if (xrefs.length)
      lines.push(
        `External references the web engine can't load: ${xrefs.map((x) => `${x.name} (${x.path})`).join(", ")}.`,
      );
    if (images.length)
      lines.push(
        `Raster images the web engine can't load: ${images.map((i) => i.path || i.name).join(", ")}.`,
      );
  }
  return { text: lines.join("\n"), structured };
}
