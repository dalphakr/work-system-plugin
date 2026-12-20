import type {
  CraftAdapter,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

export type ProjectHost = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
export type Output = "pcraft" | "png" | "jpg";
export const images = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "psd",
  "psb",
  "tif",
  "tiff",
  "bmp",
  "gif",
  "svg",
  "heic",
  "heif",
  "ora",
  "qoi",
  "exr",
  "tga",
  "ico",
  "pcraft",
];

const row = z.object({
  resourceUri: z.string().startsWith("ws-file://"),
  name: z.string().min(1),
  path: z.string().min(1),
  kind: z.literal("file"),
  source: z.enum(["remote", "local"]),
  projectName: z.string(),
});
export type ProjectImage = z.output<typeof row>;
const recent = z.object({
  uri: row.shape.resourceUri,
  ext: z.string(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  blob: z.string().regex(/^[0-9a-f]{64}$/),
});
export type Recent = z.output<typeof recent>;
export type Reference = { item: ProjectImage; changed: boolean };
export type Picked = { file: File; uri: string; ext: string; digest: string };
const key = "photocraft.references";
export const extension = (name: string) =>
  name.slice(name.lastIndexOf(".") + 1).toLowerCase();

function inProject(uri: string, root?: string) {
  if (!root || uri === root) return false;
  try {
    const file = new URL(uri),
      project = new URL(root);
    return (
      file.protocol === "ws-file:" &&
      project.protocol === file.protocol &&
      !!project.host &&
      file.host === project.host
    );
  } catch {
    return false;
  }
}

export async function listImages(
  host: ProjectHost,
  ext: string,
  exclude?: string,
) {
  if (!images.includes(ext)) throw new Error("Unsupported image format.");
  const result = await host.request("work-system/command", {
    name: "customFile.list",
    input: { kind: "file", extension: ext },
  });
  return z
    .object({ items: z.array(row) })
    .parse(result)
    .items.filter(
      (item) =>
        inProject(item.resourceUri, exclude) &&
        item.path.split("/").at(-1) === item.name &&
        extension(item.name) === ext,
    );
}

export async function readImage(
  workspace: CraftWorkspace,
  item: ProjectImage,
): Promise<Picked> {
  const uri = item.resourceUri;
  if (!inProject(uri, workspace.resourceUri))
    throw new Error("Choose an image from this project.");
  const file = await workspace.projectFile(uri);
  if (!file.size || file.name !== item.name || uri === workspace.resourceUri)
    throw new Error("The selected project image is unavailable.");
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const digest = Array.from(new Uint8Array(hash), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  return { file, uri, ext: extension(item.name), digest };
}

export type Embedded = { id: number; name: string; blob: string };

export function placedSource(
  previous: Embedded[],
  current: Embedded[],
  picked: Picked,
) {
  // Associate only the actual Smart Object created or changed by this operation.
  const added = current.filter(
    (layer) =>
      layer.name === picked.file.name &&
      !previous.some((old) => old.id === layer.id && old.blob === layer.blob),
  );
  if (added.length !== 1 || !added[0]) return null;
  return {
    uri: picked.uri,
    ext: picked.ext,
    digest: picked.digest,
    blob: added[0].blob,
  };
}

export async function recallImages(
  workspace: CraftWorkspace,
  host: ProjectHost,
  embedded: Embedded[],
) {
  const data = await workspace.recall(key);
  const records = recent.array().max(5).safeParse(data);
  const links = records.success
    ? records.data.filter((r) =>
        embedded.some((layer) => layer.blob === r.blob),
      )
    : [];
  const accessible: Reference[] = [];
  const lists = new Map<string, ProjectImage[]>();
  for (const link of links) {
    try {
      const items =
        lists.get(link.ext) ??
        (await listImages(host, link.ext, workspace.resourceUri));
      lists.set(link.ext, items);
      const item = items.find((item) => item.resourceUri === link.uri);
      if (!item) continue;
      const latest = await readImage(workspace, item);
      accessible.push({ item, changed: latest.digest !== link.digest });
    } catch {
      // A stale URI, permission loss or unavailable source must not restore
      // a project file from its previous contents or expose its old label.
    }
  }
  return { links, accessible };
}

export function rememberImage(
  workspace: CraftWorkspace,
  records: Recent[],
  record: Recent,
) {
  const next = [
    record,
    ...records.filter((link) => link.uri !== record.uri),
  ].slice(0, 5);
  return { next, write: workspace.remember(key, next) };
}

export function outputName(name: string, format: Output) {
  const base = name.replace(/\.[^.]+$/, "") || "Image";
  return `${base} copy.${format}`;
}

export async function jpeg(png: Blob) {
  const image = await createImageBitmap(png);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("JPEG rendering is unavailable.");
    context.fillStyle = "white";
    context.fillRect(0, 0, image.width, image.height);
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => {
          if (blob?.type === "image/jpeg") resolve(blob);
          else reject(new Error("JPEG encoding failed."));
        },
        "image/jpeg",
        0.92,
      ),
    );
  } finally {
    image.close();
  }
}

// The WebShell and the document window both consume the same egui drop.
// Only the first reader may create a layer. The second reader is optional.
export class PlacementFile extends File {
  private used = false;
  override async arrayBuffer() {
    if (this.used) throw new Error("Project image already delivered.");
    this.used = true;
    return super.arrayBuffer();
  }
}
