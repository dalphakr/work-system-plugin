import type {
  CraftAdapter,
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { attachMedia, packNative, readNative } from "./native-media.ts";
import { decode, encode, extension, serialize } from "./outputs.ts";

export type Host = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
const image = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff"];
const audio = [
  "wav",
  "mp3",
  "m4a",
  "aac",
  "flac",
  "ogg",
  "opus",
  "aif",
  "aiff",
];
const video = ["mp4", "m4v", "mov", "webm"];
export const mediaTypes = [...image, ...audio, ...video];
const family = (ext: string) =>
  image.includes(ext)
    ? "image"
    : audio.includes(ext)
      ? "audio"
      : video.includes(ext)
        ? "video"
        : null;
const project = z.object({
  items: z.array(
    z.object({
      name: z.string(),
      kind: z.literal("file"),
      path: z.string(),
      resourceUri: z.string().startsWith("ws-file://"),
    }),
  ),
});
export type Item = z.infer<typeof project>["items"][number];
function localUri(root: string | undefined, uri: string) {
  if (!root) return false;
  try {
    const deck = new URL(root),
      file = new URL(uri);
    return (
      deck.protocol === "ws-file:" &&
      !deck.search &&
      deck.host !== "" &&
      file.protocol === deck.protocol &&
      file.host === deck.host &&
      !file.username &&
      !file.password &&
      !file.search &&
      !file.hash
    );
  } catch {
    return false;
  }
}
const selection = z.array(
  z.object({ fileId: z.string(), fileName: z.string() }),
);
// Files chosen by the host picker acquire a read grant. The project list by
// itself cannot grant access to a new file or a previously selected one.
export function projectPicker(io: CraftWorkspace) {
  if (typeof window === "undefined") return;
  const picker = Reflect.get(window, "openai");
  if (typeof picker?.selectFiles !== "function") return;
  return async (): Promise<Item | undefined> => {
    const root = io.resourceUri;
    const files = selection.parse(await picker.selectFiles());
    if (!files.length) return;
    const first = files[0];
    if (
      io.resourceUri !== root ||
      !first ||
      files.length !== 1 ||
      !localUri(root, first.fileId) ||
      !mediaTypes.includes(extension(first.fileName))
    )
      throw new Error(
        "Choose one image, audio clip or video in the current project.",
      );
    const path = decodeURIComponent(new URL(first.fileId).pathname.slice(1));
    if (path.split("/").at(-1) !== first.fileName)
      throw new Error("The selected file name changed.");
    return {
      kind: "file",
      name: first.fileName,
      path,
      resourceUri: first.fileId,
    };
  };
}

export async function listMedia(host: Host, io: CraftWorkspace, ext: string) {
  if (!mediaTypes.includes(ext)) return [];
  const root = io.resourceUri;
  const response = await host.request("work-system/command", {
    name: "customFile.list",
    input: { extension: ext, kind: "file" },
  });
  if (root !== io.resourceUri) return [];
  return project
    .parse(response)
    .items.filter(
      (row) =>
        localUri(root, row.resourceUri) &&
        extension(row.name) === ext &&
        row.path.split("/").at(-1) === row.name,
    );
}
export type Link = {
  id: number;
  name: string;
  target: string;
  type: string;
  uri?: string;
  crc?: number;
  size?: number;
};
const record = z.object({ uri: z.string().startsWith("ws-file://").max(2048) });
async function keyFor(link: Link) {
  const key = new TextEncoder().encode(
    JSON.stringify([link.type, link.target]),
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  return (
    "deckcraft.media." +
    Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("")
  );
}
function relativeTarget(root: string, target: string) {
  if (target.startsWith("ws-file://"))
    return localUri(root, target) ? target : null;
  // A deck path must never be opened as a device path or fetched from a URL.
  if (!target || target.startsWith("/") || /[\\:?#]/.test(target)) return null;
  try {
    const parts = target.split("/").map(decodeURIComponent);
    if (parts.some((p) => !p || p === ".." || /[\\/]/.test(p))) return null;
    return new URL(
      parts
        .filter((p) => p !== ".")
        .map(encodeURIComponent)
        .join("/"),
      root,
    ).href;
  } catch {
    return null;
  }
}
async function loadFile(io: CraftWorkspace, uri: string, expected: string) {
  const root = io.resourceUri;
  const ext = extension(new URL(uri).pathname);
  if (
    !localUri(root, uri) ||
    !family(ext) ||
    !expected.startsWith(`${family(ext)}/`)
  )
    throw new Error("Choose a compatible media file from this project.");
  const file = await io.projectFile(uri);
  if (
    io.resourceUri !== root ||
    !file.size ||
    file.size > 128 * 1024 * 1024 ||
    extension(file.name) !== ext
  )
    throw new Error("Choose an available media file up to 128 MB.");
  return new Uint8Array(await file.arrayBuffer());
}
export async function insertMedia(
  page: CraftPage,
  io: CraftWorkspace,
  item: Item,
  allowed: () => Promise<boolean>,
) {
  const kind = family(extension(item.name));
  const bytes = await loadFile(io, item.resourceUri, `${kind}/`);
  if (!(await allowed()))
    throw new Error("Return to the writable presentation.");
  await page.execute(kind === "image" ? "insert.picture" : `insert.${kind}`, {
    name: item.name,
    data: encode(bytes),
  });
}

const media = z.object({ media: z.array(z.object({ bytes: z.number() })) });
export async function resolveLinks(
  page: CraftPage,
  host: Host,
  io: CraftWorkspace,
  clean?: string,
) {
  const links: Link[] = [];
  const root = io.resourceUri;
  if (
    !root ||
    !localUri(root, root) ||
    (!clean &&
      !media.parse(await page.docInspect({})).media.some((m) => !m.bytes))
  )
    return { links };
  const snapshot = await readNative(
    decode(clean ?? (await serialize(page, "deckcraft"))),
  );
  const lists = new Map<string, Promise<Item[]>>();
  let total = 0;
  for (const m of snapshot.media) {
    if (
      !m.link ||
      snapshot.entries.has(`media/${m.id}`) ||
      !family(extension(m.name))
    )
      continue;
    const link: Link = {
      id: m.id,
      name: m.name,
      target: m.link,
      type: m.contentType,
    };
    links.push(link);
    if (links.length > 100) continue;
    try {
      const stored = record.safeParse(await io.recall(await keyFor(link))).data;
      const uri = stored?.uri ?? relativeTarget(root, m.link);
      if (!uri || !localUri(root, uri)) continue;
      const ext = extension(new URL(uri).pathname);
      // Explicit connections are reauthorized by projectFile on every open.
      // Only try an unmapped relative path if the project list confirms it.
      if (!stored) {
        const list = lists.get(ext) ?? listMedia(host, io, ext);
        lists.set(ext, list);
        if (!(await list).some((row) => row.resourceUri === uri)) continue;
      }
      if (io.resourceUri !== root) break;
      const bytes = await loadFile(io, uri, m.contentType);
      total += bytes.length;
      if (total > 192 * 1024 * 1024) break;
      link.crc = attachMedia(snapshot, m.id, bytes);
      link.size = bytes.length;
      link.uri = uri;
    } catch {
      /* Revoked or missing. Leave the external relationship intact. */
    }
  }
  return {
    links,
    bytes: links.some((link) => link.uri)
      ? packNative(snapshot)
      : clean
        ? decode(clean)
        : undefined,
  };
}
export async function connectMedia(
  io: CraftWorkspace,
  link: Link,
  item: Item | null,
) {
  const root = io.resourceUri;
  const key = await keyFor(link);
  if (item) await loadFile(io, item.resourceUri, link.type);
  if (io.resourceUri !== root)
    throw new Error("Reopen the presentation to connect media.");
  await io.remember(key, item ? { uri: item.resourceUri } : null);
}

// PPTX serializes a link with cached bytes as an embedded item. Remove
// only unmodified cache entries and use the actual engine to write Office.
export async function saveLinked(
  page: CraftPage,
  links: Link[],
  format: string,
  active: () => boolean,
) {
  const snapshot = await readNative(decode(await serialize(page, "deckcraft")));
  for (const link of links) {
    if (!link.uri) continue;
    const item = snapshot.media.find((m) => m.id === link.id);
    if (!item || item.link !== link.target) continue;
    const entry = snapshot.entries.get(`media/${link.id}`);
    if (entry?.crc !== link.crc || entry?.size !== link.size)
      throw new Error("Linked media changed during save.");
    snapshot.entries.delete(`media/${link.id}`);
  }
  const data = encode(packNative(snapshot));
  if (format === "deckcraft") return data;
  if (!active()) throw new Error("The presentation changed during save.");
  // Guard the temporary conversion window. Never close an unrelated deck.
  const result = await page.execute("file.openBytes", {
    name: "Linked.deckcraft",
    data,
  });
  const opened = z.object({
    document: z.literal(1),
    damagedMedia: z.array(z.unknown()).length(0),
    lostSlides: z.array(z.unknown()).length(0),
    importWarnings: z.array(z.unknown()).length(0),
  });
  const temporary = async () => {
    if (!active()) return false;
    const screen = z
      .object({ documents: z.array(z.object({ path: z.string().nullable() })) })
      .parse(await page.uiInspect({}));
    const doc = z
      .object({
        path: z.string().nullable(),
        title: z.string(),
        dirty: z.boolean(),
      })
      .parse(await page.docInspect({}));
    return (
      active() &&
      screen.documents.length === 2 &&
      screen.documents[1]?.path === null &&
      doc.path === null &&
      !doc.dirty &&
      (doc.title === "Linked" || doc.title === "Linked (Repaired)")
    );
  };
  try {
    opened.parse(result);
    if (!(await temporary()))
      throw new Error("The presentation changed during save.");
    return await serialize(page, format);
  } finally {
    if (await temporary()) await page.execute("file.close", {});
  }
}
