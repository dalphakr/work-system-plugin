import { openOpc } from "../craft-kit/opc.ts";
import {
  child,
  guard,
  office,
  parse,
  render,
  slides,
} from "./presentation-xml.ts";

export const typesPart = "[Content_Types].xml";
export const mainPart = "ppt/presentation.xml";
const pkg = "http://schemas.openxmlformats.org/package/2006/";
const relNs = `${pkg}relationships`;
const typesNs = `${pkg}content-types`;
const formatTypes = new Map([
  ["pptx", "presentation"],
  ["potx", "template"],
  ["ppsx", "slideshow"],
]);

type Rel = { id: string; type: string; target: string; external: boolean };
type Item = { path: string; id: string };
export type Changes = Map<string, string | Uint8Array | null>;
export type Paths = Map<string, string>;
export type Deck = Awaited<ReturnType<typeof readDeck>>;

const directory = (name: string) => name.slice(0, name.lastIndexOf("/") + 1);
export const relPath = (name: string) =>
  `${directory(name)}_rels/${name.slice(name.lastIndexOf("/") + 1)}.rels`;

// Resolve internal OPC targets only. External targets are inert strings and
// are never submitted to the browser, fetch, a file picker or the host.
export function resolvePart(owner: string, target: string) {
  guard(target && !/[\\%?#:]/u.test(target));
  const tokens = target.startsWith("/")
    ? []
    : directory(owner).split("/").slice(0, -1);
  for (const item of target.replace(/^\//u, "").split("/")) {
    if (item === "..") guard(tokens.pop());
    else if (item !== ".") {
      guard(item);
      tokens.push(item);
    }
  }
  return tokens.join("/");
}

function relative(owner: string, target: string) {
  const from = directory(owner).split("/").slice(0, -1),
    to = target.split("/");
  while (from.length && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return "../".repeat(from.length) + to.join("/");
}

export function uniqueId(used: Set<string>, prefix = "rId", start = 1) {
  let n = start;
  while (used.has(prefix + n)) n++;
  const result = prefix + n;
  used.add(result);
  return result;
}

export async function readDeck(bytes: Uint8Array, format: string) {
  const zip = await openOpc(bytes);
  const family = formatTypes.get(format);
  guard(family && !zip.has("presentation.json"));
  const types = parse(await zip.text(typesPart));
  guard(types.namespaceURI === typesNs && types.localName === "Types");
  const overrides = new Map<string, string>(),
    defaults = new Map<string, string>();
  for (const e of types.children) {
    const key = e.getAttribute("PartName");
    const name = key?.slice(1) ?? e.getAttribute("Extension")?.toLowerCase();
    const mime = e.getAttribute("ContentType"),
      map = key ? overrides : defaults;
    guard(
      name &&
        mime &&
        !/macroEnabled|vbaProject|activeX/i.test(mime) &&
        !map.has(name),
    );
    guard(
      e.namespaceURI === typesNs &&
        (key
          ? e.localName === "Override" && key.startsWith("/")
          : e.localName === "Default"),
    );
    map.set(name, mime);
  }
  guard(
    overrides.get(mainPart) ===
      "application/vnd.openxmlformats-officedocument.presentationml." +
        family +
        ".main+xml",
  );
  const graph = new Map<string, Rel[]>();
  for (const name of zip.names) {
    guard(!/(^|\/)vbaProject\.bin$/i.test(name));
    if (!name.endsWith(".rels")) continue;
    const owner = name.replace(/(^|\/)_rels\/([^/]*)\.rels$/u, "$1$2");
    guard(relPath(owner) === name && (!owner || zip.has(owner)));
    const rels: Rel[] = [];
    const root = parse(await zip.text(name));
    guard(root.namespaceURI === relNs && root.localName === "Relationships");
    const ids = new Set<string>();
    for (const item of root.children) {
      const id = item.getAttribute("Id"),
        type = item.getAttribute("Type"),
        raw = item.getAttribute("Target");
      const mode = item.getAttribute("TargetMode"),
        external = mode === "External";
      guard(
        id &&
          !ids.has(id) &&
          type &&
          raw &&
          item.namespaceURI === relNs &&
          item.localName === "Relationship" &&
          (!mode || mode === "Internal" || external),
      );
      ids.add(id);
      const target = external ? raw : resolvePart(owner, raw);
      guard(
        external || zip.has(target),
        "The presentation has a missing linked part.",
      );
      rels.push({ id, type, target, external });
    }
    graph.set(owner, rels);
  }
  const roots = graph
    .get("")
    ?.filter((r) => r.type === `${office}/officeDocument`);
  guard(
    roots?.length === 1 && !roots[0]?.external && roots[0]?.target === mainPart,
  );
  const pres = parse(await zip.text(mainPart));
  guard(pres.namespaceURI === slides && pres.localName === "presentation");
  function list(owner: string, root: Element, tag: string, type: string) {
    const items = child(root, `${tag}Lst`);
    const result: Item[] = [];
    const ids = new Set<string>(),
      names = new Set<string>();
    for (const node of items?.children ?? []) {
      if (node.namespaceURI !== slides || node.localName !== tag) continue;
      const id = node.getAttribute("id"),
        rid = node.getAttributeNS(office, "id");
      const rel = graph.get(owner)?.find((r) => r.id === rid);
      guard(
        id &&
          !ids.has(id) &&
          rel &&
          rel.type === `${office}/${type}` &&
          !rel.external &&
          !names.has(rel.target),
      );
      ids.add(id);
      names.add(rel.target);
      result.push({ id, path: rel.target });
    }
    return result;
  }
  const pages = list(mainPart, pres, "sldId", "slide");
  const masters = list(mainPart, pres, "sldMasterId", "slideMaster");
  const layouts: Item[] = [];
  for (const m of masters)
    layouts.push(
      ...list(
        m.path,
        parse(await zip.text(m.path)),
        "sldLayoutId",
        "slideLayout",
      ),
    );
  return { zip, graph, types, pages, masters, layouts, overrides, defaults };
}

export function contentType(deck: Deck, name: string) {
  return (
    deck.overrides.get(name) ??
    deck.defaults.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase())
  );
}

export function relation(deck: Deck, owner: string, type: string) {
  return deck.graph
    .get(owner)
    ?.find((r) => r.type === `${office}/${type}` && !r.external)?.target;
}

export function realPath(paths: Paths, name: string) {
  return paths.get(name) ?? name;
}

const key = (rel: Rel) => JSON.stringify([rel.type, rel.external, rel.target]);
function translated(deck: Deck, owner: string | undefined, paths: Paths) {
  if (!owner) return [];
  return (deck.graph.get(owner) ?? []).map((r) =>
    r.external ? r : { ...r, target: realPath(paths, r.target) },
  );
}

// Regenerated rIds are local to a part. Match edges by resolved target and
// role, allocate fresh IDs for new edges and preserve all source-only edges.
export async function mergeLinks(
  source: Deck,
  path: string,
  baseline: Deck,
  from: string | undefined,
  beforePaths: Paths,
  edited: Deck,
  to: string,
  afterPaths: Paths,
  changes: Changes,
) {
  const old = translated(baseline, from, beforePaths),
    next = translated(edited, to, afterPaths);
  const prior = source.graph.get(path) ?? [];
  const existing = new Map(prior.map((r) => [key(r), r]));
  const previous = new Set(old.map(key)),
    current = new Set(next.map(key));
  const used = new Set(prior.map((r) => r.id));
  const name = relPath(path);
  const beforeIds = new Map<string, string>(),
    afterIds = new Map<string, string>();
  const removed = new Set<string>();
  const added: Rel[] = [];
  for (const r of old) {
    const match = existing.get(key(r));
    if (match) {
      beforeIds.set(r.id, match.id);
      if (!current.has(key(r))) removed.add(match.id);
    }
  }
  for (const rel of next) {
    const match = existing.get(key(rel));
    if (match) afterIds.set(rel.id, match.id);
    else if (!previous.has(key(rel))) {
      const r = { ...rel, id: uniqueId(used) };
      added.push(r);
      existing.set(key(r), r);
      afterIds.set(rel.id, r.id);
    }
  }
  if (added.length || removed.size) {
    const root = source.zip.has(name)
      ? parse(await source.zip.text(name))
      : parse(`<Relationships xmlns="${relNs}"/>`);
    for (const e of [...root.children])
      if (removed.has(e.getAttribute("Id") ?? "")) e.remove();
    for (const r of added) {
      const e = root.ownerDocument.createElementNS(relNs, "Relationship");
      e.setAttribute("Id", r.id);
      e.setAttribute("Type", r.type);
      e.setAttribute(
        "Target",
        r.external ? r.target : relative(path, r.target),
      );
      if (r.external) e.setAttribute("TargetMode", "External");
      root.append(e);
    }
    changes.set(name, root.childElementCount ? render(root) : null);
  }
  return { beforeIds, afterIds };
}

export function retarget(root: Element, ids: Map<string, string>) {
  for (const e of [root, ...root.getElementsByTagName("*")]) {
    for (const attr of e.attributes) {
      if (attr.namespaceURI !== office || !attr.value) continue;
      const id = ids.get(attr.value);
      guard(
        id,
        "The edit uses an Office link that Slides cannot safely remap.",
      );
      attr.value = id;
    }
  }
}
