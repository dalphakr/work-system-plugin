import type {
  CraftAdapter,
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { importFootage, mediaExtensions, mediaType } from "./formats.ts";
import { mediaPaths } from "./media-paths.ts";

type Host = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
type Table = {
  workerFile(path: string, bytes: Uint8Array): void;
  removeStored(path: string): boolean;
};
const file = z.object({
  kind: z.literal("file"),
  name: z.string().min(1),
  path: z.string().min(1),
  projectName: z.string(),
  source: z.enum(["local", "remote"]),
  resourceUri: z.string(),
});
export type MediaFile = z.infer<typeof file>;
const listing = z.object({ items: z.array(file) });
const remembered = z.array(z.object({ path: z.string(), uri: z.string() }));
const storeKey = "footage-links-v1";
const context = z.object({
  path: z.string().nullable(),
  activeComp: z.number().nullable(),
});

function parseUri(uri: string | undefined) {
  const match = /^ws-file:\/\/([A-Za-z0-9_-]+)\/([^?#]+)$/.exec(uri ?? "");
  if (!match?.[1] || !match[2]) return null;
  try {
    const parts = match[2].split("/").map(decodeURIComponent);
    if (
      parts.some((s) => !s || s === "." || s === ".." || /[\\/\p{Cc}]/u.test(s))
    )
      return null;
    return { project: match[1], parts };
  } catch {
    return null;
  }
}

// The Work System link identifies the outer folder. The editor and CLI
// interpret references relative to its project.ecproj member.
function projectFolder(parts: string[]) {
  return /\.motion$/i.test(parts.at(-1) ?? "")
    ? parts.slice()
    : parts.slice(0, -1);
}

// Only resolve project-relative paths inside the current project. Never
// search other projects, infer a link by basename or follow a document URL.
export function relativeUri(uri: string, reference: string) {
  const source = parseUri(uri);
  if (!source || !mediaType(reference) || /^[\\/]|[:\\\p{Cc}]/u.test(reference))
    return null;
  const parts = projectFolder(source.parts);
  for (const part of reference.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.pop()) return null;
    } else parts.push(part);
  }
  return `ws-file://${source.project}/${parts.map(encodeURIComponent).join("/")}`;
}

export function storedPath(source: string, uri: string) {
  const doc = parseUri(source),
    asset = parseUri(uri);
  if (!doc || !asset) throw Error("This project file is unavailable.");
  if (doc.project !== asset.project)
    throw Error("Choose a file from this project.");
  const folder = projectFolder(doc.parts);
  while (folder.length && folder[0] === asset.parts[0]) {
    folder.shift();
    asset.parts.shift();
  }
  return [...folder.map(() => ".."), ...asset.parts].join("/");
}

export async function available(
  host: Host,
  extension: string,
  source: string | undefined,
) {
  if (!mediaExtensions.includes(extension))
    throw Error("Choose a supported media format.");
  const rows = listing.parse(
    await host.request("work-system/command", {
      name: "customFile.list",
      input: { kind: "file", extension },
    }),
  ).items;
  return rows.filter((row) => {
    const asset = parseUri(row.resourceUri);
    return (
      asset &&
      asset.project === parseUri(source)?.project &&
      asset.parts.join("/") === row.path &&
      asset.parts.at(-1) === row.name &&
      mediaType(row.path) === extension
    );
  });
}

export class ProjectMedia {
  private readonly aliases = new Map<string, string>();
  private readonly original = new Map<string, string>();
  private readonly links = new Map<string, string>();
  private readonly source: string;
  private readonly space: CraftWorkspace;
  private readonly table: Table;
  private readonly host: Host;
  private readonly page: CraftPage;
  private readonly prefix = `/.ws-media-${crypto.randomUUID().slice(0, 12)}/`;
  private closed = false;
  readonly missing = new Set<string>();
  constructor(
    space: CraftWorkspace,
    host: Host,
    table: Table,
    page: CraftPage,
  ) {
    this.source = space.resourceUri ?? "";
    this.space = space;
    this.table = table;
    this.host = host;
    this.page = page;
  }
  private check() {
    if (this.closed || this.space.resourceUri !== this.source)
      throw Error("The linked file changed.");
  }
  private alias(path: string) {
    const existing = this.aliases.get(path);
    if (existing) return existing;
    const name = path.split(/[\\/]/).at(-1);
    if (!name || !mediaType(name) || /[\p{Cc}]/u.test(name)) return path;
    const alias = `${this.prefix}${this.aliases.size}/${name}`;
    this.aliases.set(path, alias);
    this.original.set(alias, path);
    return alias;
  }
  private async read(row: MediaFile) {
    this.check();
    const file = await this.space.projectFile(row.resourceUri);
    if (!file.size) throw Error("The project media file is empty.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    this.check();
    return bytes;
  }
  private async restoreOne(
    reference: string,
    alias: string,
    lists: Map<string, Promise<MediaFile[]>>,
  ) {
    const uri =
      this.links.get(reference) ?? relativeUri(this.source, reference);
    const extension = mediaType(reference);
    if (!uri || !extension) return false;
    const items =
      lists.get(extension) ?? available(this.host, extension, this.source);
    lists.set(extension, items);
    const row = (await items).find((row) => row.resourceUri === uri);
    if (!row) return false;
    const data = await this.read(row);
    this.table.workerFile(alias, data);
    return true;
  }
  prepare(bytes: Uint8Array) {
    return mediaPaths(bytes, (path) => this.alias(path));
  }
  // The engine must accept the document before we request any linked bytes.
  private async load() {
    const saved = remembered.safeParse(
      await this.space.recall(storeKey).catch(() => null),
    );
    this.check();
    for (const record of saved.data ?? []) {
      if (
        this.aliases.has(record.path) &&
        parseUri(record.uri)?.project === parseUri(this.source)?.project &&
        storedPath(this.source, record.uri) === record.path
      )
        this.links.set(record.path, record.uri);
    }

    const lists = new Map<string, Promise<MediaFile[]>>();
    for (const [reference, alias] of this.aliases) {
      this.check();
      if (!(await this.restoreOne(reference, alias, lists).catch(() => false)))
        this.missing.add(reference);
    }
    this.check();
    if (this.missing.size)
      this.space.notice(
        this.missing.size === 1
          ? "One linked file is unavailable. Check its path and your access."
          : `${this.missing.size} linked files are unavailable. Check their paths and your access.`,
      );
  }
  // file.open resets EffectCraft's media registrations. Load the granted
  // bytes through its importer *after* open, then undo only the transient
  // Import step. The importer keeps the decoders. footage.check updates
  // the original items in place, preserving IDs, effects, proxies and timing.
  async hydrate(path: string) {
    if (!this.aliases.size) return false;
    await this.load();
    const paths = Array.from(this.aliases.entries())
      .filter(([reference]) => !this.missing.has(reference))
      .map(([, alias]) => alias);
    if (!paths.length) return false;
    const state = z.object({ path: z.string(), undo: z.array(z.string()) });
    const fresh = state.parse(await this.page.docInspect());
    this.check();
    if (fresh.path !== path || fresh.undo.length)
      throw Error("The project changed during media preparation.");
    const imported = z
      .object({ items: z.array(z.number()), errors: z.array(z.string()) })
      .parse(
        await this.page.execute("file.import", { paths, sequence: false }),
      );
    if (imported.errors.length)
      this.space.notice(
        "Some linked files could not be decoded. Check their formats in Project media.",
      );
    if (!imported.items.length) return false;
    const staged = state.parse(await this.page.docInspect());
    this.check();
    if (
      staged.path !== path ||
      staged.undo.length !== 1 ||
      staged.undo[0] !== "Import"
    )
      throw Error("Could not verify the media import history.");
    await this.page.execute("edit.undo");
    await this.page.execute("edit.purgeUndo");
    await this.page.execute("footage.check", { wait: true });
    this.check();
    return true;
  }

  // A native project copy made from a read-only media input should refer
  // to its sibling file, never to the browser's absolute virtual path.
  registerSource(path: string, name: string) {
    this.original.set(path, name);
  }
  originalPaths(bytes: Uint8Array) {
    if (!this.original.size) return bytes;
    return mediaPaths(bytes, (path) => this.original.get(path) ?? path);
  }
  async add(
    row: MediaFile,
    replaceItem: number | undefined,
    allowed: () => boolean,
  ) {
    const data = await this.read(row);
    const reference = storedPath(this.source, row.resourceUri);
    const alias = this.alias(reference);
    const doc = context.parse(await this.page.docInspect());
    this.check();
    if (!allowed() || doc.path !== `/${parseUri(this.source)?.parts.at(-1)}`)
      throw Error("The file is no longer editable.");
    // Remember the URI only. Access and content are checked again on every open.
    const links = new Map(this.links);
    links.set(reference, row.resourceUri);
    try {
      await this.space.remember(
        storeKey,
        Array.from(links, ([path, uri]) => ({ path, uri })),
      );
    } catch {
      // Relative references in the native file are sufficient on a new
      // device and when optional per-member storage is unavailable.
      this.space.notice(
        "Could not remember the link on this device. The project will use its relative path.",
      );
    }
    this.check();
    if (!allowed()) throw Error("The file is no longer editable.");
    this.table.workerFile(alias, data);
    if (replaceItem !== undefined)
      await this.page.execute("file.replaceFootage", {
        item: replaceItem,
        path: alias,
      });
    else
      await importFootage(
        this.page,
        [alias],
        doc.activeComp === null ? { newComp: true } : { addToComp: true },
      );
    this.links.set(reference, row.resourceUri);
    this.missing.delete(reference);
  }
  close() {
    this.closed = true;
    for (const alias of this.original.keys()) this.table.removeStored(alias);
  }
}

export function connectMedia(
  space: CraftWorkspace | undefined,
  host: Host | undefined,
  table: Table,
  page: CraftPage,
) {
  if (!host || !space || !parseUri(space.resourceUri)) return;
  return new ProjectMedia(space, host, table, page);
}
