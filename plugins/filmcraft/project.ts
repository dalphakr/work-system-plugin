import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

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

// The wasm loader consumes saved_media_paths but cannot resolve desktop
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
  if (!key) throw new Error("Missing FilmCraft project envelope.");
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
function sourceFile(name: string, base64: string) {
  if (!/^[^/\\\0]+\.fcproj$/i.test(name))
    throw new Error("Expected a FilmCraft project (.fcproj).");
  if (base64.length > Math.ceil((256 * 1024 * 1024) / 3) * 4)
    throw new Error("This project exceeds FilmCraft’s 256 MiB limit.");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i);
  const directory = `Workspace-${crypto.getRandomValues(new Uint32Array(1))[0]?.toString(36)}`;
  const file = new File([bytes], name);
  Object.defineProperty(file, "name", { value: `${directory}/${name}` });
  return { file, bytes };
}

export const summary = z.object({
  path: z.string().nullable(),
  revision: z.number(),
  dirty: z.boolean(),
  activeSequence: z.number().nullable(),
});
type Source = { name: string; path: string; original: Project };
type Session = { source?: Source; preview: boolean; saving: boolean };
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

export function bindProject(page: CraftPage, preview: boolean) {
  const session: Session = { preview, saving: false };
  sessions.set(page, session);
  const canvas = canvasElement();
  canvas.dataset.preview = String(preview);
  // A native copy, export or upgrade backup also fires :save, sometimes
  // even with saveAs=false. Only the verified capture below reaches the kit.
  let wroteProject = false;
  canvas.addEventListener(
    "filmcraft:save",
    (event) => {
      if (event === verifiedSave) return;
      event.stopImmediatePropagation();
      const name = (event as CustomEvent).detail?.name;
      if (typeof name === "string" && /\.fcproj$/i.test(name)) {
        wroteProject = true;
        queueMicrotask(() => {
          wroteProject = false;
        });
      }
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
  if (!canvas) throw new Error("FilmCraft canvas missing.");
  return canvas;
}
let verifiedSave: CustomEvent | undefined;

export async function open(page: CraftPage, name: string, base64: string) {
  const session = sessions.get(page);
  if (!session) throw new Error("FilmCraft has not started.");
  const { file, bytes } = sourceFile(name, base64);
  const path = `/projects/${file.name}`;
  const result = openResult.parse(await window.filmcraft.openProject(file));
  const state = summary.parse(await page.docInspect());
  if (result.path !== path || state.path !== path || state.dirty)
    throw new Error("FilmCraft did not open this project.");
  const input = JSON.parse(decoder.decode(bytes));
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
  session.source = { name, path, original };
  canvasElement().dataset.project = name;
  if (session.preview && state.activeSequence !== null) {
    await page.request("ui.set", { focused: "Program" });
    const dock = z
      .object({ maximized: z.string().nullish() })
      .parse(await page.request("ui.docking", {}));
    if (!dock.maximized) await page.execute("window.maximizeFrame", {});
  }
}

export async function save(page: CraftPage) {
  const session = sessions.get(page);
  const source = session?.source;
  if (!session || !source || session.preview || session.saving)
    throw new Error("No writable FilmCraft project.");
  session.saving = true;
  try {
    await linkedProject(page);
    const result = saveResult.parse(await page.execute("file.save", {}));
    if (result.path !== source.path)
      throw new Error("FilmCraft saved a different file.");
    const bytes = await window.filmcraft.readFile(source.path);
    const after = summary.parse(await page.docInspect());
    if (
      session.source !== source ||
      after.path !== source.path ||
      result.bytes !== bytes.length
    )
      throw new Error("FilmCraft changed projects during save.");
    const buffer = savedProject(bytes.slice().buffer, source.original);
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
