import type {
  CraftAdapter,
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

export type ProjectHost = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
export const imageTypes = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "tif",
  "tiff",
  "bmp",
] as const;
const extension = z.enum(imageTypes);
const uri = z
  .string()
  .max(4096)
  .regex(/^ws-file:\/\/[^/?#@]+\/[^?#]+$/);
const file = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  projectName: z.string(),
  kind: z.literal("file"),
  source: z.enum(["remote", "local"]),
  resourceUri: uri,
});
export type ProjectImage = z.infer<typeof file>;
const list = z.object({ items: z.array(z.unknown()) });

export async function listImages(
  host: ProjectHost,
  type: string,
  root: string | undefined,
): Promise<ProjectImage[]> {
  if (!root?.startsWith("ws-file://"))
    throw Error("Open a project drawing first.");
  const project = new URL(root).host;
  const response = await host.request("work-system/command", {
    name: "customFile.list",
    input: { extension: extension.parse(type), kind: "file" },
  });
  return list.parse(response).items.flatMap((raw) => {
    const row = file.safeParse(raw);
    if (!row.success) return [];
    const { name, path, resourceUri } = row.data;
    try {
      const candidate = new URL(resourceUri);
      if (
        resourceUri === root ||
        candidate.host !== project ||
        decodeURIComponent(candidate.pathname.slice(1)) !== path
      )
        return [];
    } catch {
      return [];
    }
    if (
      path.split("/").at(-1) !== name ||
      !name.toLowerCase().endsWith(`.${type}`)
    )
      return [];
    return [row.data];
  });
}

const index = z.number().int().nonnegative();
const reference = z.object({
  id: index,
  uri,
  type: extension,
  source: file.shape.source,
  key: z.string().min(1).max(160),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ImageReference = z.infer<typeof reference>;
const stored = z.array(reference).max(64);
const storageKey = "vectorcraft.images.v1";
const node = z.object({
  id: index,
  kind: z.object({
    type: z.literal("image"),
    key: reference.shape.key,
    link: z.null().nullish(),
  }),
});
const status = z.object({
  uid: index,
  revision: index,
  dirty: z.boolean(),
  selection: z.array(index),
});
const frame = z.object({
  dialogs: z.array(z.unknown()),
  fileDialog: z.unknown(),
  documents: z.array(z.unknown()),
  placing: z.array(z.unknown()),
  opening: z.array(z.unknown()),
});
const cleanResult = z.object({ warnings: z.array(z.string()).optional() });
const placed = cleanResult.extend({
  ids: z.tuple([index]),
  linked: z.literal(false),
});
const replaced = cleanResult.extend({ replaced: z.tuple([index]) });

function encode(bytes: Uint8Array) {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 32768)
    raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(raw);
}

async function read(workspace: CraftWorkspace, item: ProjectImage) {
  const file = await workspace.projectFile(item.resourceUri);
  if (!file.size) throw Error("This project image is empty.");
  const data = await file.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return {
    bytes: new Uint8Array(data),
    digest: Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join(""),
  };
}

// WebAssembly cannot follow native paths. Store only the authorized project
// reference. VectorCraft owns an embedded snapshot, with one undoable update
// when the source changes. A replaced, unlinked or deleted object is left alone.
export class ProjectImages {
  links: ImageReference[] = [];
  private loaded = false;
  busy = false;
  constructor(
    private readonly page: CraftPage,
    private readonly host: ProjectHost,
    private readonly workspace: CraftWorkspace,
    private readonly uid: number,
    private readonly writable: () => boolean,
  ) {}
  private check() {
    if (!this.writable()) throw Error("This drawing is no longer editable.");
  }
  private async current() {
    this.check();
    const [summary, ui] = await Promise.all([
      this.page.docInspect({ limit: 0 }),
      this.page.uiInspect({}),
    ]);
    const doc = status.parse(summary),
      view = frame.parse(ui);
    this.check();
    if (
      doc.uid !== this.uid ||
      view.documents.length !== 1 ||
      view.dialogs.length ||
      view.fileDialog != null ||
      view.placing.length ||
      view.opening.length
    )
      throw Error("Finish the active drawing operation first.");
    return doc;
  }
  private async objectKey(id: number) {
    const { links } = z
      .object({
        links: z.array(
          z.object({ id: index, linked: z.boolean(), status: z.string() }),
        ),
      })
      .parse(await this.page.execute("links.list", {}));
    if (!links.some((l) => l.id === id && !l.linked && l.status === "embedded"))
      throw Error("Select one embedded image first.");
    const drawing = node.parse(
      await this.page.execute("document.node", { id }),
    );
    if (drawing.id !== id) throw Error("The image changed.");
    return drawing.kind.key;
  }
  private async store(records: ImageReference[]) {
    this.check();
    await this.workspace.remember(storageKey, stored.parse(records));
    this.links = records;
  }
  private async task<T>(operation: () => Promise<T>) {
    if (this.busy) throw Error("Project images are updating.");
    this.check();
    this.busy = true;
    try {
      if (!this.loaded) {
        const data = await this.workspace.recall(storageKey);
        this.check();
        this.links = stored.parse(data ?? []);
        this.loaded = true;
      }
      return await operation();
    } finally {
      this.busy = false;
    }
  }
  async load() {
    await this.task(async () => {});
  }
  async unlink(id: number) {
    await this.task(() =>
      this.store(this.links.filter((row) => row.id !== id)),
    );
  }
  private async apply(
    item: ProjectImage,
    type: ImageReference["type"],
    id?: number,
    expected?: ImageReference,
    revision?: number,
  ) {
    const doc = await this.current();
    if (revision !== undefined && doc.revision !== revision)
      throw Error("The drawing changed. Try again.");
    if (id !== undefined) {
      const key = await this.objectKey(id);
      if (expected && key !== expected.key)
        throw Error("The embedded image was changed separately.");
    }
    const { bytes, digest } = await read(this.workspace, item);
    this.check();
    if (expected?.digest === digest) return;
    const input = { name: item.name, dataBase64: encode(bytes), link: false };
    const info = cleanResult
      .extend({
        format: z.string(),
        pixelWidth: index.positive(),
        pixelHeight: index.positive(),
      })
      .parse(await this.page.execute("file.place.info", input));
    const format = type === "jpeg" ? "jpg" : type === "tif" ? "tiff" : type;
    if (info.format !== format || info.warnings?.length)
      throw Error("The image cannot be placed without conversion.");
    if (
      id !== undefined &&
      expected &&
      (await this.objectKey(id)) !== expected.key
    )
      throw Error("The embedded image was changed separately.");
    const latest = await this.current();
    if (
      id !== undefined &&
      !expected &&
      (latest.selection.length !== 1 || latest.selection[0] !== id)
    )
      throw Error("The selection changed.");
    if (latest.revision !== doc.revision || latest.dirty !== doc.dirty)
      throw Error("The drawing changed. Try again.");
    let object: number;
    if (id === undefined) {
      const res = placed.parse(await this.page.execute("file.place", input));
      object = res.ids[0];
    } else {
      const res = replaced.parse(
        await this.page.execute("links.replaceEmbedded", {
          ids: [id],
          dataBase64: input.dataBase64,
        }),
      );
      object = res.replaced[0];
      if (id !== object) throw Error("The image changed.");
    }
    this.check();
    const key = await this.objectKey(object);
    const record = reference.parse({
      id: object,
      uri: item.resourceUri,
      type,
      source: item.source,
      key,
      digest,
    });
    await this.store([
      ...this.links.filter((row) => row.id !== object),
      record,
    ]).catch(() => {
      throw Error(
        "The image was embedded, but its project link could not be saved.",
      );
    });
    return { object, revision: (await this.current()).revision };
  }
  async link(item: ProjectImage, replace: boolean) {
    return this.task(async () => {
      const type = extension.parse(item.name.split(".").at(-1)?.toLowerCase());
      const current = await this.current();
      const selected = replace ? current.selection : [];
      if (replace && selected.length !== 1)
        throw Error("Select one embedded image first.");
      if (
        this.links.length >= 64 &&
        !this.links.some((l) => l.id === selected[0])
      )
        throw Error("Unlink an image first.");
      const approved = await listImages(
        this.host,
        type,
        this.workspace.resourceUri,
      );
      const entry = approved.find(
        (row) =>
          row.resourceUri === item.resourceUri && row.source === item.source,
      );
      if (!entry) throw Error("That image is no longer available.");
      if (replace && (await this.current()).selection[0] !== selected[0])
        throw Error("The selection changed.");
      return this.apply(entry, type, selected[0], undefined, current.revision);
    });
  }
  async refresh(automatic = false) {
    return this.task(async () => {
      if (!this.links.length) return 0;
      const before = await this.current();
      if (before.dirty && automatic) return 0;
      if (before.dirty)
        throw Error("Save the drawing before refreshing project images.");
      const catalogs = new Map<string, Promise<ProjectImage[]>>();
      let failures = 0,
        updated = 0,
        revision = before.revision;
      for (const ref of this.links) {
        this.check();
        try {
          let files = catalogs.get(ref.type);
          if (!files) {
            files = listImages(this.host, ref.type, this.workspace.resourceUri);
            catalogs.set(ref.type, files);
          }
          const item = (await files).find(
            (row) => row.resourceUri === ref.uri && row.source === ref.source,
          );
          if (!item) {
            failures++;
            continue;
          }
          const applied = await this.apply(
            item,
            ref.type,
            ref.id,
            ref,
            revision,
          );
          if (applied) {
            updated++;
            revision = applied.revision;
          }
        } catch {
          failures++;
        }
      }
      if (failures)
        throw Error(
          "Some project images could not be refreshed. Check their links and access.",
        );
      return updated;
    });
  }
}
