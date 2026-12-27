import type {
  CraftComment,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { closeCommands, editingActions } from "./commands.ts";
import { type OpenThreads, watchThreads } from "./comments.ts";
import { openTimeline } from "./foreign.ts";
import { watchQueue } from "./job-rows.ts";
import { digest, MediaLinks, notice } from "./links.ts";
import { importingMedia, useMedia } from "./media.ts";
import { queueActions } from "./queue.ts";
import { render } from "./render.ts";
import { unsafe } from "./timeline.ts";

const file = z.object({ File: z.object({ path: z.string() }) });
const mediaItem = z.object({
  kind: z.object({
    Media: z.object({ media: z.unknown(), proxy: z.unknown() }),
  }),
});
const paths = z.record(
  z.string(),
  z.object({ media: z.string().nullish(), proxy: z.string().nullish() }),
);
const project = z.object({
  items: z.record(z.string(), z.unknown()),
  saved_media_paths: paths.optional(),
});
const envelope = z.object({
  format: z.literal("filmcraft.project"),
  schema_version: z.literal(19),
  project,
});
const openResult = z.object({
  path: z.string(),
  schemaVersion: z.number(),
  migrated: z.boolean(),
});
const saveResult = z.object({
  path: z.string(),
  bytes: z.number().int().positive(),
});
const decoder = new TextDecoder("utf-8", { fatal: true });

type Project = z.output<typeof project>;

// The wasm loader consumes saved_media_paths but cannot resolve absolute
// locations. Keep a fallback only for the same media item and unchanged file.
function references(items: Project["items"], id: string) {
  return mediaItem.safeParse(items[id]).data?.kind.Media;
}

export function savedProject(bytes: ArrayBuffer, original: Project) {
  const text = decoder.decode(bytes);
  const current = envelope.parse(JSON.parse(text)).project;
  if (!original.saved_media_paths || current.saved_media_paths) return bytes;
  const retained: NonNullable<Project["saved_media_paths"]> = {};
  for (const [id, fallback] of Object.entries(original.saved_media_paths)) {
    const before = references(original.items, id);
    const after = references(current.items, id);
    if (!before || !after) continue;
    for (const field of ["media", "proxy"] as const) {
      const path = file.safeParse(before[field]).data?.File.path;
      if (
        path &&
        fallback[field] &&
        path === file.safeParse(after[field]).data?.File.path
      ) {
        retained[id] ??= {};
        retained[id][field] = fallback[field];
      }
    }
  }
  if (!Object.keys(retained).length) return bytes;
  // Splice just this property. Re-encoding a project in JS rounds i64 ticks.
  const key = /"project"\s*:\s*\{/.exec(text);
  if (!key) throw new Error("Missing Video project envelope.");
  const at = key.index + key[0].length;
  const restored =
    text.slice(0, at) +
    '"saved_media_paths":' +
    JSON.stringify(retained) +
    "," +
    text.slice(at);
  return new TextEncoder().encode(restored).buffer;
}

interface FilmCraftWeb {
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  docInspect(): Promise<{ path: string | null; revision: number }>;
  execute(id: string, params: Record<string, unknown>): Promise<unknown>;
  uiInspect(params: Record<string, unknown>): Promise<unknown>;
  files(): Array<{ path: string; size: number; kind: string }>;
  importFiles(
    files: File[],
  ): Promise<{ paths: string[]; items: number[]; errors: string[] }>;
  openProject(file: File): Promise<unknown>;
  readFile(path: string): Promise<Uint8Array<ArrayBuffer>>;
}
declare global {
  interface Window {
    filmcraft: FilmCraftWeb;
  }
}

// Every loaded document gets a private directory in FilmCraft's virtual
// /projects table. A same-named file dropped or opened in the UI can't alias it.
export const projectName = /^[^/\\\0]+\.(fcproj|video|prproj|fcpxml|otio)$/i;
const conditional = /\.(prproj|fcpxml|otio)$/i;
export function canSaveOpened(name: string) {
  return (
    !conditional.test(name) ||
    (editor?.source?.name === name && editor.source.timeline?.editable === true)
  );
}
function sourceFile(name: string, text: string) {
  const directory = `Workspace-${crypto.getRandomValues(new Uint32Array(1))[0]?.toString(36)}`;
  const file = new File([text], name);
  Object.defineProperty(file, "name", { value: `${directory}/${name}` });
  return file;
}

export const summary = z.object({
  path: z.string().nullable(),
  revision: z.number(),
  dirty: z.boolean(),
  activeSequence: z.number().nullable(),
});
type Source = {
  name: string;
  path: string;
  snapshot: string;
  original: Project;
  timeline?: Awaited<ReturnType<typeof openTimeline>>;
  baseline?: string;
  links: MediaLinks;
};
type Session = {
  source?: Source;
  preview: boolean;
  saving: boolean;
  exports: Promise<void>;
  blocked: boolean;
  rendering?: AbortController;
  scratch: string;
  refresh?: () => void;
  clearThreads?: () => void;
  frame?: { name: string; png?: Uint8Array };
};
const sessions = new WeakMap<CraftPage, Session>();

// A separate virtual project opened from the app menu does not belong
// to the current Work System file or its comment threads.
export async function linkedProject(page: CraftPage) {
  const doc = await page.docInspect();
  const session = sessions.get(page);
  if (session && session.source?.path !== summary.parse(doc).path)
    throw new Error("The active project changed. Reopen it in Work System.");
  return doc;
}

async function recheck(page: CraftPage, session: Session, source: Source) {
  if (session.source !== source || session.blocked) return false;
  try {
    await source.links.validate(window.filmcraft);
    return session.source === source;
  } catch {
    if (session.source !== source) return false;
    // The release has no blob eviction API. Don't display or deliver stale
    // frames once the host revokes a grant or reports replacement media.
    session.blocked = true;
    session.clearThreads?.();
    session.clearThreads = undefined;
    session.refresh?.();
    session.rendering?.abort();
    document.querySelector<HTMLDialogElement>("#filmcraft-job")?.close();
    useMedia(undefined);
    const canvas = canvasElement();
    canvas.inert = true;
    canvas.style.visibility = "hidden";
    void page.request("ui.playback", { action: "stop" }).catch(() => {});
    void page
      .request("ui.menu.invoke", {
        command: "playback.stop",
        params: { monitor: "source" },
      })
      .catch(() => {});
    notice(
      "Linked media changed or access ended. Save any project edits and reopen this file to reconnect.",
    );
    return false;
  }
}

async function deliver(
  page: CraftPage,
  session: Session,
  source: Source,
  name: string,
  bytes: ArrayBuffer,
) {
  const host = window.workSystemCraft;
  if (session.source !== source || session.preview || session.blocked) return;
  if (name === source.name) {
    if (summary.parse(await page.docInspect()).path === source.path) return;
    name = name.replace(/\.fcproj$/i, " copy.fcproj");
  }
  if (!host?.exportFile) {
    notice("Update Work System to save this export separately.");
    return;
  }
  if (!(await recheck(page, session, source))) return;
  let output = bytes;
  if (/\.fcproj$/i.test(name))
    output = await projectBytes(bytes, source, false);
  if (session.source === source && !session.blocked)
    await host.exportFile(name, output);
}

async function projectBytes(
  bytes: ArrayBuffer,
  source: Source,
  persist: boolean,
) {
  const text = decoder.decode(bytes);
  const mapped = await source.links.capture(text, persist);
  const buffer =
    text === mapped ? bytes : new TextEncoder().encode(mapped).buffer;
  return savedProject(buffer, source.original);
}

async function exportVideo(
  page: CraftPage,
  session: Session,
  progress: (label: string) => void,
) {
  const source = session.source;
  if (!source || session.blocked || importingMedia())
    return notice("Wait for the project and its media to finish loading.");
  const control = new AbortController();
  session.rendering = control;
  session.refresh?.();
  try {
    const doc = summary.parse(await linkedProject(page));
    if (doc.activeSequence === null)
      throw new Error("Open a sequence to export an MP4.");
    const check = async () => {
      control.signal.throwIfAborted();
      const current = summary.parse(await linkedProject(page));
      control.signal.throwIfAborted();
      if (
        session.source !== source ||
        session.blocked ||
        doc.activeSequence !== current.activeSequence ||
        doc.revision !== current.revision
      )
        throw new Error(
          "The sequence changed during export. Start a new export.",
        );
    };
    const ensureReady = async () => {
      await check();
      if (!(await recheck(page, session, source))) return false;
      const status = z
        .array(z.object({ status: z.string() }))
        .parse(await page.execute("media.status", {}));
      if (
        status.some(
          (row) => row.status !== "generated" && row.status !== "online",
        )
      )
        throw new Error(
          "Reconnect offline or unreadable originals before exporting an MP4.",
        );
      return true;
    };
    if (!(await ensureReady())) return;
    const bytes = await render(page, {
      sequence: doc.activeSequence,
      scratch: session.scratch,
      signal: control.signal,
      check,
      progress,
    });
    if (!(await ensureReady())) return;
    await check();
    progress("Saving MP4…");
    await window.workSystemCraft.exportFile(
      source.name.replace(/\.[^.]+$/i, ".mp4"),
      bytes,
    );
  } catch (e) {
    if (!control.signal.aborted)
      notice(e instanceof Error ? e.message : "Couldn’t export the movie.");
  } finally {
    if (session.rendering === control) session.rendering = undefined;
  }
}

let editor: Session | undefined;

export function setReadOnly(active: boolean) {
  const canvas = document.getElementById("filmcraft_canvas");
  if (!canvas || canvas.dataset.readOnly === String(active)) return;
  canvas.dataset.readOnly = String(active);
  if (active) {
    editor?.rendering?.abort();
    document.querySelector<HTMLDialogElement>("#filmcraft-job")?.close();
  }
  editor?.refresh?.();
}

function installActions(
  page: CraftPage,
  session: Session,
  canvas: HTMLElement,
) {
  const current = () =>
    !session.blocked && !session.rendering && canvas.dataset.readOnly !== "true"
      ? session.source
      : undefined;
  const jobs = queueActions(page, current);
  let unwatch: (() => void) | undefined;
  let clear: (() => void) | undefined;
  let status = "";
  let last = 0;
  function refresh() {
    const source = session.source;
    if (session.blocked || !source || canvas.dataset.readOnly === "true") {
      unwatch?.();
      unwatch = undefined;
      closeCommands();
      clear?.();
      clear = undefined;
      return;
    }
    unwatch ??= watchQueue(
      page,
      canvas,
      source.path,
      () =>
        session.source === source &&
        !session.blocked &&
        canvas.dataset.readOnly !== "true",
    );
    const control = session.rendering;
    const actions: FileAction[] = control
      ? [
          {
            id: "cancel-mp4",
            label: status ? `Cancel MP4 · ${status}` : "Cancel MP4 export",
            icon: "cancel",
            disabled: status === "Saving MP4…" || control.signal.aborted,
            run: () => {
              if (control !== session.rendering || status === "Saving MP4…")
                return;
              control.abort();
              refresh();
            },
          },
        ]
      : [
          ...editingActions(
            page,
            () => current() === source && !importingMedia(),
            async () => {
              await linkedProject(page);
            },
            jobs,
          ),
          {
            id: "mp4",
            group: "export",
            icon: "video",
            label: "MP4 video (.mp4)",
            run: async () => {
              if (current() !== source) return;
              try {
                await exportVideo(page, session, (label) => {
                  status = label;
                  const now = performance.now();
                  if (!label.startsWith("Frame ") || now - last > 750) {
                    last = now;
                    refresh();
                  }
                });
              } finally {
                status = "";
                refresh();
              }
            },
          },
          ...(["mov", "wav", "srt"] as const).map(
            (format): FileAction => ({
              id: format,
              group: "export",
              icon: format === "mov" ? "video" : "download",
              label: {
                mov: "MOV video (.mov)",
                wav: "Audio mix (.wav)",
                srt: "Captions (.srt)",
              }[format],
              run: async () => {
                if (current() !== source || importingMedia()) return;
                const doc = summary.parse(await linkedProject(page));
                if (doc.activeSequence === null)
                  throw new Error("Open a sequence before exporting.");
                if (
                  !(await recheck(page, session, source)) ||
                  current() !== source
                )
                  return;
                if (format !== "srt") {
                  const media = z
                    .array(z.object({ status: z.string() }))
                    .parse(await page.execute("media.status", {}));
                  if (
                    media.some(
                      (m) => m.status !== "online" && m.status !== "generated",
                    )
                  )
                    throw new Error(
                      "Reconnect offline sources before exporting.",
                    );
                }
                const now = summary.parse(await linkedProject(page));
                if (
                  current() !== source ||
                  now.activeSequence !== doc.activeSequence ||
                  now.revision !== doc.revision
                )
                  return;
                const path = `/exports/${source.name.replace(/\.[^.]+$/i, `.${format}`)}`;
                if (format === "srt")
                  await page.execute("captions.export", { path });
                else
                  await page.execute("file.exportMedia", {
                    path,
                    sequence: doc.activeSequence,
                    format: format === "mov" ? "mjpeg" : "wav",
                    range: "entire",
                    wait: false,
                  });
              },
            }),
          ),
        ];
    clear = setFileActions("filmcraft", actions);
  }
  session.refresh = refresh;
}

export function comments(
  page: CraftPage,
  places: CraftComment[],
  open: OpenThreads,
) {
  const session = sessions.get(page);
  if (!session) return;
  session.clearThreads?.();
  session.clearThreads = undefined;
  if (!places.length || session.preview || session.blocked || !session.source)
    return;
  session.clearThreads = watchThreads(
    page,
    canvasElement(),
    session.source.path,
    places,
    open,
  );
}

export function bindProject(page: CraftPage, preview: boolean) {
  const session: Session = {
    scratch: `filmcraft-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`,
    preview,
    saving: false,
    exports: Promise.resolve(),
    blocked: false,
  };
  sessions.set(page, session);
  const canvas = canvasElement();
  canvas.dataset.preview = String(preview);
  if (!preview && typeof window.workSystemCraft?.exportFile === "function") {
    editor = session;
    installActions(page, session, canvas);
  }
  let validating = false;
  let pending = false;
  const check = async () => {
    const source = session.source;
    if (!source || preview || session.blocked) return;
    if (validating) {
      pending = true;
      return;
    }
    validating = true;
    try {
      do {
        pending = false;
        await importingMedia()?.catch(() => {});
        if (session.source !== source || session.blocked) break;
        await recheck(page, session, source);
      } while (pending);
    } finally {
      validating = false;
    }
  };
  window.addEventListener?.("focus", check);
  document.addEventListener?.("visibilitychange", () => {
    if (!document.hidden) void check();
  });
  window.addEventListener?.("message", (event) => {
    if (
      event.source === window.parent &&
      event.data?.method === "notifications/resources/updated" &&
      session.source?.links.has(event.data.params?.uri)
    )
      void check();
  });
  // A native copy, export or upgrade backup also fires :save, sometimes
  // even with saveAs=false. Only the verified capture below reaches the kit.
  let wroteProject = false;
  canvas.addEventListener(
    "filmcraft:save",
    (event) => {
      if (event === verifiedSave) return;
      event.stopImmediatePropagation();
      const { name, bytes, saveAs } = (event as CustomEvent).detail ?? {};
      if (preview) {
        const frame = session.frame;
        if (frame && name === frame.name && bytes instanceof ArrayBuffer)
          frame.png = new Uint8Array(bytes);
        return;
      }
      const source = session.source;
      if (
        !source ||
        session.blocked ||
        typeof name !== "string" ||
        name === `${session.scratch}.bmp` ||
        name === `${session.scratch}.m4a` ||
        !(bytes instanceof ArrayBuffer)
      )
        return;
      if (/\.fcproj$/i.test(name)) {
        wroteProject = true;
        queueMicrotask(() => {
          wroteProject = false;
        });
        if (
          /\(schema v\d+ backup\)\.fcproj$/i.test(name) ||
          (source.path.endsWith(`/${name}`) && (session.saving || !saveAs)) ||
          source.timeline
        )
          return;
      }
      // FilmCraft also reports exports with saveAs=false. Serialize prompts
      // for a video plus sidecar, or a sequence of individually encoded frames.
      session.exports = session.exports
        .then(() => deliver(page, session, source, name, bytes))
        .catch(() => notice("Couldn’t export the file. Try again."));
    },
    true,
  );
  canvas.addEventListener(
    "filmcraft:dirty",
    (event) => {
      // Until capture finishes, a local save has only written the virtual table.
      if (
        (session.saving || wroteProject) &&
        (event as CustomEvent).detail?.dirty === false
      )
        event.stopImmediatePropagation();
    },
    true,
  );
}

function canvasElement() {
  const canvas = document.getElementById("filmcraft_canvas");
  if (!canvas) throw new Error("Video canvas missing.");
  return canvas;
}
let verifiedSave: CustomEvent | undefined;

export async function open(page: CraftPage, name: string, base64: string) {
  const session = sessions.get(page);
  if (!session) throw new Error("Video has not started.");
  if (!projectName.test(name))
    throw Error("Expected a Video project or timeline.");
  if (
    base64.length >
    Math.ceil(((conditional.test(name) ? 16 : 256) * 1024 * 1024) / 3) * 4
  )
    throw Error("This project exceeds the editing size limit.");
  const links = new MediaLinks(
    session.preview ? undefined : window.workSystemCraft,
  );
  const canvas = canvasElement();
  canvas.inert = true;
  session.clearThreads?.();
  session.clearThreads = undefined;
  useMedia(undefined);
  session.rendering?.abort();
  session.source = undefined;
  session.refresh?.();
  if (!session.preview)
    document.querySelector?.<HTMLDialogElement>("#filmcraft-job")?.close();
  session.blocked = false;
  const bytes = fromBase64(base64);
  const timeline = conditional.test(name)
    ? await openTimeline(
        name,
        bytes,
        (await import("./template/timeline.fcproj?raw")).default,
      )
    : undefined;
  const text = timeline?.initial ?? decoder.decode(bytes);
  const restored = timeline
    ? text
    : await links.restore(text, window.filmcraft);
  const file = sourceFile(
    name.replace(/\.(video|prproj|otio|fcpxml)$/i, ".fcproj"),
    restored,
  );
  const path = `/projects/${file.name}`;
  const result = openResult.parse(await window.filmcraft.openProject(file));
  const state = summary.parse(await page.docInspect());
  if (result.path !== path || state.path !== path || state.dirty)
    throw new Error("Video did not open this project.");
  const input = JSON.parse(text);
  const original = project.parse(
    result.schemaVersion === 1 ? input : input.project,
  );
  // Keep only media references with fallback paths, not a second timeline.
  const retained: Project["items"] = {};
  for (const itemId of Object.keys(original.saved_media_paths ?? {})) {
    const media = references(original.items, itemId);
    if (media) retained[itemId] = { kind: { Media: media } };
  }
  original.items = retained;
  // Normalize once with the exact running engine before accepting edits.
  // No host write is issued. The virtual project has no source binding yet.
  let baseline: string | undefined;
  if (timeline?.editable && !session.preview) {
    session.saving = true;
    try {
      const saved = saveResult.parse(await page.execute("file.save", {}));
      if (saved.path !== path)
        throw Error("The timeline changed while opening.");
      baseline = decoder.decode(await window.filmcraft.readFile(path));
      await timeline.save(baseline, baseline);
    } finally {
      session.saving = false;
    }
  }
  session.source = {
    timeline,
    baseline,
    name,
    path,
    original,
    links,
    snapshot: await digest(new Blob([bytes])),
  };
  if (!session.preview) {
    if (timeline) {
      if (timeline.editable)
        notice(
          timeline.label +
            " timing only. Edit plain cuts and supported labels. Media and effects stay in the original. Undo other edits before saving.",
        );
    } else useMedia(links);
    canvas.inert = false;
    if (canvas.style) canvas.style.visibility = "";
    session.refresh?.();
    if (state.activeSequence !== null && typeof page.request === "function")
      await page
        .request("ui.set", { focused: "Timeline", timeline: { fit: true } })
        .catch(() => {});
  }
}

// Page mode delivers Program pixels synchronously in the canvas event.
// Consume only this request's bytes. No workspace output, disk or download.
export async function previewFrame(
  page: CraftPage,
  sequence: number,
  time: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const session = sessions.get(page);
  if (!session?.preview || !session.source || session.frame)
    throw Error("No preview project is open.");
  const source = session.source;
  const frame: NonNullable<Session["frame"]> = {
    name: `${session.scratch}.png`,
  };
  const path = `/exports/${frame.name}`;
  session.frame = frame;
  try {
    z.object({ path: z.literal(path), target: z.literal("program") }).parse(
      await page.execute("file.exportFrame", {
        sequence,
        time,
        path,
        target: "program",
        format: "png",
      }),
    );
    signal.throwIfAborted();
    if (
      source !== session.source ||
      !frame.png ||
      frame.png.length < 8 ||
      ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => frame.png?.[i] === v)
    )
      throw Error("The Program frame is unavailable.");
    return frame.png;
  } finally {
    session.frame = undefined;
  }
}

export async function save(page: CraftPage) {
  const session = sessions.get(page);
  const source = session?.source;
  if (!session || !source || session.preview || session.saving)
    throw new Error("No writable Video project.");
  session.saving = true;
  try {
    await importingMedia();
    await linkedProject(page);
    const result = saveResult.parse(await page.execute("file.save", {}));
    if (result.path !== source.path)
      throw new Error("Video saved a different file.");
    const bytes = await window.filmcraft.readFile(source.path);
    let buffer: ArrayBuffer;
    if (source.timeline) {
      if (!source.baseline) throw Error(unsafe);
      try {
        buffer = (
          await source.timeline.save(source.baseline, decoder.decode(bytes))
        ).slice().buffer;
      } catch {
        notice(unsafe);
        throw Error(unsafe);
      }
    } else buffer = await projectBytes(bytes.slice().buffer, source, true);
    const snapshot = await digest(new Blob([buffer]));
    const after = summary.parse(await page.docInspect());
    if (
      session.source !== source ||
      after.path !== source.path ||
      result.bytes !== bytes.length
    )
      throw new Error("Video changed projects during save.");
    source.snapshot = snapshot;
    verifiedSave = new CustomEvent("filmcraft:save", {
      detail: { name: source.name, bytes: buffer },
    });
    canvasElement().dispatchEvent(verifiedSave);
    session.saving = false;
    canvasElement().dispatchEvent(
      new CustomEvent("filmcraft:dirty", { detail: { dirty: false } }),
    );
    if (after.dirty)
      canvasElement().dispatchEvent(
        new CustomEvent("filmcraft:dirty", { detail: { dirty: true } }),
      );
  } finally {
    session.saving = false;
    verifiedSave = undefined;
  }
}
