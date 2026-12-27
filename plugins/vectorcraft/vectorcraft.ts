import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";
import { type PageRenderer, previewPdf } from "./artboard-preview.ts";
import { harmless, openArtwork } from "./artwork.ts";
import { checkedOverwrite, displayDiagnostic } from "./artwork-container.ts";
import { trackSettings } from "./editor-settings.ts";
import { exportedArtwork, outputName, outputQueue } from "./outputs.ts";
import manifest from "./plugin.json" with { type: "json" };
import { type ProjectHost, ProjectImages } from "./project-images.ts";
import { projectTools } from "./project-tools.ts";

const id = z.number().int().nonnegative();
const rect = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
const summary = z.object({
  uid: id,
  path: z.string().nullish(),
  revision: id,
  editToken: z.string().min(1),
  dirty: z.boolean(),
  history: z.array(z.string()),
  redo: z.array(z.string()),
  selection: z.array(id),
  selectionBounds: rect.nullish(),
  objects: id,
  currentLayer: id.nullish(),
  artboards: z.array(rect.extend({ name: z.string() })),
  tool: z.string(),
  units: z.string(),
  colorMode: z.string(),
});
const ui = z.object({
  ui: z.object({ status: z.string().optional() }).optional(),
  documents: z.array(z.object({ dirty: z.boolean() })),
  activeDocument: id.nullish(),
  dialogs: z.array(z.unknown()),
  fileDialog: z.unknown(),
  opening: z.array(z.unknown()),
  placing: z.array(z.unknown()),
  view: z.object({ artboard: id, zoom: z.number() }).nullish(),
});
const opened = z.object({
  index: id,
  format: z.string(),
  warnings: z.array(z.string()),
  missingLinks: z.array(z.unknown()),
  modifiedLinks: z.array(z.unknown()),
  updatedLinks: z.array(z.unknown()).optional(),
  restored: z.boolean().optional(),
  illustratorLayers: z.boolean().optional(),
});
const result = z.object({
  bytes: id,
  dataBase64: z.string().min(1),
  format: z.string(),
  warnings: z.array(z.string()),
  linked: z.array(z.unknown()).optional(),
  files: z.array(z.unknown()).optional(),
});
const node = z.object({
  id,
  kind: z.string(),
  name: z.string(),
  bounds: rect.nullish(),
  fill: z.string().optional().catch(undefined),
  stroke: z.string().optional().catch(undefined),
});
const place = z.object({ ids: z.array(id).min(1).max(128) });
// A registered writer is only a candidate. Opening the original must also pass the source checks.
const writers = new Map([
  ["vectorcraft", "vectorcraft"],
  ["drawcraft", "vectorcraft"],
  ["ai", "ai"],
  ["eps", "eps"],
  ["epsf", "eps"],
]);
export const formats: Record<string, CraftFormat> = Object.fromEntries(
  manifest.extensions["work-system"].fileTypes.map(({ extension }) => [
    extension,
    writers.has(extension) ? { save: "app" } : {},
  ]),
);
const sessions = new WeakMap<
  CraftPage,
  {
    uid: number;
    name: string;
    compress: boolean;
    format: string;
    editable: boolean;
    dirty: boolean;
    exportPending: boolean;
    refusedEdit?: string;
    importWarning?: string;
    artwork?: () => Promise<string>;
  }
>();
// A File frame has one active source. The host still owns permissions,
// reference, attachment, draft, conflict, and revision checks.
let writableName: string | undefined;
let host: ProjectHost | undefined;
let project: ReturnType<typeof projectTools> | undefined;
let readOnly = true;
const previews = new WeakSet<CraftPage>();
const approved = new WeakSet<Event>();
const settling = new WeakSet<CraftPage>();
const interacting = new WeakSet<CraftPage>();

const state = async (page: CraftPage) =>
  summary.parse(await page.docInspect({ limit: 0 }));
const screen = async (page: CraftPage) => ui.parse(await page.uiInspect({}));

async function active(page: CraftPage) {
  const current = sessions.get(page);
  const doc = await state(page);
  if (!current || doc.uid !== current.uid)
    throw Error("Return to the drawing opened by Work System.");
  return { current, doc };
}

// A stale anchor is normal, but a failed ID lookup also writes an error
// into the editor status bar. Restore only that lookup's own diagnostic.
async function staleAnchor(page: CraftPage, error: unknown, previous: string) {
  if (!(error instanceof Error) || !error.message.includes("no such object id"))
    throw error;
  const current = (await screen(page)).ui?.status;
  if (current && current === error.message)
    await page.request("ui.set", { status: previous });
}

async function nodes(page: CraftPage, ids: number[]) {
  const { uid, nodes } = summary
    .extend({ nodes: z.array(node) })
    .parse(await page.docInspect({ ids, depth: 0 }));
  if (uid !== sessions.get(page)?.uid) throw Error("Drawing changed.");
  return nodes;
}

function publish(kind: string, detail: object) {
  const canvas = document.getElementById("vectorcraft_canvas");
  if (!canvas) throw Error("The drawing canvas is unavailable.");
  const event = new CustomEvent(`vectorcraft:${kind}`, { detail });
  approved.add(event);
  canvas.dispatchEvent(event);
}

async function encoded(
  page: CraftPage,
  format: string,
  compress: boolean,
  hasPath = false,
) {
  const options =
    format === "vectorcraft"
      ? { compress }
      : format === "eps"
        ? { useArtboards: false, legacyDrawing: true }
        : { aiVersion: "pdf", pdfCompatible: true, legacyDrawing: true };
  const output = result.parse(
    // Save As retargets VectorCraft's internal path, even on the web. Serialize
    // without that path so subsequent source saves keep their original format.
    hasPath
      ? await page.execute("document.export", { format, ...options })
      : await page.execute("document.save", { format, options }),
  );
  if (
    output.format !== format ||
    output.warnings.length ||
    output.files?.length ||
    output.linked?.length
  )
    throw Error(
      displayDiagnostic(
        output.warnings[0] ??
          "The save requires other files or a different format.",
      ),
    );
  return output;
}

async function serialize(page: CraftPage, snapshot = active(page)) {
  const { doc, current } = await snapshot;
  if (!current.editable || current.name !== writableName || previews.has(page))
    throw Error("This drawing is read-only.");
  const view = await screen(page);
  if (
    view.documents.length !== 1 ||
    view.activeDocument !== 0 ||
    view.dialogs.length ||
    view.opening.length ||
    view.placing.length ||
    view.fileDialog != null
  )
    throw Error("Finish the active drawing operation first.");
  const output = current.artwork
    ? await current.artwork().then((dataBase64) => ({
        dataBase64,
        bytes: fromBase64(dataBase64).byteLength,
        format: current.format,
        warnings: [],
      }))
    : await encoded(page, current.format, current.compress, !!doc.path);
  const bytes = decoded(output);
  const after = await active(page);
  if (after.current !== current || after.doc.revision !== doc.revision)
    throw Error("Drawing changed while saving.");
  return { current, bytes, output, snapshot: doc };
}

function decoded(output: z.infer<typeof result>) {
  const raw = atob(output.dataBase64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  if (bytes.length !== output.bytes) throw Error("Incomplete drawing.");
  return bytes;
}

// A PDF-compatible native drawing contains all its artboards. Bound the
// extra JSON parse and delegate compressed or older files to the engine.
function embeddedPdf(bytes: Uint8Array) {
  if (bytes.length > 8 * 1024 * 1024 || bytes[0] !== 123) return;
  try {
    const data = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (
      data?.format !== "vectorcraft" ||
      data.version !== 5 ||
      data.pdfCompatible !== true ||
      !Array.isArray(data.document?.artboards) ||
      data.pdf?.mime !== "application/pdf" ||
      typeof data.pdf.data !== "string"
    )
      return;
    const pdf = fromBase64(data.pdf.data);
    if (
      new TextDecoder().decode(pdf.subarray(0, 5)) === "%PDF-" &&
      new TextDecoder().decode(pdf.subarray(-1024)).includes("%%EOF")
    )
      return { pdf, artboards: data.document.artboards as unknown[] };
  } catch {
    // The drawing reader reports malformed input.
  }
}

async function renderArtboards(page: CraftPage, name: string) {
  const { current, doc } = await active(page);
  if (current.name !== name || (await vectorcraft.inspect(page)).busy)
    throw Error("Finish the active drawing operation before printing.");
  // Export to memory, with no path or embedded editable document.
  const pdf = result.parse(
    await page.execute("document.export", {
      format: "pdf",
      useArtboards: true,
      preserveEditing: false,
    }),
  );
  if (
    pdf.format !== "pdf" ||
    !pdf.dataBase64.startsWith("JVBERi") ||
    pdf.files?.length
  )
    throw Error("Vector could not render the drawing for printing.");
  const after = await active(page);
  if (after.current !== current || after.doc.revision !== doc.revision)
    throw Error("The drawing changed while preparing to print.");
  return { pdf: decoded(pdf), artboards: doc.artboards };
}

export function vectorPreview(
  render?: PageRenderer,
): NonNullable<CraftAdapter["preview"]> {
  return async ({ name, bytes, signal, engine }) => {
    signal.throwIfAborted();
    if (/\.(vectorcraft|drawcraft)$/i.test(name)) {
      const embedded = embeddedPdf(bytes);
      if (embedded)
        return previewPdf(embedded.pdf, embedded.artboards, signal, render);
    }
    if (
      (/\.png$/i.test(name) &&
        bytes.length >= 8 &&
        [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) ||
      (/\.jpe?g$/i.test(name) &&
        bytes[0] === 255 &&
        bytes[1] === 216 &&
        bytes[2] === 255) ||
      (/\.pdf$/i.test(name) &&
        new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-")
    )
      return bytes;
    const page = await engine();
    signal.throwIfAborted();
    if (!previews.has(page))
      throw new Error("Preview unavailable for this file.");
    const result = await renderArtboards(page, name);
    signal.throwIfAborted();
    return previewPdf(result.pdf, result.artboards, signal, render);
  };
}

export const vectorcraft: CraftAdapter = {
  id: "vectorcraft",
  title: "Vector",
  emptyTitle: "No drawings yet",
  formats,
  query: () => "?lang=en",
  canSaveOpened(name) {
    return name === writableName;
  },
  bindHost(connection) {
    host = connection;
  },
  readOnly(value) {
    readOnly = value;
    project?.accessChanged();
  },
  async ready(page, { preview }) {
    if (preview) {
      previews.add(page);
      return;
    }
    const workspace = window.workSystemCraft;
    const output = workspace && outputQueue(page, workspace);
    if (workspace?.preferences) await trackSettings(page, workspace);
    const release = () => interacting.delete(page);
    for (const type of ["pointerdown", "compositionstart"])
      window.addEventListener(type, () => interacting.add(page), true);
    for (const type of ["pointerup", "pointercancel", "compositionend", "blur"])
      window.addEventListener(type, release, true);
    // All browser downloads (including exports) carry saveAs:false. Only a
    // response to a guarded capture may reach Work System's pending write.
    document.addEventListener(
      "vectorcraft:save",
      (e) => {
        if (approved.has(e)) return;
        e.stopImmediatePropagation();
        const current = sessions.get(page);
        if (current?.dirty) current.exportPending = true;
        if (
          !current ||
          !(e instanceof CustomEvent) ||
          !output ||
          !workspace ||
          e.target !== document.getElementById("vectorcraft_canvas")
        )
          return;
        const uri = workspace.resourceUri;
        void output(
          current.name,
          e.detail,
          () => sessions.get(page) === current && workspace.resourceUri === uri,
        );
      },
      true,
    );
    document.addEventListener(
      "vectorcraft:dirty",
      (e) => {
        const current = sessions.get(page);
        if (
          !current ||
          !(e instanceof CustomEvent) ||
          typeof e.detail?.dirty !== "boolean"
        )
          return;
        // Save As can clear the engine's unsaved flag before the linked source
        // has been captured. Keep the pending host edit until our own save.
        if (
          !approved.has(e) &&
          (settling.has(page) || (current.exportPending && !e.detail.dirty))
        ) {
          e.stopImmediatePropagation();
          return;
        }
        current.dirty = e.detail.dirty;
        if (!current.dirty) current.exportPending = false;
      },
      true,
    );
  },
  async theme(page, theme) {
    await page.execute("window.brightness", { brightness: theme });
  },
  async open(page, name, base64) {
    if (!previews.has(page)) {
      project?.dispose();
      project = undefined;
      writableName = undefined;
    }
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    if (!Object.hasOwn(formats, ext)) throw Error("Unsupported drawing type.");
    const before = await screen(page);
    const previous = sessions.get(page);
    if (
      before.documents.length &&
      (before.documents.length !== 1 ||
        !previous ||
        (await state(page)).uid !== previous.uid)
    )
      throw Error("Close any additional drawings before reopening.");
    const file = opened.parse(
      await page.execute("document.open", { name, dataBase64: base64 }),
    );
    if (file.index !== before.documents.length)
      throw Error("Unexpected document index.");
    const doc = await state(page);
    if (before.documents.length) {
      // A host reload explicitly supersedes this drawing, even on conflict.
      await page.execute("document.setSaved", { index: 0, saved: true });
      await page.execute("file.close", { index: 0 });
    }
    const check = await screen(page);
    if (
      check.documents.length !== 1 ||
      check.activeDocument !== 0 ||
      (await state(page)).uid !== doc.uid
    )
      throw Error("Couldn't isolate the drawing.");
    // Legacy containers restore an embedded drawing. For Illustrator
    // originals, retain both native programs against this exact revision.
    const native = file.format === "vectorcraft";
    let artwork: (() => Promise<string>) | undefined;
    let editable =
      writers.get(ext) === file.format &&
      (file.format !== "ai" || base64.startsWith("JVBERi")) &&
      !file.missingLinks.length &&
      !file.modifiedLinks.length &&
      !file.updatedLinks?.length &&
      !doc.dirty &&
      (native || file.restored
        ? !file.warnings.length
        : harmless(file.warnings));
    if (editable && !native && !previews.has(page)) {
      try {
        if (file.restored) await encoded(page, file.format, false);
        else
          artwork = await openArtwork(
            page,
            file.format,
            base64,
            file.warnings,
            file.illustratorLayers,
          );
      } catch {
        editable = false;
      }
    }
    sessions.set(page, {
      artwork,
      format: file.format,
      uid: doc.uid,
      name,
      compress: base64.startsWith("H4sI"),
      dirty: false,
      exportPending: false,
      importWarning: file.warnings[0],
      editable,
    });
    if (previews.has(page)) return;
    // The web shell leaves file chrome to the host in every screen mode.
    const narrow =
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 600px)").matches;
    await page.execute(
      narrow && doc.artboards.length > 1 ? "view.fitArtboard" : "view.fitAll",
      {},
    );
    if (editable) writableName = name;
    const warning = displayDiagnostic(file.warnings[0] ?? "");
    if (warning)
      await page.request("ui.set", { status: warning }).catch(() => {});
    if (!host) return;
    const workspace = window.workSystemCraft;
    const uri = workspace?.resourceUri;
    if (!uri?.startsWith("ws-file://") || new URL(uri).searchParams.has("ref"))
      return;
    const current = sessions.get(page);
    const readable = () =>
      current === sessions.get(page) && workspace.resourceUri === uri;
    const enabled = () => readable() && !readOnly && writableName === name;
    const images = new ProjectImages(page, host, workspace, doc.uid, enabled);
    // Clear a previous file's import notice when switching resources.
    if (warning || previous?.importWarning) workspace.notice(warning);
    async function exportArt(extension: string) {
      // Both native suffixes use the same lossless VectorCraft encoder.
      const format = extension === "drawcraft" ? "vectorcraft" : extension;
      const { doc } = await active(page);
      if (!readable() || (await vectorcraft.inspect(page)).busy)
        throw Error("Finish the active drawing operation first.");
      const resultBytes = result.parse(
        await page.execute("document.export", {
          format,
          ...(format === "pdf"
            ? { useArtboards: true, preserveEditing: false }
            : {}),
          ...(format === "eps"
            ? {
                useArtboards: false,
                editableEps: doc.artboards.length === 1,
                thumbnails: false,
              }
            : {}),
          ...(format === "ai"
            ? {
                aiVersion: "pdf",
                pdfCompatible: true,
                editingData: true,
                useArtboards: true,
              }
            : {}),
          ...(["png", "jpg", "webp"].includes(format)
            ? { useArtboards: false }
            : {}),
        }),
      );
      if (
        resultBytes.format !== format ||
        resultBytes.files?.length ||
        resultBytes.linked?.length
      )
        throw Error(
          "This export needs separate files. Choose Export options instead.",
        );
      const bytes = decoded(resultBytes);
      const after = await active(page);
      if (!readable() || after.doc.revision !== doc.revision)
        throw Error("The drawing changed during export.");
      if (resultBytes.warnings.length)
        workspace.notice(
          "Vector reported conversion warnings. Check the exported artwork.",
        );
      const leaf = outputName(
        `${name.replace(/\.[^.]+$/, "")}.${extension}`,
        name,
      );
      const output = format === "ai" ? await exportedArtwork(bytes) : bytes;
      if (!readable()) throw Error("The source file changed during export.");
      await workspace.exportFile(leaf, output);
    }
    project = projectTools(
      page,
      host,
      workspace,
      images,
      doc.uid,
      {
        current: check.view?.artboard ?? 0,
        names: doc.artboards.map((board) => board.name),
      },
      readable,
      enabled,
      () => interacting.has(page),
      exportArt,
    );
  },
  preview: vectorPreview(),
  async print(page, name) {
    return (await renderArtboards(page, name)).pdf;
  },
  async save(page) {
    const start = active(page);
    const { current, bytes, snapshot } = await checkedOverwrite(() =>
      serialize(page, start),
    ).catch(async (error: unknown) => {
      // Older kits call Undo without passing the refusal token. Retain the
      // exact step serialized here, never a new inspection after the error.
      if (error instanceof Error && error.name === "UnsafeOverwriteError") {
        const { current, doc } = await start;
        current.refusedEdit = doc.editToken;
      }
      throw error;
    });
    current.refusedEdit = undefined;
    // With no path, document.save returns bytes and deliberately leaves dirty
    // set. Mark this snapshot saved without reopening or clearing undo history.
    settling.add(page);
    try {
      await page.execute("document.setSaved", { saved: true });
      const { doc } = await active(page);
      if (
        doc.dirty ||
        doc.revision !== snapshot.revision ||
        doc.editToken !== snapshot.editToken
      ) {
        if (!doc.dirty)
          await page.execute("document.setSaved", { saved: false });
        throw Error("Drawing changed while saving.");
      }
      publish("save", { name: current.name, bytes: bytes.buffer });
      publish("dirty", { dirty: false });
    } finally {
      settling.delete(page);
    }
  },
  async encode(page, format) {
    if (format !== sessions.get(page)?.format)
      throw Error("Unsupported drawing conversion.");
    return (await serialize(page)).output.dataBase64;
  },
  async inspect(page) {
    const [doc, view] = await Promise.all([state(page), screen(page)]);
    if (!previews.has(page) && doc.uid === sessions.get(page)?.uid)
      project?.syncBoards({
        current: view.view?.artboard ?? 0,
        names: doc.artboards.map((board) => board.name),
      });
    return {
      token: doc.editToken,
      undo: doc.history.length,
      busy:
        interacting.has(page) ||
        (!previews.has(page) && !!project?.busy()) ||
        view.dialogs.length > 0 ||
        view.fileDialog != null ||
        view.opening.length > 0 ||
        view.placing.length > 0 ||
        view.documents.length !== 1 ||
        doc.uid !== sessions.get(page)?.uid,
    };
  },
  async holdsSave() {
    return false;
  },
  async undo(page, expected?: string) {
    const { doc, current } = await active(page);
    if (!readOnly) expected ??= current.refusedEdit;
    if (expected !== undefined) {
      if (expected !== doc.editToken || !doc.history.length)
        throw Error("The drawing changed before Undo.");
      // Check again in the engine, in the same dispatch as the history change.
      await page.request("ui.workSystem.undo", { token: expected });
      if (current.refusedEdit === expected) current.refusedEdit = undefined;
      return;
    }
    await page.execute("edit.undo", {});
  },
  async redo(page) {
    await active(page);
    await page.execute("edit.redo", {});
  },
  async fileShortcuts(page) {
    const commands = z
      .array(z.object({ id: z.string(), shortcut: z.string().nullish() }))
      .parse(await page.commands());
    return [
      ...new Set(
        commands.flatMap((c) =>
          c.shortcut &&
          /^file\.(?:new|close|open|save$|revert|print)/.test(c.id)
            ? [c.shortcut]
            : [],
        ),
      ),
    ];
  },
  editsOnKey(e) {
    if (e.isComposing) return true;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s")
      return false;
    if (e.ctrlKey || e.metaKey)
      return !["c", "a", "0", "-", "=", "+"].includes(e.key.toLowerCase());
    return ![
      "Escape",
      "Tab",
      "Shift",
      "Alt",
      "Control",
      "Meta",
      " ",
      "v",
      "a",
      "z",
      "h",
    ].includes(e.key);
  },
  async selection(page) {
    const { doc } = await active(page);
    const ids = doc.selection.slice(0, 128);
    if (!ids.length) return null;
    const first = (await nodes(page, ids.slice(0, 1)))[0];
    if (!first) return null;
    const label =
      (first.name || first.kind).slice(0, 140) +
      " #" +
      first.id +
      (ids.length > 1 ? ` +${ids.length - 1}` : "");
    return { data: { ids }, label };
  },
  async reveal(page, data) {
    const target = place.safeParse(data);
    if (!target.success) return;
    await active(page);
    const previous = (await screen(page)).ui?.status ?? "";
    try {
      await page.execute("select.set", target.data);
    } catch (error) {
      return staleAnchor(page, error, previous);
    }
    const { doc } = await active(page);
    const box = doc.selectionBounds;
    if (box)
      await page.execute("view.setZoom", {
        zoom: 100,
        center: [box.x + box.width / 2, box.y + box.height / 2],
      });
  },
  async missing(page, places) {
    await active(page);
    const previous = (await screen(page)).ui?.status ?? "";
    const missing = [];
    for (const data of places) {
      const target = place.safeParse(data);
      if (!target.success) {
        missing.push(true);
        continue;
      }
      try {
        missing.push(
          (await nodes(page, target.data.ids)).length !==
            target.data.ids.length,
        );
      } catch (error) {
        await staleAnchor(page, error, previous);
        missing.push(true);
      }
    }
    return missing;
  },
  async context(page, name) {
    const [{ doc }, view] = await Promise.all([active(page), screen(page)]);
    if (!previews.has(page))
      project?.syncBoards({
        current: view.view?.artboard ?? 0,
        names: doc.artboards.map((board) => board.name),
      });
    const objects = doc.selection.length
      ? await nodes(page, doc.selection.slice(0, 12))
      : [];
    const selected = objects.map((o) => ({
      id: o.id,
      name: o.name.slice(0, 96),
      kind: o.kind,
      bounds: o.bounds ?? null,
      fill: o.fill?.slice(0, 48) ?? null,
      stroke: o.stroke?.slice(0, 48) ?? null,
    }));
    const structured: Record<string, Json> = {
      file: name,
      tool: doc.tool,
      currentLayer: doc.currentLayer ?? null,
      objectCount: doc.objects,
      colorMode: doc.colorMode,
      units: doc.units,
      artboardIndex: view.view?.artboard ?? null,
      artboardCount: doc.artboards.length,
      artboards: doc.artboards
        .slice(0, 12)
        .map((a) => ({ ...a, name: a.name.slice(0, 96) })),
      selectionCount: doc.selection.length,
      selected,
    };
    return {
      structured,
      text: [
        `${name} in Vector`,
        doc.artboards.length +
          " artboards, " +
          doc.objects +
          " objects, " +
          doc.colorMode +
          ". Selected: " +
          doc.selection.length +
          ".",
        ...selected.map((o) => `#${o.id} ${o.kind} ${o.name}`),
      ].join("\n"),
    };
  },
};
