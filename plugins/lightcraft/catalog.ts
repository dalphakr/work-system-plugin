import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { notice } from "./output.ts";
import {
  available,
  type ListedPhoto,
  type PhotoHost,
  projectBytes,
} from "./project-photos.ts";
import { changedSettings, type Settings } from "./recipes.ts";
import type { Photo } from "./session.ts";

const key = "lightcraft.library";
const link = z.object({
  uri: z.string().regex(/^ws-file:\/\/[a-zA-Z0-9_-]+\/[^?#]+$/),
  source: z.enum(["local", "remote"]),
  projectId: z.string().optional(),
});
const attributes = z.object({
  rating: z.number().int().min(0).max(5),
  flag: z.enum(["pick", "reject", "none"]),
  label: z.string().nullable(),
});
// Only persist edits to user-facing text. Never snapshot embedded camera,
// identity or location metadata from the original.
const metadata = z.object({
  title: z.string(),
  caption: z.string(),
  keywords: z.array(z.string()),
});
const stored = z.object({
  metadata: metadata.partial().optional(),
  link: link.nullable(),
  hash: z.string().regex(/^[0-9a-f]{32}$/),
  adjustments: z.record(z.string(), z.json()),
  attributes,
  albums: z.array(z.array(z.string())),
});
type Entry = z.infer<typeof stored>;
type Link = z.infer<typeof link>;
const catalog = z.object({
  version: z.literal(1),
  photos: z.array(stored),
  bindings: z.array(z.object({ preset: z.string(), uri: link.shape.uri })),
  selected: z.string().optional(),
  active: z.string().optional(),
});
type Catalog = z.infer<typeof catalog>;
const inspected = attributes.extend({
  meta: metadata,
  albums: z.array(z.number()),
  deleted: z.boolean(),
  content_hash: z.string(),
});
const album = z.object({
  id: z.number(),
  name: z.string(),
  folder: z.boolean(),
  smart: z.boolean().optional(),
  children: z.array(z.unknown()),
});

function paths(
  rows: unknown,
  prefix: string[] = [],
  result = new Map<number, string[]>(),
) {
  for (const item of z.array(album).parse(rows)) {
    const path = [...prefix, item.name];
    if (item.folder) paths(item.children, path, result);
    else if (!item.smart) result.set(item.id, path);
  }
  return result;
}

export function projectLink(item: ListedPhoto): Link {
  return link.parse({
    uri: item.resourceUri,
    source: item.source,
    projectId: item.projectId,
  });
}

// A remembered path only suggests a candidate. Re-list it in the current
// permissions and require the same project and source before re-reading.
export async function resolvePhoto(
  host: PhotoHost,
  saved: Link,
  types: readonly string[],
) {
  const target = link.parse(saved);
  const extension = target.uri.split(".").pop()?.toLowerCase();
  if (!extension || !types.includes(extension)) return;
  const rows = await available(host, extension);
  return rows.find(
    (row) =>
      row.resourceUri === target.uri &&
      row.source === target.source &&
      row.projectId === target.projectId,
  );
}

export function photoHash(photo: Photo) {
  const hash = photo.path?.split("/")[1];
  return stored.shape.hash.parse(hash);
}

export function checkedCatalog(value: unknown) {
  const parsed = catalog.parse(value);
  const text = JSON.stringify(parsed, (field, value: unknown) => {
    // Embedded AI segmentation grids are encoded binary data. The source
    // recipe may contain them; host preferences must never carry them.
    if (
      field === "data" ||
      field === "seg" ||
      field === "base64" ||
      field === "bytes" ||
      (typeof value === "number" &&
        Number.isInteger(value) &&
        !Number.isSafeInteger(value))
    )
      throw new Error(
        "This adjustment cannot be stored locally. Export the image instead.",
      );
    return value;
  });
  if (
    new TextEncoder().encode(JSON.stringify({ [key]: text })).length >
    512 * 1024
  )
    throw new Error(
      "The local library exceeds 512 KiB. Export your edits before closing.",
    );
  return { parsed, text };
}

type Member = {
  link: Link | null;
  hash: string;
  initial: Settings;
  meta: z.infer<typeof metadata>;
};
type Import = (name: string, bytes: Uint8Array) => Promise<Photo>;
const fresh = (): Catalog => ({ version: 1, photos: [], bindings: [] });

/** Host-scoped, metadata-only catalog. No browser filesystem, file grants,
 * temporary imports, virtual copies or original bytes are stored here. */
export class CatalogState {
  private saved = fresh();
  private last = "";
  private readonly members = new Map<number, Member>();
  private readonly offline = new Set<Entry>();
  private readonly folders = new Map<string, number>();
  private writing = Promise.resolve();
  private failed = false;
  private readonly documentUri: string | undefined;
  private disposed = false;
  private sharedRoot = false;
  get hasLocalDevelop() {
    return this.saved.photos.some(
      (item) => !item.link && Object.keys(item.adjustments).length > 0,
    );
  }

  constructor(
    private readonly page: CraftPage,
    private readonly io: CraftWorkspace,
  ) {
    this.documentUri = io.resourceUri;
  }

  dispose() {
    this.disposed = true;
  }

  private current() {
    return !this.disposed && this.io.resourceUri === this.documentUri;
  }

  get linkedIds() {
    return [...this.members.keys()];
  }

  get selected() {
    return this.saved.selected;
  }
  get active() {
    return this.saved.active ? this.find(this.saved.active) : undefined;
  }

  find(uri: string) {
    for (const [id, item] of this.members)
      if (item.link?.uri === uri) return id;
  }
  reference(preset: string) {
    const uri = this.saved.bindings.find(
      (binding) => binding.preset === preset,
    )?.uri;
    return uri ? this.find(uri) : undefined;
  }
  bind(preset: string, uri: string) {
    this.saved.bindings = this.saved.bindings.filter(
      (row) => row.preset !== preset,
    );
    this.saved.bindings.push({ preset, uri });
  }

  async load() {
    try {
      const raw = await this.io.recall(key);
      if (raw == null) return;
      const { parsed, text } = checkedCatalog(raw);
      this.saved = parsed;
      this.last = text;
    } catch {
      this.failed = true;
      notice(
        "Couldn't load your local catalog. Changes in this session won't replace it.",
      );
    }
  }

  async attach(photo: Photo, source: Link | null, previous?: Entry) {
    const hash = photoHash(photo);
    const id = photo.id;
    const [develop, raw] = await Promise.all([
      this.page.execute("develop.get", { id }),
      this.page.execute("photo.inspect", { id }),
    ]);
    const initial = z.record(z.string(), z.json()).parse(develop);
    const { meta, content_hash } = inspected.parse(raw);
    if (content_hash !== hash) throw new Error("The selected photo changed.");
    if (previous && previous.hash === hash) {
      await this.restore(id, previous);
    } else if (previous) {
      notice(
        "The photo has changed. Adjustments from the previous original were skipped.",
      );
    }
    this.members.set(id, { link: source, hash, initial, meta });
    for (const entry of this.offline)
      if (entry.link?.uri === source?.uri) this.offline.delete(entry);
  }

  async reconnect(
    host: PhotoHost,
    types: readonly string[],
    root: Photo | undefined,
    importFile: Import,
    sharedRoot = false,
  ) {
    this.sharedRoot = sharedRoot;
    if (root)
      await this.attach(
        root,
        null,
        this.saved.photos.find((item) => !item.link),
      );
    for (const entry of this.saved.photos) {
      if (!entry.link) continue;
      try {
        const item = await resolvePhoto(host, entry.link, types);
        if (!item) throw new Error("Reference is unavailable.");
        const photo = await importFile(
          item.name,
          await projectBytes(host, item),
        );
        await this.attach(photo, entry.link, entry);
      } catch {
        this.offline.add(entry);
      }
    }
    if (this.offline.size)
      notice(
        "Some reference photos couldn't be reopened. Check access or choose another photo.",
      );
  }

  private async restore(id: number, entry: Entry) {
    const run = (cmd: string, params: object) =>
      this.page.execute(cmd, { ids: [id], ...params });
    const { rating, flag, label } = entry.attributes;
    await this.page.execute("library.select", { ids: [id], active: id });
    if (
      (!this.sharedRoot || entry.link) &&
      Object.keys(entry.adjustments).length
    )
      await this.page.execute("develop.merge", {
        settings: entry.adjustments,
        label: "Restore adjustments",
      });
    await Promise.all([
      run("photo.rate", { rating }),
      run("photo.flag", { flag }),
      run("photo.label", { label }),
    ]);
    if (entry.metadata) await run("photo.setMeta", entry.metadata);
    for (const path of entry.albums) {
      let parent: number | undefined;
      for (const [i, name] of path.entries()) {
        const folder = i < path.length - 1;
        const code = JSON.stringify([parent, name, folder]);
        let albumId = this.folders.get(code);
        if (albumId === undefined) {
          const created = await this.page.execute("album.create", {
            name,
            parent,
            folder,
          });
          albumId = z.object({ id: z.number() }).parse(created).id;
          this.folders.set(code, albumId);
        }
        parent = albumId;
      }
      if (parent !== undefined) await run("album.addPhotos", { id: parent });
    }
  }

  async persist(selected: string | undefined) {
    if (this.failed || !this.current()) return false;
    const pending = this.writing.then(async () => {
      if (!this.current()) return;
      const [listing, albums, library] = await Promise.all([
        this.page.execute("catalog.query", { filter: {}, limit: 100000 }),
        this.page.execute("albums.list"),
        this.page.docInspect(),
      ]);
      const ids = new Set(
        z
          .object({ photos: z.array(z.object({ id: z.number() })) })
          .parse(listing)
          .photos.map((p) => p.id),
      );
      const current = z
        .object({ selection: z.object({ active: z.number().nullable() }) })
        .parse(library).selection.active;
      const names = paths(albums);
      const snapshots = await Promise.all(
        [...this.members]
          .filter(([id]) => ids.has(id))
          .map(async ([id, member]) => {
            const [raw, develop] = await Promise.all([
              this.page.execute("photo.inspect", { id }),
              this.page.execute("develop.get", { id }),
            ]);
            const photo = inspected.parse(raw);
            if (photo.deleted || photo.content_hash !== member.hash)
              throw new Error("The selected photo changed.");
            const current = z.record(z.string(), z.json()).parse(develop);
            const delta = changedSettings({}, member.meta, photo.meta);
            return {
              metadata: Object.keys(delta).length ? delta : undefined,
              link: member.link,
              hash: member.hash,
              // A shared sidecar must not be shadowed by device edits, or
              // copy potentially private XMP data into preference storage.
              adjustments:
                this.sharedRoot && !member.link
                  ? (this.saved.photos.find(
                      (old) => !old.link && old.hash === member.hash,
                    )?.adjustments ?? {})
                  : changedSettings({}, member.initial, current),
              attributes: attributes.parse(photo),
              albums: photo.albums.flatMap((id) =>
                names.has(id) ? [names.get(id)] : [],
              ),
            };
          }),
      );
      const photos = [...snapshots, ...this.offline];
      const linked = new Set(photos.map((photo) => photo.link?.uri));
      const { parsed, text } = checkedCatalog({
        version: 1,
        photos,
        selected,
        active:
          current == null ? undefined : this.members.get(current)?.link?.uri,
        bindings: this.saved.bindings.filter((row) => linked.has(row.uri)),
      });
      if (text === this.last || !this.current()) return;
      await this.io.remember(key, parsed);
      this.last = text;
    });
    this.writing = pending.catch(() => {});
    try {
      await pending;
      return this.current();
    } catch (error) {
      if (!this.current()) return false;
      notice(
        error instanceof Error && /512 KiB|cannot be stored/.test(error.message)
          ? error.message
          : "Couldn't save local photo settings. Keep the tab open and try again.",
      );
      return false;
    }
  }
}
