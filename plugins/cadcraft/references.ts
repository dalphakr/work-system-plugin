import type {
  CraftAdapter,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { workspace } from "./outputs.ts";

// What a drawing names outside itself: SHX fonts and shape files of its text
// styles, external references (xrefs) and raster images. CADCraft's web
// engine reads SHX fonts handed to the page (the files the desktop app finds
// in the drawing's folder), so the screen finds them in the drawing's project
// folder. It has no way to read xrefs or images on the web
// (engine/src/cmd/blocks/xref/load.rs, engine/src/cmd/image.rs).

export type Host = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];

const styles = z.object({
  styles: z.array(
    z.object({
      name: z.string(),
      font: z.string(),
      bigFont: z.string().nullish(),
      trueType: z.boolean().optional(),
    }),
  ),
});
const xrefs = z.object({
  xrefs: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      status: z.string(),
      type: z.string().optional(),
    }),
  ),
});
const images = z.object({
  images: z.array(
    z.object({ name: z.string(), path: z.string(), status: z.string() }),
  ),
});
const item = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  projectName: z.string().optional(),
  resourceUri: z.string().startsWith("ws-file://"),
});
export type ProjectFile = z.output<typeof item>;
const listed = z.object({ items: z.array(z.unknown()) });
const read = z.object({
  contents: z.array(z.object({ uri: z.string(), blob: z.string().optional() })),
});
const link = z.object({ project: z.string(), path: z.string() });
export type Place = z.output<typeof link>;
const remembered = z.object({ drawing: link });

/** Largest SHX file read (CADCraft's own limit is lower for real fonts). */
const maxFontBytes = 8 << 20;
/** Most fonts one drawing reads. */
const maxFonts = 64;

/**
 * The file an SHX name is looked up by, as CADCraft does
 * (cadcraft_fonts::shx::key): its lower-case file name with ".shx", or null
 * for a TrueType font, the built-in font or no name.
 */
export function shxKey(name: string | null | undefined) {
  const base = (name ?? "").trim().split(/[\\/]/).pop()?.trim() ?? "";
  if (!base || base.length > 255 || base.includes(":")) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a name with control characters names no file
  if (/[\u0000-\u001f\u007f]/.test(base)) return null;
  const lower = base.toLowerCase();
  if (lower.endsWith(".shx")) return lower.length > 4 ? lower : null;
  if (lower.includes(".") || lower.includes(" ")) return null;
  return `${lower}.shx`;
}

/** The folder of a project path, "" at the project's top. */
export function folderOf(path: string) {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}

/**
 * The project and path a ws-file:// URI names, or null. The project is the
 * URI's project identifier, the same in every file of a project.
 */
export function placeOfUri(uri: string | null | undefined): Place | null {
  const match = /^ws-file:\/\/([A-Za-z0-9_-]+)\/([^?#]+)/.exec(uri ?? "");
  if (!match?.[1] || !match[2]) return null;
  try {
    const path = match[2].split("/").map(decodeURIComponent).join("/");
    return { project: match[1], path };
  } catch {
    return null;
  }
}

/**
 * The project file a font name stands for: the one in the drawing's folder,
 * as CADCraft looks there first, else the only one of that name in the
 * project. Null when there is none or more than one, which would be a guess.
 */
export function pickFont(
  key: string,
  drawing: Place,
  files: readonly ProjectFile[],
) {
  const named = files.filter(
    (file) =>
      placeOfUri(file.resourceUri)?.project === drawing.project &&
      file.name.toLowerCase() === key,
  );
  const folder = folderOf(drawing.path);
  const beside = named.filter((file) => folderOf(file.path) === folder);
  if (beside.length === 1) return beside[0];
  return beside.length === 0 && named.length === 1 ? named[0] : null;
}

/**
 * The drawing's own place when the host doesn't give its URI, from the files
 * of its type the host lists. Its name alone can stand for several files, so
 * a place found before (remembered with this file) settles that, if it is
 * still listed.
 */
export function placeOf(
  name: string,
  files: readonly ProjectFile[],
  before: Place | null,
): Place | null {
  const same = files.flatMap((file) => {
    const place = file.name === name ? placeOfUri(file.resourceUri) : null;
    return place ? [place] : [];
  });
  if (same.length === 1) return same[0] ?? null;
  if (!before) return null;
  return (
    same.find(
      (place) => place.project === before.project && place.path === before.path,
    ) ?? null
  );
}

export type References = {
  /** SHX fonts read from the project. */
  linked: string[];
  /** SHX fonts the drawing names that the project has no single file for. */
  missing: string[];
  /** External references, which the web engine can't load. */
  xrefs: { name: string; path: string; status: string }[];
  /** Raster images, which the web engine can't load. */
  images: { name: string; path: string; status: string }[];
};

export const noReferences = (): References => ({
  linked: [],
  missing: [],
  xrefs: [],
  images: [],
});

/** The SHX fonts and shape files the drawing's text styles name. */
export async function namedFonts(page: CraftPage) {
  const listedStyles = styles.parse(await page.execute("style.list", {}));
  const keys = new Set<string>();
  for (const style of listedStyles.styles) {
    const font = style.trueType ? null : shxKey(style.font);
    if (font) keys.add(font);
    const big = shxKey(style.bigFont);
    if (big) keys.add(big);
  }
  return [...keys].sort();
}

/** The xrefs and raster images the drawing names, as CADCraft lists them. */
export async function namedFiles(page: CraftPage) {
  const [x, i] = await Promise.all([
    page
      .execute("xref", {})
      .then((value) => xrefs.parse(value).xrefs)
      .catch(() => []),
    page
      .execute("image", {})
      .then((value) => images.parse(value).images)
      .catch(() => []),
  ]);
  const unloaded = (status: string) => status !== "Loaded";
  return {
    xrefs: x
      .filter((entry) => unloaded(entry.status))
      .map(({ name, path, status }) => ({ name, path, status })),
    images: i
      .filter((entry) => unloaded(entry.status))
      .map(({ name, path, status }) => ({ name, path, status })),
  };
}

async function list(host: Host, extension: string) {
  const result = listed.parse(
    await host.request("work-system/command", {
      name: "customFile.list",
      input: { kind: "file", extension },
    }),
  );
  return result.items.flatMap((entry) => {
    const file = item.safeParse(entry);
    return file.success &&
      file.data.path.toLowerCase().endsWith(`.${extension}`) &&
      file.data.path.split("/").at(-1) === file.data.name
      ? [file.data]
      : [];
  });
}

/** A project file's bytes, read with the access the host grants now. */
async function bytesOf(host: Host, file: ProjectFile) {
  const io = workspace();
  if (typeof io?.projectFile === "function") {
    const got = await io.projectFile(file.resourceUri);
    if (got.size > maxFontBytes) throw new Error("too large");
    return got.arrayBuffer();
  }
  const result = read.parse(
    await host.request("resources/read", { uri: file.resourceUri }),
  );
  const blob = result.contents.find(
    (content) => content.uri === file.resourceUri,
  )?.blob;
  if (!blob || blob.length > (maxFontBytes / 3) * 4 + 4)
    throw new Error("unreadable");
  const text = atob(blob);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}

const memoryKey = "cadcraft.links";

async function recallPlace() {
  const io = workspace();
  if (typeof io?.recall !== "function") return null;
  try {
    return (
      remembered.safeParse(await io.recall(memoryKey)).data?.drawing ?? null
    );
  } catch {
    return null;
  }
}

async function rememberPlace(drawing: Place, fonts: Record<string, string>) {
  const io = workspace();
  if (typeof io?.remember !== "function") return;
  const value: Json = { drawing: { ...drawing }, fonts };
  await io.remember(memoryKey, value).catch(() => {});
}

/**
 * Hands CADCraft the SHX fonts the drawing names from the drawing's project,
 * as files dropped with it: CADCraft registers them by file name and draws
 * the drawing again, which changes nothing in it.
 */
export async function linkFonts(
  host: Host,
  name: string,
  keys: readonly string[],
  current: () => boolean,
) {
  const linked: string[] = [];
  if (!keys.length) return { linked, missing: [] as string[] };
  const fonts = await list(host, "shx");
  // The host gives the file's URI; without it, its name among the drawings.
  const drawing =
    placeOfUri(workspace()?.resourceUri) ??
    placeOf(name, await list(host, "dxf"), await recallPlace());
  const canvas = document.getElementById("cadcraft_canvas");
  const found: Record<string, string> = {};
  if (drawing && canvas) {
    for (const key of keys.slice(0, maxFonts)) {
      const file = pickFont(key, drawing, fonts);
      if (!file) continue;
      try {
        const bytes = await bytesOf(host, file);
        if (!current()) return { linked, missing: [] };
        canvas.dispatchEvent(
          new CustomEvent("cadcraft:open", { detail: { name: key, bytes } }),
        );
        linked.push(key);
        found[key] = file.path;
      } catch {
        // Left out: the member sees it among the missing fonts.
      }
    }
    if (current()) await rememberPlace(drawing, found);
  }
  return { linked, missing: keys.filter((key) => !linked.includes(key)) };
}

/** What the member is told about references the screen couldn't load. */
export function describeMissing(references: References) {
  const parts: string[] = [];
  const names = (list: readonly string[]) =>
    list.length > 5
      ? `${list.slice(0, 5).join(", ")} and ${list.length - 5} more`
      : list.join(", ");
  if (references.missing.length)
    parts.push(
      `CADCraft found no single ${names(references.missing)} in this drawing's project, so that text uses CADCraft's own font.`,
    );
  const outside = [
    ...references.xrefs.map((x) => x.path || x.name),
    ...references.images.map((i) => i.path || i.name),
  ];
  if (outside.length)
    parts.push(
      `CADCraft's web engine can't load external references or raster images, so ${names(outside)} ${outside.length === 1 ? "isn't" : "aren't"} shown.`,
    );
  return parts.join(" ");
}
