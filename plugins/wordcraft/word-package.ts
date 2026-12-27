import { openOpc } from "../craft-kit/opc.ts";
import {
  applyXmlDelta,
  office,
  requireSafe,
  serialize,
  word,
  xml,
} from "./word-xml.ts";

type Package = Awaited<ReturnType<typeof openOpc>>;
type Changes = Map<string, string | Uint8Array | null>;
const types = "[Content_Types].xml";
const rels = "word/_rels/document.xml.rels";
const main = "word/document.xml";
const rootRels = "_rels/.rels";
const links = "http://schemas.openxmlformats.org/package/2006/relationships";
const contentTypes =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const family = new Map([
  [
    "docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  ],
  [
    "dotx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml",
  ],
  ["docm", "application/vnd.ms-word.document.macroEnabled.main+xml"],
  ["dotm", "application/vnd.ms-word.template.macroEnabledTemplate.main+xml"],
]);

export function wordExtension(name: string) {
  const extension = name.split(".").pop()?.toLowerCase();
  return extension && family.has(extension) ? extension : undefined;
}

function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function resolvePart(owner: string, target: string) {
  requireSafe(target && !/[\\?#:%]/.test(target));
  const path = target.startsWith("/") ? [] : owner.split("/").slice(0, -1);
  for (const part of target.replace(/^\//, "").split("/")) {
    if (part === "..") requireSafe(path.pop());
    else if (part !== ".") {
      requireSafe(part);
      path.push(part);
    }
  }
  return path.join("/");
}

function declarations(root: Element) {
  requireSafe(root.namespaceURI === contentTypes && root.localName === "Types");
  const map = new Map<string, Element>();
  for (const node of root.children) {
    const key =
      node.localName === "Override"
        ? node.getAttribute("PartName")
        : node.getAttribute("Extension")?.toLowerCase();
    requireSafe(
      node.namespaceURI === contentTypes &&
        key &&
        !map.has(key) &&
        node.getAttribute("ContentType"),
    );
    map.set(key, node);
  }
  return map;
}

function relationships(root: Element) {
  requireSafe(
    root.namespaceURI === links && root.localName === "Relationships",
  );
  const map = new Map<string, Element>();
  for (const e of root.children) {
    const id = e.getAttribute("Id");
    requireSafe(
      e.namespaceURI === links &&
        e.localName === "Relationship" &&
        id &&
        !map.has(id) &&
        e.getAttribute("Type") &&
        e.getAttribute("Target"),
    );
    map.set(id, e);
  }
  return map;
}

async function verify(pkg: Package, ext: string) {
  const content = declarations(xml(await pkg.text(types)));
  requireSafe(
    content.get(`/${main}`)?.getAttribute("ContentType") === family.get(ext),
  );
  const doc = xml(await pkg.text(main));
  requireSafe(
    doc.namespaceURI === word &&
      doc.localName === "document" &&
      doc.getElementsByTagNameNS(word, "body").length === 1,
  );
  let primary = 0;
  const settings = new Set<string>();
  const ids = new Set<string>();
  for (const name of pkg.names) {
    if (!name.endsWith(".rels")) continue;
    const owner =
      name === rootRels
        ? ""
        : name.replace(/(^|\/)_rels\/([^/]+)\.rels$/, "$1$2");
    requireSafe(!owner || (owner !== name && pkg.has(owner)));
    for (const [id, e] of relationships(xml(await pkg.text(name)))) {
      const type = e.getAttribute("Type");
      const mode = e.getAttribute("TargetMode");
      if (name === rels) ids.add(id);
      if (mode === "External") {
        requireSafe(
          type !== `${office}/officeDocument` && type !== `${office}/settings`,
        );
        continue;
      }
      requireSafe(mode === null || mode === "Internal");
      const target = resolvePart(owner, e.getAttribute("Target") ?? "");
      requireSafe(pkg.has(target));
      if (type === `${office}/officeDocument`) {
        requireSafe(name === rootRels && target === main);
        primary++;
      }
      if (type === `${office}/settings`) settings.add(target);
    }
  }
  requireSafe(primary === 1);
  for (const e of doc.getElementsByTagName("*"))
    for (const a of e.attributes)
      if (a.namespaceURI === office) requireSafe(ids.has(a.value));
  if (pkg.has("word/settings.xml")) settings.add("word/settings.xml");
  for (const part of settings) {
    const root = xml(await pkg.text(part));
    requireSafe(root.namespaceURI === word && root.localName === "settings");
    requireSafe(!root.getElementsByTagNameNS(word, "writeProtection").length);
    for (const protection of root.getElementsByTagNameNS(
      word,
      "documentProtection",
    ))
      requireSafe(
        ["0", "false", "off"].includes(
          protection.getAttributeNS(word, "enforcement") ?? "",
        ),
      );
  }
}

// Add declarations only for parts actually being introduced. Never replace
// unmodelled declarations with the writer's much smaller list.
function addedTypes(source: string, base: string, next: string) {
  const root = xml(source);
  const entries = declarations(root),
    before = declarations(xml(base)),
    after = declarations(xml(next));
  for (const [key, e] of before)
    requireSafe(
      after.get(key)?.getAttribute("ContentType") ===
        e.getAttribute("ContentType"),
    );
  for (const [key, e] of after) {
    if (before.has(key)) continue;
    const existing = entries.get(key);
    if (existing)
      requireSafe(
        existing.getAttribute("ContentType") === e.getAttribute("ContentType"),
      );
    else root.append(root.ownerDocument.importNode(e, true));
  }
  return serialize(root);
}

function linkKey(e: Element) {
  const mode = e.getAttribute("TargetMode") ?? "Internal";
  const target = e.getAttribute("Target") ?? "";
  return JSON.stringify([
    e.getAttribute("Type"),
    mode,
    mode === "Internal" ? resolvePart(main, target) : target,
  ]);
}

// The engine assigns rIds in use order. A new picture can renumber an
// existing header. Match by type, mode and exact target, never by number.
function addedLinks(source: string, base: string, next: string) {
  const root = xml(source);
  const current = relationships(root),
    before = relationships(xml(base)),
    after = relationships(xml(next));
  const known = new Set([...before.values()].map(linkKey));
  const keys = new Set([...after.values()].map(linkKey));
  for (const key of known) requireSafe(keys.has(key));
  const destinations = new Map<string, string | null>();
  for (const [id, e] of current) {
    const key = linkKey(e);
    destinations.set(key, destinations.has(key) ? null : id);
  }
  const oldIds = new Map<string, string>(),
    newIds = new Map<string, string>();
  function map(input: Map<string, Element>, out: Map<string, string>) {
    for (const [id, e] of input) {
      const key = linkKey(e);
      const match = destinations.get(key);
      requireSafe(match !== null);
      if (match) out.set(id, match);
      else if (!known.has(key)) {
        let n = current.size + 1;
        while (current.has(`rId${n}`)) n++;
        const newId = `rId${n}`;
        const added = root.ownerDocument.importNode(e, true);
        added.setAttribute("Id", newId);
        root.append(added);
        current.set(newId, added);
        destinations.set(key, newId);
        out.set(id, newId);
      }
    }
  }
  map(before, oldIds);
  map(after, newIds);
  return { rels: serialize(root), oldIds, newIds };
}

function remap(text: string, ids: Map<string, string>) {
  const root = xml(text);
  for (const e of root.getElementsByTagName("*")) {
    for (const a of e.attributes) {
      if (a.namespaceURI !== office) continue;
      const mapped = ids.get(a.value);
      requireSafe(mapped);
      a.value = mapped;
    }
  }
  return serialize(root);
}

function withoutStamps(text: string, part: string) {
  const root = xml(text);
  const ignored =
    part === "docProps/core.xml"
      ? ["lastModifiedBy", "revision", "modified", "created"]
      : part === "docProps/app.xml"
        ? [
            "Words",
            "Paragraphs",
            "Pages",
            "Lines",
            "Characters",
            "CharactersWithSpaces",
          ]
        : ["zoom"];
  for (const el of [...root.children])
    if (ignored.includes(el.localName)) el.remove();
  return root;
}

export async function openWord(bytes: Uint8Array, extension: string) {
  const source = await openOpc(bytes);
  await verify(source, extension);
  return async (projection: Uint8Array) => {
    const base = await openOpc(projection);
    await verify(base, extension);
    // Both snapshots are immutable across every autosave, retry and undo.
    return async (encoded: Uint8Array) => {
      const next = await openOpc(encoded);
      await verify(next, extension);
      const changes: Changes = new Map();
      let ids: ReturnType<typeof addedLinks> | undefined;
      for (const name of new Set([rels, ...base.names, ...next.names])) {
        if (!base.has(name) && !next.has(name)) continue;
        const old = base.has(name) ? await base.read(name) : undefined;
        const current = next.has(name) ? await next.read(name) : undefined;
        if (old && current && same(old, current) && !(ids && name === main))
          continue;
        const original = source.has(name) ? await source.read(name) : undefined;
        if (!old || !current) {
          if (!current) {
            requireSafe(original && old && same(original, old));
            changes.set(name, null);
          } else {
            requireSafe(!original);
            changes.set(name, current);
          }
          continue;
        }
        const prior = () => base.text(name),
          updated = () => next.text(name),
          input = () => source.text(name);
        if (
          [
            "docProps/core.xml",
            "docProps/app.xml",
            "word/settings.xml",
          ].includes(name) &&
          withoutStamps(await prior(), name).isEqualNode(
            withoutStamps(await updated(), name),
          )
        )
          continue;
        requireSafe(original);
        if (name === rels) {
          ids = addedLinks(await input(), await prior(), await updated());
          changes.set(name, ids.rels);
        } else if (name === types) {
          changes.set(
            name,
            addedTypes(await input(), await prior(), await updated()),
          );
        } else if (name === main && ids) {
          changes.set(
            name,
            applyXmlDelta(
              await input(),
              remap(await prior(), ids.oldIds),
              remap(await updated(), ids.newIds),
            ),
          );
        } else if (same(original, old)) {
          changes.set(name, current);
        } else if (
          name === main ||
          /^word\/(header\d+|footer\d+|footnotes|endnotes|settings|styles|comments)\.xml$/.test(
            name,
          )
        ) {
          changes.set(
            name,
            applyXmlDelta(await input(), await prior(), await updated()),
          );
        } else requireSafe(false);
      }
      const result = await source.rewrite(changes);
      if (changes.size) await verify(await openOpc(result), extension);
      return result;
    };
  };
}
