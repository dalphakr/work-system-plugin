import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { designArchive } from "./archive.ts";
import { ext, fonts, type Host, ProjectAssets, specimen } from "./assets.ts";
import { attachTools } from "./controls.ts";
import { decode, handoffOutput, printDesign } from "./output.ts";
import { preferences } from "./preferences.ts";
import { previewDesign } from "./preview.ts";
import { restCopy } from "./rest.ts";
import { thumbnail } from "./thumbnail.ts";

// The web loader in cmd/file/load.rs reads these formats. Foreign formats and
// JSON (also used for REST imports) are not lossless document save targets.
export const formats: Record<string, CraftFormat> = {
  figcraft: { save: "app", folderMember: "document.figcraft" },
  fig: {},
  jam: {},
  xd: {},
  json: {},
  svg: {},
  png: {},
  jpg: {},
  jpeg: {},
  gif: {},
  webp: {},
  bmp: {},
  ttf: {},
  otf: {},
  ttc: {},
  otc: {},
};

const id = z.number().int().nonnegative();
const tabs = z.array(z.object({ id, index: id, active: z.boolean() }));
const branches = z.array(z.object({ index: id.nullish() }));
const state = z.object({
  pendingOpens: id,
  status: z.object({ undo: id.optional(), tool: z.string().optional() }),
  workspaceShortcuts: z.record(z.string(), z.string()).optional(),
  lastError: z.string().nullish(),
  tool: z.object({ busy: z.boolean() }),
  comments: z.object({ draft: z.unknown(), editing: z.unknown() }),
});
const design = z.object({
  id,
  dirty: z.boolean(),
  kind: z.string(),
  name: z.string(),
  currentPage: id,
  pages: z.array(z.object({ id, name: z.string(), childCount: id.optional() })),
  selection: z.array(id),
  history: z.object({ undo: z.array(z.string()), redo: id }),
  textEdit: z.unknown(),
  images: id,
  variables: id,
});
const layer = z.object({
  id,
  name: z.string(),
  type: z.string(),
  guid: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  characters: z.string().optional(),
  visible: z.boolean().optional(),
});
const pageOutline = z.object({ children: z.array(layer).optional() });
const target = z.object({
  page: id,
  layers: z
    .array(z.object({ id, guid: z.string().max(64).optional() }))
    .min(1)
    .max(32),
});
const shortcuts = z.array(
  z.object({ id: z.string(), shortcut: z.string().nullish() }),
);
const opened = z.object({
  index: id,
  repairs: z.array(z.string()).optional(),
  warnings: z.array(z.string()).optional(),
});
const ticket = z.object({
  name: z.string(),
  pending: z.literal(true),
  bytes: id.positive(),
});
const managed = z.object({
  id: z.string().regex(/^save-\d+$/),
  name: z.string(),
  saveAs: z.literal(false),
  export: z.literal(false).optional(),
  bytes: z.instanceof(ArrayBuffer),
});

type Session = {
  preview: boolean;
  source?: { id: number; name: string; original?: string };
  preserve?: Awaited<ReturnType<typeof designArchive>>;
  saving?: number;
  assets?: ProjectAssets;
  tools?: ReturnType<typeof attachTools>;
  epoch: number;
};
const sessions = new WeakMap<CraftPage, Session>();
// Each screen runs in its own document. The kit updates this flag when
// permissions change, including after the linked file has already opened.
let readOnly = false;
let host: Host | undefined;
let running: Session | undefined;
let editableName: string | undefined;
function session(page: CraftPage) {
  const current = sessions.get(page);
  if (!current) throw new Error("Design is not ready.");
  return current;
}
function canvas() {
  const element = document.getElementById("figcraft_canvas");
  if (!element) throw new Error("The Design canvas is missing.");
  return element;
}
async function documents(page: CraftPage) {
  return tabs.parse(await page.execute("doc.list", {}));
}
// A branch is a tab backed by the same native archive. Query the bound
// document explicitly so a different file's branches cannot pass this check.
async function ownsTabs(page: CraftPage, source: number) {
  const list = await documents(page);
  if (!list.some((tab) => tab.id === source) || !list.some((tab) => tab.active))
    return false;
  if (list.length === 1) return true;
  const branchTabs = branches.parse(
    await page.request("engine.execute", {
      command: "branch.list",
      params: {},
      document: source,
    }),
  );
  const indices = new Set(branchTabs.map((b) => b.index));
  return list.every((tab) => tab.id === source || indices.has(tab.index));
}
async function inspect(page: CraftPage) {
  return design.parse(await page.docInspect({ depth: 0, outline: true }));
}
async function node(
  page: CraftPage,
  key: number,
  document: number,
  text = false,
) {
  const fields = ["id", "guid", "name", "type", "width", "height", "visible"];
  if (text) fields.push("characters");
  return layer
    .nullable()
    .parse(
      await page.request("node.get", { id: key, document, depth: 0, fields }),
    );
}

function archive(bytes: Uint8Array) {
  return bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4;
}

// Only file.open reports dropped images and other repairs. Check the native
// input with the engine, then close just this temporary, unattached tab.
async function preflight(
  page: CraftPage,
  name: string,
  data: string,
  restore: () => Promise<void>,
) {
  const result = opened.parse(await page.execute("file.open", { name, data }));
  try {
    if (result.repairs?.length === 0 && !result.warnings) await restore();
  } finally {
    await page.execute("file.close", { index: result.index, force: true });
  }
  if (!result.repairs || result.warnings)
    throw new Error(
      "This archive is an import. Open it under its original extension.",
    );
  // A repaired file can still be inspected. Never save the repaired copy
  // over the original, even when the host grants write access.
  return result.repairs.length === 0;
}

export function isSourceSave(message: unknown, source: string) {
  const parsed = managed.safeParse(message);
  return (
    parsed.success &&
    parsed.data.name === source &&
    source.toLowerCase().endsWith(".figcraft") &&
    archive(new Uint8Array(parsed.data.bytes))
  );
}

async function open(page: CraftPage, name: string, data: string) {
  const current = session(page);
  current.tools?.dispose();
  current.tools = undefined;
  current.assets = undefined;
  current.preserve = undefined;
  current.source = undefined;
  if (!current.preview) editableName = undefined;
  const epoch = ++current.epoch;
  const io =
    !current.preview && typeof window !== "undefined"
      ? window.workSystemCraft
      : undefined;
  const uri = io?.resourceUri;
  const live = () => current.epoch === epoch && io?.resourceUri === uri;
  const project =
    io &&
    !current.preview &&
    uri?.startsWith("ws-file://") &&
    !new URL(uri).searchParams.has("ref")
      ? io
      : undefined;
  let intact = false;
  let preserve: Session["preserve"];
  if (name.toLowerCase().endsWith(".figcraft")) {
    if (!archive(decode(data.slice(0, 8))))
      throw new Error("Expected a native Design archive.");
    intact = await preflight(page, name, data, async () => {
      if (current.preview) return;
      try {
        preserve = await designArchive(decode(data));
      } catch {
        if (live())
          project?.notice(
            "Design opened this archive read-only because it could not verify all of its contents.",
          );
        return;
      }
      if (!live() || !project || !host) return;
      const assets = new ProjectAssets(page, project, live);
      try {
        await assets.restore();
        if (live()) current.assets = assets;
      } catch {
        project.notice(
          "Couldn't restore project links. The embedded design is still available.",
        );
      }
    });
  } else if (ext(name) === "json" && project && host) {
    try {
      data = await restCopy(page, host, project, name, data, live);
    } catch {
      project.notice(
        "Couldn’t load project sidecars. Opening the JSON file on its own.",
      );
    }
  } else if (fonts.includes(ext(name))) {
    data = await specimen(page, name, data);
  }
  if (!live()) throw new Error("The linked file changed.");
  await bind(page, name, data, decode(data));
  if (intact && preserve && live()) {
    current.preserve = preserve;
    editableName = name;
  }
}
async function bind(
  page: CraftPage,
  name: string,
  data: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const current = session(page);
  const previous = await documents(page);
  // Unlike file.open, the page transport binds Save to this document UID.
  canvas().dispatchEvent(
    new CustomEvent("figcraft:open", { detail: { name, bytes: bytes.buffer } }),
  );
  const until = Date.now() + 30000;
  for (;;) {
    const ui = state.parse(await page.uiInspect({}));
    if (ui.pendingOpens === 0) {
      const list = await documents(page);
      const tab = list.find(
        (t) => t.active && !previous.some((p) => p.id === t.id),
      );
      if (!tab)
        throw new Error(ui.lastError || "Design could not open this file.");
      for (const old of list.reverse()) {
        if (old.id !== tab.id)
          await page.execute("file.close", { index: old.index, force: true });
      }
      const remaining = await documents(page);
      if (
        remaining.length !== 1 ||
        remaining[0]?.id !== tab.id ||
        !remaining[0].active
      )
        throw new Error("Could not isolate the linked design.");
      current.source = { id: tab.id, name, original: data };
      current.tools?.dispose();
      const io =
        typeof window !== "undefined" ? window.workSystemCraft : undefined;
      const uri = io?.resourceUri;
      const source = current.source;
      if (
        io &&
        !current.preview &&
        uri?.startsWith("ws-file://") &&
        !new URL(uri).searchParams.has("ref")
      ) {
        current.tools = attachTools(
          page,
          io,
          host,
          source,
          current.assets,
          () => current.source === source && io.resourceUri === uri,
        );
      }
      // A preview renderer has no controls or project access. Normal panels
      // respond to the viewport in egui and never rename the linked file.
      if (current.preview) {
        await page.execute("view.toggleUi", { on: true });
      } else {
        await page.execute("view.minimize", { on: false });
      }
      await page.execute("view.zoomFit", {});
      return;
    }
    if (Date.now() > until)
      throw new Error("Design is still opening the design.");
  }
}
function short(str: string, limit = 120) {
  if (str.length <= limit) return str;
  // Keep labels inside the host's UTF-16 limit without splitting a pair.
  const last = str.charCodeAt(limit - 1);
  return str.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}
type Place = z.output<typeof target>;
async function resolve(page: CraftPage, place: Place, document: number) {
  const rows = await Promise.all(
    place.layers.map(({ id }) => node(page, id, document)),
  );
  return rows.every(
    (row, i) =>
      row != null &&
      row.id === place.layers[i]?.id &&
      (!place.layers[i]?.guid || row.guid === place.layers[i]?.guid),
  );
}

async function renderPage(page: CraftPage, name: string) {
  const current = session(page);
  const source = current.source;
  const doc = await inspect(page);
  if (!source || source.name !== name || doc.id !== source.id)
    throw new Error("Return to the linked design before printing.");
  // A selection is an editing detail. Render the whole active page
  // without clearing the selection or changing the active tab.
  const outline = pageOutline.parse(
    await page.request("node.get", {
      document: doc.id,
      id: doc.currentPage,
      depth: 1,
      fields: ["id", "name", "type", "visible"],
    }),
  );
  const ids = outline.children
    ?.filter((n) => n.visible !== false)
    .map((n) => n.id);
  if (!ids?.length) throw new Error("This page has no visible layers.");
  const bytes = await printDesign(page, doc.id, ids);
  const after = await inspect(page);
  if (
    source !== current.source ||
    doc.id !== after.id ||
    doc.currentPage !== after.currentPage
  )
    throw new Error("The design changed while rendering.");
  return bytes;
}

export const figcraft: CraftAdapter = {
  id: "figcraft",
  title: "Design",
  emptyTitle: "No designs yet",
  formats,
  query({ author }) {
    const params = new URLSearchParams({ control: "1", save: "managed" });
    if (author) params.set("author", author);
    return `?${params.toString()}`;
  },
  canSaveOpened(name) {
    return name === editableName;
  },
  bindHost(connection) {
    host = connection;
  },
  readOnly(active) {
    readOnly = active;
    running?.tools?.protect(active);
  },
  async ready(page, { preview }) {
    const current: Session = { preview, epoch: 0 };
    sessions.set(page, current);
    if (preview) {
      await page.execute("pref.language", { language: "en" });
      return;
    }
    running = current;
    // Exports also say saveAs:false. Only a managed, same-name document
    // save is eligible for the kit's acknowledgement and guarded write.
    canvas().addEventListener(
      "figcraft:save",
      (event) => {
        if (
          event instanceof CustomEvent &&
          current.source &&
          typeof window !== "undefined" &&
          window.workSystemCraft
        ) {
          // Explicit Save As and export messages belong to the shared kit.
          if (event.detail?.saveAs === true || event.detail?.export === true)
            return;
          // Rendered images, ZIPs and other copies have no id in FigCraft.
          if (
            handoffOutput(
              window.workSystemCraft,
              event.detail,
              current.source.name,
            )
          ) {
            event.stopImmediatePropagation();
            return;
          }
        }
        if (
          !(event instanceof CustomEvent) ||
          !current.source ||
          current.source.name !== editableName ||
          readOnly ||
          !isSourceSave(event.detail, current.source.name)
        ) {
          event.stopImmediatePropagation();
          return;
        }
        if (current.saving !== undefined)
          current.saving = event.detail.bytes.byteLength;
      },
      true,
    );
    await page.execute("pref.language", { language: "en" });
    if (typeof window !== "undefined" && window.workSystemCraft?.preferences)
      await preferences(page, window.workSystemCraft.preferences).catch(() =>
        window.workSystemCraft.notice("Couldn't restore Design preferences."),
      );
  },
  async theme(page, theme) {
    await page.request("ui.set", { theme });
  },
  open,
  async preview({ name, bytes, signal, engine }) {
    signal.throwIfAborted();

    if (
      (/\.png$/i.test(name) &&
        bytes.length >= 8 &&
        [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) ||
      (/\.jpe?g$/i.test(name) &&
        bytes[0] === 255 &&
        bytes[1] === 216 &&
        bytes[2] === 255)
    )
      return bytes;
    const page = await engine();
    signal.throwIfAborted();
    const current = session(page);
    const source = current.source;
    if (!current.preview || !source || name !== source.name)
      throw new Error("Preview unavailable for this file.");
    const doc = await inspect(page);
    if (doc.id !== source.id) throw Error("The design changed.");
    const outline = pageOutline.parse(
      await page.request("node.get", {
        document: doc.id,
        id: doc.currentPage,
        depth: 1,
        fields: ["id", "name", "type", "visible", "width", "height"],
      }),
    );
    signal.throwIfAborted();
    const rows = outline.children ?? [];
    const title = doc.pages.find((p) => p.id === doc.currentPage)?.name ?? name;
    try {
      const result = await previewDesign(
        page,
        doc.id,
        title,
        rows,
        doc.kind === "board",
        signal,
      );
      signal.throwIfAborted();
      if (current.source !== source) throw Error("The design changed.");
      return result;
    } catch (error) {
      signal.throwIfAborted();
      // Large canvases can exceed the engine's PNG limits. Use the archive's
      // own validated cover only while still bound to this exact document.
      const cover =
        current.source === source &&
        /\.figcraft$/i.test(name) &&
        thumbnail(bytes);
      if (cover) return cover;
      throw error;
    }
  },
  print: renderPage,
  // This editor has no independently editable document. Explicit Save and
  // automatic flush share the same version-conditional native archive path.
  async save(page) {
    const current = session(page);
    const source = current.source;
    if (!source || current.preview || readOnly || source.name !== editableName)
      throw new Error("This design is read-only.");
    if (
      !(await ownsTabs(page, source.id)) ||
      current.source !== source ||
      readOnly
    )
      throw new Error(
        "Return to the linked design and close other Design tabs before saving.",
      );
    current.saving = 0;
    try {
      const result = ticket.parse(await page.execute("file.save", {}));
      if (
        current.source !== source ||
        readOnly ||
        result.name !== source.name ||
        result.bytes !== current.saving
      )
        throw new Error("The save did not match the linked design.");
      source.original = undefined;
    } finally {
      current.saving = undefined;
    }
  },
  async transformSave(page, name, encoded) {
    const current = session(page);
    const { source, preserve } = current;
    const live = () =>
      !current.preview &&
      !readOnly &&
      name === editableName &&
      current.source === source &&
      current.preserve === preserve;
    if (!source || source.name !== name || !preserve || !live())
      throw new Error("The linked design changed or is read-only.");
    const result = await preserve(encoded);
    if (!live()) throw new Error("The linked design changed while saving.");
    return result;
  },
  async encode() {
    throw new Error("Design only writes native archives.");
  },
  async holdsSave() {
    return false;
  },
  async inspect(page) {
    const [doc, ui] = await Promise.all([
      inspect(page),
      page.uiInspect({}).then((data) => state.parse(data)),
    ]);
    // document.inspect only reports the last 20 undo labels. ui.inspect
    // has the complete depth, including repeated actions with the same label.
    const current = session(page);
    if (current.source?.id === doc.id)
      current.tools?.updateTool(ui.status.tool, ui.workspaceShortcuts);
    const undo = ui.status.undo ?? doc.history.undo.length;
    return {
      token: JSON.stringify([doc.id, undo, doc.history]),
      undo,
      busy:
        doc.textEdit != null ||
        ui.tool.busy ||
        ui.pendingOpens > 0 ||
        ui.comments.draft != null ||
        ui.comments.editing != null,
    };
  },
  async undo(page) {
    // Only the read-only guard calls this hook. Even at zero undo depth,
    // an undo can leave a dirty document and a redo containing the rejected
    // edit. Rebind the original bytes in that case, never mark an edit saved.
    const current = session(page);
    const source = current.source;
    await page.execute("edit.undo", { scope: "file" });
    const doc = await inspect(page);
    if (
      (readOnly || current.preview) &&
      source?.original &&
      source === current.source &&
      doc.id === source.id &&
      doc.dirty &&
      !doc.history.undo.length
    )
      await bind(page, source.name, source.original, decode(source.original));
  },
  async redo(page) {
    await page.execute("edit.redo", { scope: "file" });
  },
  async fileShortcuts(page) {
    return shortcuts
      .parse(await page.commands())
      .flatMap((c) =>
        c.shortcut &&
        /^(file\.(new|open|close|save|saveAs|reopenClosed)|doc\.(nextTab|previousTab))$/.test(
          c.id,
        )
          ? [c.shortcut]
          : [],
      );
  },
  editsOnKey(e) {
    if (e.isComposing) return true;
    if (["Meta", "Control", "Alt", "Shift", "Escape", " "].includes(e.key))
      return false;
    if (e.metaKey || e.ctrlKey)
      return (
        e.altKey ||
        e.shiftKey ||
        !["c", "a", "f", "+", "-", "="].includes(e.key.toLowerCase())
      );
    if (e.shiftKey && ["0", "1", "2", "!", ")", "@"].includes(e.key))
      return false;
    return !["Tab", "v", "h", "z", "+", "-", "="].includes(e.key);
  },
  async selection(page) {
    const doc = await inspect(page);
    if (!doc.selection.length || doc.id !== session(page).source?.id)
      return null;
    const rows = await Promise.all(
      doc.selection.slice(0, 32).map((key) => node(page, key, doc.id)),
    );
    const first = rows[0];
    if (!first || rows.some((row) => !row)) return null;
    // Imported nodes may receive a fresh generation token on every open.
    const native = session(page)
      .source?.name.toLowerCase()
      .endsWith(".figcraft");
    const layers = rows.flatMap((row) =>
      row
        ? [{ id: row.id, ...(native && row.guid ? { guid: row.guid } : {}) }]
        : [],
    );
    const label =
      short(
        doc.pages.find((p) => p.id === doc.currentPage)?.name ?? "Page",
        60,
      ) +
      " / " +
      short(first.name, 95) +
      (rows.length > 1 ? ` +${rows.length - 1}` : "");
    return { data: { page: doc.currentPage, layers }, label };
  },
  async reveal(page, data) {
    const place = target.safeParse(data);
    if (!place.success) return;
    const doc = await inspect(page);
    if (
      doc.id !== session(page).source?.id ||
      !doc.pages.some((p) => p.id === place.data.page) ||
      !(await resolve(page, place.data, doc.id))
    )
      return;
    if (doc.currentPage !== place.data.page)
      await page.execute("page.select", { id: place.data.page });
    await page.execute("select.set", {
      ids: place.data.layers.map((l) => l.id),
    });
    await page.execute("view.zoomSelection", {});
  },
  async missing(page, places) {
    const doc = await inspect(page);
    if (doc.id !== session(page).source?.id)
      throw new Error("The linked design is not active.");
    const results: boolean[] = [];
    for (const value of places) {
      const place = target.safeParse(value);
      results.push(
        !place.success ||
          !doc.pages.some((p) => p.id === place.data.page) ||
          !(await resolve(page, place.data, doc.id)),
      );
    }
    return results;
  },
  async context(page, name) {
    const doc = await inspect(page);
    if (doc.id !== session(page).source?.id) return null;
    const active = doc.pages.find((p) => p.id === doc.currentPage);
    if (!active) return null;
    const rows = await Promise.all(
      doc.selection.slice(0, 10).map((key) => node(page, key, doc.id, true)),
    );
    const selection = rows.flatMap((item) =>
      item
        ? [
            {
              id: item.id,
              type: item.type,
              name: short(item.name),
              width: item.width ?? null,
              height: item.height ?? null,
              visible: item.visible ?? true,
              ...(item.characters ? { text: short(item.characters, 240) } : {}),
            },
          ]
        : [],
    );
    const overview: Json[] = [];
    // Skip large trees, and never send a full page of text to the model.
    if (
      !doc.selection.length &&
      active.childCount &&
      active.childCount <= 100
    ) {
      const result = pageOutline.parse(
        await page.request("node.get", {
          document: doc.id,
          id: active.id,
          depth: 1,
          fields: ["id", "name", "type", "visible"],
        }),
      );
      for (const item of result.children?.slice(0, 12) ?? [])
        overview.push({
          id: item.id,
          type: item.type,
          name: short(item.name, 80),
          visible: item.visible ?? true,
        });
    }
    const structured: Record<string, Json> = {
      overview,
      file: short(name, 255),
      kind: doc.kind,
      page: doc.currentPage,
      pageName: short(active.name),
      pageCount: doc.pages.length,
      pages: doc.pages
        .slice(0, 20)
        .map((p) => ({ id: p.id, name: short(p.name, 80) })),
      topLevelLayers: active.childCount ?? null,
      images: doc.images,
      variables: doc.variables,
      selectedCount: doc.selection.length,
      selection,
    };
    const text = [
      `${structured.file} in Design, ${structured.pageName} (${doc.kind}). ${doc.selection.length} selected.`,
      ...selection.map((row) => `#${row.id} ${row.type} ${row.name}`),
    ].join("\n");
    return { text, structured };
  },
};
