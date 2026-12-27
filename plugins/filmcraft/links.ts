import type { CraftWorkspace } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

const key = "filmcraft-media-v1";
const resource = /^ws-file:\/\/([a-zA-Z0-9_-]+)\/([^?#]+)$/;
const link = z.object({
  uri: z.string().regex(resource),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  path: z.string().min(1),
  item: z.string().regex(/^\d+$/),
  role: z.enum(["media", "proxy"]),
  fingerprint: z.string().nullish(),
});
type Link = z.output<typeof link>;
type Pick = PickSource & { path: string };
export type PickSource = { uri: string; sha256: string };
const media = z.object({
  kind: z.object({
    Media: z.object({
      media: z.unknown(),
      proxy: z.unknown(),
      identity: z.object({ fingerprint: z.string() }).nullish(),
    }),
  }),
});
const file = z.object({ File: z.object({ path: z.string() }) });
const items = z.record(z.string(), z.unknown());
type Reference = Omit<Link, "uri" | "sha256">;

function parts(uri: string) {
  const match = resource.exec(uri);
  if (!match?.[1] || !match[2]) return;
  try {
    const path = match[2].split("/").map((s) => decodeURIComponent(s));
    if (
      path.some(
        (name) =>
          !name || name === "." || name === ".." || /[/\\\0]/.test(name),
      )
    )
      return;
    return { project: match[1], path };
  } catch {
    return;
  }
}

// Store normal relative paths so the engine and CLI can also find
// selected workspace media. Work System URIs stay in member-local metadata.
export function projectMember(uri: string) {
  return /\.video$/i.test(uri) ? `${uri}/timeline.fcproj` : uri;
}
export function relativePath(documentUri: string, mediaUri: string) {
  const document = parts(projectMember(documentUri));
  const source = parts(mediaUri);
  if (!document || !source || document.project !== source.project) return;
  const folder = document.path.slice(0, -1);
  let shared = 0;
  while (shared < folder.length && folder[shared] === source.path[shared])
    shared++;
  const path = [
    ...folder.slice(shared).map(() => ".."),
    ...source.path.slice(shared),
  ].join("/");
  if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path)) return;
  return path;
}

export function references(value: unknown) {
  const refs: Reference[] = [];
  const doc = z
    .object({
      project: z.object({ items }).optional(),
      items: items.optional(),
    })
    .parse(value);
  for (const [item, raw] of Object.entries(
    doc.project?.items ?? doc.items ?? {},
  )) {
    const m = media.safeParse(raw).data?.kind.Media;
    if (!m) continue;
    for (const role of ["media", "proxy"] as const) {
      const path = file.safeParse(m[role]).data?.File.path;
      if (path)
        refs.push({ item, role, path, fingerprint: m.identity?.fingerprint });
    }
  }
  return refs;
}

// Rewrite only the two serialized MediaRef::File variants. A full JSON
// stringify around the engine's output would round signed 64-bit times.
export function mapPaths(text: string, paths: ReadonlyMap<string, string>) {
  if (!paths.size) return text;
  const pattern =
    /("(?:media|proxy)"\s*:\s*\{\s*"File"\s*:\s*\{\s*"path"\s*:\s*)("(?:[^"\\]|\\.)*")/g;
  const used = new Set<string>();
  const changed = text.replace(
    pattern,
    (match, prefix: string, quoted: string) => {
      const path = JSON.parse(quoted);
      const target = paths.get(path);
      if (target === undefined) return match;
      used.add(path);
      return prefix + JSON.stringify(target);
    },
  );
  if (used.size !== paths.size)
    throw new Error("Couldn’t preserve a Video media path.");
  return changed;
}

export async function digest(blob: Blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}

export function notice(message: string) {
  if (window.workSystemCraft?.notice)
    return window.workSystemCraft.notice(message);
  const root = document.getElementById("craft-root");
  if (!root?.prepend) return;
  document.getElementById("filmcraft-notice")?.remove();
  const out = document.createElement("div");
  out.id = "filmcraft-notice";
  out.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = message;
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Dismiss";
  const timer = setTimeout(() => out.remove(), 8000);
  dismiss.onclick = () => {
    clearTimeout(timer);
    out.remove();
  };
  out.append(text, dismiss);
  root.prepend(out);
}

export async function verifiedFile(host: CraftWorkspace, source: PickSource) {
  const selected = await host.projectFile(source.uri);
  if ((await digest(selected)) !== source.sha256)
    throw new Error("Media changed.");
  return selected;
}

export class MediaLinks {
  private readonly files = new Map<string, Pick>();
  private previous: Link[] = [];

  constructor(
    private readonly host: CraftWorkspace | undefined,
    readonly uri = host?.resourceUri,
  ) {}

  picked(virtualPath: string, selected: PickSource) {
    if (!this.uri) return;
    const path = relativePath(this.uri, selected.uri);
    if (path) this.files.set(virtualPath, { ...selected, path });
  }

  linkedPath(virtual: string) {
    return this.files.get(virtual)?.path;
  }

  async original(virtual: string, path: string) {
    const row = this.files.get(virtual);
    if (
      !row ||
      !this.host ||
      this.uri !== this.host.resourceUri ||
      row.path !== path
    )
      throw new Error(
        "Choose the original with Import or Relink media before queuing it.",
      );
    return verifiedFile(this.host, row);
  }

  private async records() {
    if (!this.host?.recall || !this.uri || !resource.test(this.uri)) return [];
    const stored = await this.host.recall(key);
    return z.array(link).catch([]).parse(stored);
  }

  // Register media in the virtual file table before installing the one real
  // project. openProject then replaces the temporary import bin and history.
  async restore(text: string, api: Window["filmcraft"]) {
    const host = this.host;
    if (!host?.projectFile || !this.uri) return text;
    const refs = references(JSON.parse(text));
    if (!refs.length) return text;
    try {
      this.previous = await this.records();
    } catch {
      notice(
        "Couldn’t read the saved media links. Use Relink media to reconnect.",
      );
      return text;
    }
    const paths = new Map<string, string>();
    const seen = new Set<string>();
    let unavailable = 0;
    for (const row of this.previous) {
      if (seen.has(row.path) || relativePath(this.uri, row.uri) !== row.path)
        continue;
      const referenced = refs.some(
        (r) =>
          r.path === row.path &&
          r.item === row.item &&
          r.role === row.role &&
          r.fingerprint === row.fingerprint,
      );
      if (!referenced) continue;
      seen.add(row.path);
      try {
        const file = await verifiedFile(host, row);
        const imported = await api.importFiles([file]);
        const path = imported.paths[0];
        if (!path || imported.errors.length || !imported.items.length)
          throw new Error("Unsupported media.");
        this.picked(path, { uri: row.uri, sha256: row.sha256 });
        paths.set(row.path, path);
      } catch {
        unavailable++;
      }
    }
    if (unavailable)
      notice(
        "Linked media changed or is unavailable. Use Relink media to verify the source, or attach the proxy again.",
      );
    return mapPaths(text, paths);
  }

  has(uri: string) {
    return [...this.files.values()].some((row) => row.uri === uri);
  }

  async validate(api?: Window["filmcraft"]) {
    if (!this.host || !this.files.size) return;
    const active = new Set<string>();
    if (api) {
      const list = z
        .array(
          z.object({
            path: z.string().nullable(),
            proxy: z.object({ path: z.string() }).nullable(),
          }),
        )
        .parse(await api.execute("media.status", {}));
      for (const entry of list) {
        if (entry.path) active.add(entry.path);
        if (entry.proxy) active.add(entry.proxy.path);
      }
    }
    // A detached proxy or an unsuccessful replacement can still exist in the
    // engine's blob table. Only check files in the current project.
    const checked = new Map<string, string>();
    for (const [path, selected] of this.files) {
      if (api && !active.has(path)) continue;
      if (checked.get(selected.uri) === selected.sha256) continue;
      await verifiedFile(this.host, selected);
      checked.set(selected.uri, selected.sha256);
    }
  }

  // Preserve unresolvable references. A failed or canceled picker cannot
  // replace an existing mapping with a similarly named file.
  async capture(text: string, persist: boolean) {
    if (!this.files.size && !this.previous.length) return text;
    const refs = references(JSON.parse(text));
    const paths = new Map<string, string>();
    const records: Link[] = [];
    for (const ref of refs) {
      const selected = this.files.get(ref.path);
      if (selected) {
        paths.set(ref.path, selected.path);
        records.push(link.parse({ ...ref, ...selected }));
      } else {
        const previous = this.previous.find(
          (row) =>
            row.item === ref.item &&
            row.role === ref.role &&
            row.path === ref.path &&
            row.fingerprint === ref.fingerprint,
        );
        if (previous) records.push(previous);
      }
    }
    const mapped = mapPaths(text, paths);
    // A capture may still conflict in Work System. Keep prior bindings for
    // the saved revision and Undo, but never give them precedence over a
    // fresh selection. A remembered entry alone cannot authorize any read.
    const signatures = new Set(records.map((record) => JSON.stringify(record)));
    for (const previous of this.previous) {
      if (!signatures.has(JSON.stringify(previous))) records.push(previous);
    }
    if (
      persist &&
      this.host?.remember &&
      this.uri === this.host.resourceUri &&
      JSON.stringify(records) !== JSON.stringify(this.previous)
    ) {
      try {
        const current = records.slice(0, signatures.size);
        const withinBudget =
          new TextEncoder().encode(
            JSON.stringify({ [key]: JSON.stringify(records) }),
          ).byteLength <=
          512 * 1024;
        const saved = withinBudget ? records : current;
        await this.host.remember(key, saved);
        this.previous = saved;
      } catch {
        notice(
          "Couldn’t remember the media links. The project keeps its relative paths.",
        );
      }
    }
    return mapped;
  }
}

const item = z.object({
  name: z.string(),
  item: z.number().int().nonnegative(),
  type: z.string(),
  frameSize: z
    .tuple([z.number().int().positive(), z.number().int().positive()])
    .nullish()
    .catch(undefined),
});
export const bin = z.object({ children: z.array(z.unknown()) });
export function projectItems(root: unknown) {
  const pending = [root];
  const items = [];
  while (pending.length) {
    const value = pending.pop();
    const folder = bin.safeParse(value);
    if (folder.success) {
      for (const child of folder.data.children) pending.push(child);
    } else {
      const entry = item.safeParse(value);
      if (entry.success) items.push(entry.data);
    }
  }
  return items.reverse();
}
