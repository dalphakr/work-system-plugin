import type {
  CraftAdapter,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { installActions } from "./actions.ts";
import { bindAfterEffects } from "./aep.ts";
import { showComments, type WatchTimeline } from "./comments.ts";
import { importCommand, importDocument } from "./formats.ts";
import { connectMedia, type ProjectMedia } from "./media.ts";
import { verifyRoundTrip } from "./preserve.ts";

const opened = z.object({
  path: z.string(),
  repaired: z.array(z.string()),
  savedBy: z.string().nullable(),
});
const saved = z.object({
  path: z.string(),
  bytes: z.number().int().positive(),
});
const status = z.object({
  path: z.string().nullable(),
  dirty: z.boolean(),
  activeComp: z.number().nullable().optional(),
  selectedLayers: z.array(z.number()).optional(),
  items: z.array(z.object({ type: z.string() })).optional(),
  undo: z.array(z.string()),
});
const history = z.object({
  states: z.array(z.object({ id: z.string(), current: z.boolean() })),
});

type Files = {
  watchTimeline?: WatchTimeline;
  workerFile(path: string, data: Uint8Array): void;
  readFile(path: string): Uint8Array | undefined;
  removeStored(path: string): boolean;
  saveToBrowser(path?: string): Promise<unknown>;
};
type NativeProject = {
  patch: ReturnType<typeof bindAfterEffects>;
  report: string;
};
type Link = {
  name: string;
  native?: NativeProject;
  failedToken?: string;
  page: CraftPage;
  media?: ProjectMedia;
  uri?: string;
  imported: boolean;
  reason?: string;
  path: string;
  token: string;
  dirty: boolean;
  saving: boolean;
};
let files: Files;
let canvas: HTMLCanvasElement;
let link: Link | undefined;
let protectedView = false;
let host: Parameters<NonNullable<CraftAdapter["bindHost"]>>[0] | undefined;
let actions: ReturnType<typeof installActions> | undefined;
let preview = false;
let unsubscribe: (() => void) | undefined;

function clearComments() {
  const clear = unsubscribe;
  unsubscribe = undefined;
  clear?.();
}

export const updateComments: NonNullable<CraftAdapter["comments"]> = (
  page,
  places,
  open,
) => {
  const source = link;
  if (!source || source.page !== page) return;
  clearComments();
  if (
    !places.length ||
    !source.uri?.startsWith("ws-file://") ||
    !files.watchTimeline
  )
    return;
  const current = () =>
    !preview &&
    link === source &&
    window.workSystemCraft?.resourceUri === source.uri;
  if (!current()) return;
  unsubscribe = showComments(
    canvas,
    files.watchTimeline,
    source.imported ? undefined : source.path,
    places,
    open,
    current,
  );
};

export function bindHost(connection: NonNullable<typeof host>) {
  host = connection;
}
export function readyActions(page: CraftPage, inline: boolean) {
  clearComments();
  preview = inline;
  if (inline) return;
  if (host && window.workSystemCraft) {
    actions = installActions(page, window.workSystemCraft, {
      source: () => link,
      editable: () =>
        !!link &&
        !protectedView &&
        !link.imported &&
        !link.reason &&
        !link.saving,
      host,
    });
  }
}

// Called before the engine clicks a temporary anchor. A consumed download
// never reaches the kit's general download handler. Private saveCopy checks
// happen before link is assigned and must never become user-facing exports.
export function nativeOutput(name: string, body: Blob | undefined) {
  const source = link;
  if (!source || preview) return true;
  if (
    source.path.split("/").at(-1) === name &&
    !source.imported &&
    /\.(?:ecprojx?|motion)$/i.test(name)
  ) {
    if (!source.saving && !protectedView && !source.reason) {
      source.dirty = true;
      emit("dirty", { dirty: true });
    }
    return true;
  }
  if (!actions || !body) return false;
  const outputs = actions.outputs;
  if (source.media && /\.ecprojx?$/i.test(name)) {
    const media = source.media;
    void body
      .arrayBuffer()
      .then((bytes) => {
        return outputs.send(
          name,
          media.originalPaths(new Uint8Array(bytes)),
          source.uri,
        );
      })
      .catch(() =>
        window.workSystemCraft.notice(
          "The project copy could not be prepared.",
        ),
      );
  } else void outputs.send(name, body, source.uri);
  return true;
}
export function canSaveOpened(name: string) {
  return !!link && link.name === name && !link.imported && !link.reason;
}

export function matchesLinkedFile(name: string, path: string | null) {
  return (
    !!link && link.name === name && (link.imported ? null : link.path) === path
  );
}

export function protectionReason() {
  return link?.reason;
}

export function setReadOnly(active: boolean) {
  protectedView = active;
  actions?.refresh();
}

let pointerDown = false;
let polling = false;

// Keep selection, Agent context and comments bound to the linked project
// even if a menu command has opened a new, untitled project in the engine.
export function assertLinkedPath(path: string | null) {
  if (link && path !== (link.imported ? null : link.path))
    throw Error("The linked project is no longer active.");
}

function emit(kind: string, detail: object) {
  canvas.dispatchEvent(new CustomEvent(`effectcraft:${kind}`, { detail }));
}

export function bindFiles(table: Files, element: HTMLCanvasElement) {
  files = table;
  canvas = element;
  window.addEventListener(
    "pointerdown",
    () => {
      pointerDown = true;
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(
      type,
      () => {
        pointerDown = false;
      },
      true,
    );
  window.addEventListener(
    "drop",
    (event) => {
      if (
        event.dataTransfer &&
        Array.from(event.dataTransfer.files).some((file) =>
          /\.ecprojx?$/i.test(file.name),
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
}

export function checkSource(name: string, bytes: Uint8Array) {
  if (!/^[^/\\\0]+\.(?:ecprojx?|motion)$/i.test(name))
    throw Error("Expected a Motion project file.");
  const xml = name.toLowerCase().endsWith(".ecprojx");
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).trimStart();
  if (
    !(xml
      ? /^(<\?xml\b|<EffectCraftProject\b)/.test(head)
      : head.startsWith("{"))
  )
    throw Error("The project encoding does not match its file extension.");
}

class NeedsCompatibleEditor extends Error {}

export function checkOpen(result: unknown, path: string) {
  const doc = opened.parse(result);
  if (doc.path !== path) throw Error("Motion opened another project.");
  if (doc.repaired.length)
    throw new NeedsCompatibleEditor(
      `This project needs repair. Open a copy in Motion first. ${doc.repaired[0]}`,
    );
  if (doc.savedBy) {
    const [major, minor, patch] =
      doc.savedBy.split(/[-+]/)[0]?.split(".").map(Number) ?? [];
    if (
      !/^\d+\.\d+\.\d+([+-].*)?$/.test(doc.savedBy) ||
      major !== 0 ||
      (minor ?? 0) > 26 ||
      (minor === 26 && (patch ?? 0) > 0)
    )
      throw new NeedsCompatibleEditor(
        `This project was written by EffectCraft ${doc.savedBy}. Use a compatible version to preserve the project.`,
      );
  }
}

async function current(page: CraftPage) {
  const [summary, tree] = await Promise.all([
    page.docInspect(),
    page.execute("edit.history.list"),
  ]);
  const doc = status.parse(summary);
  const token = history.parse(tree).states.find((s) => s.current)?.id;
  if (!token) throw Error("Motion did not report its current edit.");
  actions?.selection(
    doc.activeComp != null,
    !!doc.selectedLayers?.length,
    !!doc.items?.some((i) =>
      ["Image", "Audio", "Video", "3D Model"].includes(i.type),
    ),
  );
  return { path: doc.path, dirty: doc.dirty, token, undo: doc.undo.length };
}

// EffectCraft has no dirty event. Check on input and on the kit's synchronous
// flush path, plus a low-rate check for jobs finishing without another input.
export async function observe(page: CraftPage) {
  const source = link;
  const doc = await current(page);
  if (source && source === link && !source.saving) {
    if (doc.path !== (source.imported ? null : source.path)) {
      clearComments();
      // A menu's New / Close / Demo action is outside the active resource.
      // Keep it visibly detached and never send it to Work System.
      const root = document.getElementById("craft-root");
      if (root && !document.getElementById("effectcraft-detached")) {
        const warning = document.createElement("p");
        warning.id = "effectcraft-detached";
        warning.role = "alert";
        warning.className =
          "border-b bg-muted px-4 py-2 text-sm text-muted-foreground";
        warning.textContent =
          "This project is outside the linked file. Open a project in Work System to save edits.";
        root.prepend(warning);
      }
      return { ...doc, pointerDown };
    }
    document.getElementById?.("effectcraft-detached")?.remove();
    const dirty = (!source.imported && doc.dirty) || doc.token !== source.token;
    if (
      dirty !== source.dirty ||
      (source.native && source.failedToken && source.failedToken !== doc.token)
    ) {
      source.failedToken = undefined;
      source.dirty = dirty;
      emit("dirty", { dirty });
    }
  }
  return { ...doc, pointerDown };
}

export function monitor(page: CraftPage) {
  async function poll() {
    if (polling || !link || link.saving) return;
    polling = true;
    try {
      await observe(page);
    } catch {
      /* A control request can be busy during a job. */
    } finally {
      polling = false;
    }
  }
  for (const type of ["pointerup", "keyup", "input", "drop", "paste"])
    window.addEventListener(type, () => setTimeout(poll, 40), true);
  window.setInterval(() => {
    if (!document.hidden) void poll();
  }, 600);
}

// The engine can drop unrecognized fields or resolve a relative media path
// to a virtual one. The kit can still display this document read-only.
async function checkRepresentation(
  page: CraftPage,
  bytes: Uint8Array,
  media?: ProjectMedia,
) {
  const path = "/.work-system/round-trip.ecproj";
  try {
    const copy = saved.parse(await page.execute("file.saveCopy", { path }));
    const encoded = files.readFile(path);
    if (copy.path !== path || !encoded || encoded.byteLength !== copy.bytes)
      return "Motion could not verify that saving would preserve this project.";
    verifyRoundTrip(bytes, media?.originalPaths(encoded) ?? encoded);
    return undefined;
  } catch (error) {
    return error instanceof Error && error.message
      ? error.message.slice(0, 300)
      : "Motion could not verify this project for editing.";
  } finally {
    files.removeStored(path);
  }
}

const reportSchema = z.object({
  imported: z.record(z.string(), z.number()),
  losses: z.array(z.object({ category: z.string(), count: z.number() })),
  missingFootage: z.array(z.string()),
  missingFonts: z.array(z.string()),
  aeVersion: z.object({
    fileVersion: z.string(),
    savedBy: z.string(),
    tested: z.boolean(),
  }),
});
const analysis = z.object({ report: reportSchema });
async function analyze(page: CraftPage, path: string) {
  return analysis.parse(
    await page.execute("file.importAep", {
      path,
      dryRun: true,
      applySettings: true,
    }),
  ).report;
}

async function openAfterEffects(
  page: CraftPage,
  path: string,
  bytes: Uint8Array,
) {
  const xml = /\.aepx$/i.test(path);
  await page.execute("file.newProject");
  const report = await analyze(page, path);
  // A missing effect or unsupported color space may affect the display.
  // Never let such a projection replace any part of the original except
  // explicitly mapped fields. Do not permit skipped layers or repaired input.
  const limited = report.losses.length > 0;
  if (
    report.losses.some(
      ({ category }) => !["project_settings", "effects"].includes(category),
    )
  )
    throw Error("Motion could not safely map this After Effects project.");
  const result = analysis
    .extend({ comps: z.array(z.number().int().positive()) })
    .parse(
      await page.execute("file.importAep", {
        path,
        applySettings: true,
        ...(limited ? { allowLosses: true } : {}),
      }),
    );
  if (JSON.stringify(result.report) !== JSON.stringify(report))
    throw Error("The After Effects project changed during opening.");
  if (preview) return {};
  const projection = `/.work-system/${crypto.randomUUID()}.ecproj`;
  // This in-memory path gives the editor a clean state, a real document
  // identity and an undo boundary. No project JSON leaves through a native save.
  await page.execute("edit.purgeUndo");
  const snapshot = saved.parse(await files.saveToBrowser(projection));
  const original = files.readFile(projection);
  if (
    snapshot.path !== projection ||
    !original ||
    snapshot.bytes !== original.length
  )
    throw Error("Motion could not verify the open project.");
  try {
    const patch = bindAfterEffects(bytes, xml, result.comps, original);
    if (!report.aeVersion.tested) throw Error("Unsupported project version.");
    const warning =
      limited || report.missingFootage.length || report.missingFonts.length
        ? " Some effects, colors, fonts or footage may display differently."
        : "";
    window.workSystemCraft?.notice(
      "After Effects saves are limited to supported composition settings, layer switches and existing transform values." +
        warning,
    );
    return { projection, native: { patch, report: JSON.stringify(report) } };
  } catch {
    return {
      projection,
      reason: "Motion cannot verify the After Effects records in this project.",
    };
  }
}

async function nativeBytes(
  source: Link,
  native: NativeProject,
  encoded: Uint8Array,
) {
  const path = `/.work-system/${crypto.randomUUID()}.${source.name.split(".").at(-1)}`;
  try {
    const output = native.patch(encoded);
    files.workerFile(path, output);
    const report = await analyze(source.page, path);
    if (JSON.stringify(report) !== native.report)
      throw Error("After Effects records changed unexpectedly.");
    return output;
  } catch (error) {
    if (source === link)
      window.workSystemCraft?.notice(
        "Motion could not preserve this edit in the original After Effects file. Undo the unsupported change or export a project copy.",
      );
    throw error;
  } finally {
    files.removeStored(path);
  }
}

export async function openProject(
  page: CraftPage,
  name: string,
  base64: string,
) {
  clearComments();
  if (!/^[^/\\\0]+\.[a-z0-9]+$/i.test(name))
    throw Error("Invalid source file name.");
  const input = atob(base64);
  const bytes = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) bytes[i] = input.charCodeAt(i);
  if (preview && !bytes.length) throw Error("This file is empty.");
  const command = importCommand(name);
  if (!command && (bytes.length || !/\.ecprojx?$/i.test(name)))
    checkSource(name, bytes);
  const path = `/${name}`;
  let activePath = path;
  let native: NativeProject | undefined;
  link?.media?.close();
  if (link) files.removeStored(link.path);
  link = undefined;
  actions?.refresh();
  const space = window.workSystemCraft;
  const uri = space?.resourceUri;
  const media =
    !preview && (!command || command === "file.import")
      ? connectMedia(space, host, files, page)
      : undefined;
  // workerFile is the release's synchronous virtual file-table insert. Unlike
  // addFile it does not enqueue another open, or mis-import XML as footage.
  let reason: string | undefined;
  try {
    const prepared =
      !command && media && bytes.length ? media.prepare(bytes) : bytes;
    files.workerFile(path, prepared);
    if (command === "file.importAep") {
      const opened = await openAfterEffects(page, path, bytes);
      native = opened.native;
      reason = opened.reason;
      activePath = opened.projection ?? path;
      if (opened.projection) files.removeStored(path);
    } else if (command) {
      await importDocument(page, command, path);
      if (command === "file.import") media?.registerSource(path, name);
    } else if (!bytes.length) {
      // New files in Work System start empty. Initialize only the virtual
      // file. The first real edit still goes through the host's If-Match.
      await page.execute("file.newProject");
      const created = saved.parse(await files.saveToBrowser(path));
      if (created.path !== path)
        throw Error("Motion could not initialize this project.");
    } else {
      const metadata = await page.execute("file.open", { path });
      try {
        checkOpen(metadata, path);
      } catch (error) {
        if (!(error instanceof NeedsCompatibleEditor)) throw error;
        reason = error.message;
      }
      const restored = await media?.hydrate(path);
      if (!preview && !reason)
        reason = await checkRepresentation(page, bytes, media);
      if (restored) {
        // Mark the staging edits clean in virtual memory only. At no point
        // does this call dispatch a save event or change the host revision.
        const state = await current(page);
        if (state.path !== path || state.undo !== 0)
          throw Error("The project changed while linking footage.");
        if (state.dirty) {
          const snapshot = saved.parse(await files.saveToBrowser());
          if (snapshot.path !== path)
            throw Error("The linked project changed.");
        }
      }
    }
    const doc = await current(page);
    const imported = !!command && activePath === path;
    if (imported ? doc.path !== null : doc.path !== activePath || doc.dirty)
      throw Error("Motion could not load the source cleanly.");
    link = {
      page,
      imported,
      name,
      native,
      media,
      uri,
      reason,
      path: activePath,
      token: doc.token,
      dirty: false,
      saving: false,
    };
    actions?.refresh();
  } catch (e) {
    media?.close();
    files.removeStored(path);
    if (activePath !== path) files.removeStored(activePath);
    throw e;
  }
}

export async function saveProject(page: CraftPage) {
  const source = link;
  if (
    preview ||
    protectedView ||
    !source ||
    source.reason ||
    source.imported ||
    source.page !== page ||
    source.saving
  )
    throw Error("No linked project to save.");
  source.saving = true;
  try {
    const before = await current(page);
    if (protectedView || source !== link || before.path !== source.path)
      throw Error("Refusing to save a different project.");
    // Omit the path so even a project switch during save cannot redirect
    // another document's contents to the source.
    const result = saved.parse(await files.saveToBrowser());
    if (protectedView || source !== link || result.path !== source.path)
      throw Error("Motion saved another project.");
    const bytes = files.readFile(source.path);
    if (!bytes || bytes.length !== result.bytes)
      throw Error("Incomplete Motion save.");
    const name = source.name;
    if (!source.native) checkSource(name, bytes);
    const output = source.native
      ? await nativeBytes(source, source.native, bytes)
      : (source.media?.originalPaths(bytes) ?? bytes);
    if (source.native) {
      const after = await current(page);
      if (
        protectedView ||
        link !== source ||
        after.path !== source.path ||
        after.token !== before.token ||
        source.uri !== window.workSystemCraft?.resourceUri
      )
        throw Error("The linked project changed while verifying this save.");
    }
    source.token = before.token;
    source.dirty = false;
    emit("save", { name, bytes: output.slice().buffer });
    source.failedToken = undefined;
    emit("dirty", { dirty: false });
  } catch (error) {
    if (source.native && source === link)
      source.failedToken = (await current(page)).token;
    throw error;
  } finally {
    source.saving = false;
    actions?.refresh();
  }
}
