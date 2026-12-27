import {
  type Changes,
  contentType,
  type Deck,
  mainPart,
  mergeLinks,
  type Paths,
  readDeck,
  realPath,
  relation,
  relPath,
  retarget,
  typesPart,
  uniqueId,
} from "./presentation-package.ts";
import {
  child,
  drawing,
  editXml,
  guard,
  office,
  parse,
  render,
  slides,
} from "./presentation-xml.ts";

type Model = { deck: Deck; ids: readonly number[] };
type Plan = { paths: Paths; numbers: Map<string, string> };

const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
const parts = (deck: Deck) =>
  deck.zip.names.filter(
    (n) => n !== typesPart && !n.endsWith(".rels") && !n.endsWith("/"),
  );

function model(deck: Deck, ids: readonly number[]): Model {
  guard(ids.length === deck.pages.length && new Set(ids).size === ids.length);
  return { deck, ids };
}

// The engine numbers slide parts and sldId values by position on every
// serialization. The open session's slide identities survive reorder/insert.
function plan(source: Deck, base: Model, current: Model): Plan {
  const paths: Paths = new Map(),
    numbers = new Map<string, string>();
  const { deck, ids } = current;
  const names = new Set(source.zip.names.map((n) => n.toLowerCase()));
  const slideIds = new Set(source.pages.map((p) => p.id));
  const index = new Map(base.ids.map((id, i) => [id, i]));
  function reserve(folder: string, stem: string) {
    let i = 1;
    while (names.has(`ppt/${folder}/${stem}${i}.xml`.toLowerCase())) i++;
    const name = `ppt/${folder}/${stem}${i}.xml`;
    names.add(name.toLowerCase());
    return name;
  }
  for (const [i, slide] of deck.pages.entries()) {
    const key = ids[i];
    guard(key !== undefined);
    const ordinal = index.get(key);
    const original = ordinal !== undefined ? source.pages[ordinal] : undefined;
    const path = original?.path ?? reserve("slides", "slide");
    paths.set(slide.path, path);
    numbers.set(slide.id, original?.id ?? uniqueId(slideIds, "", 256));
    const notes = relation(deck, slide.path, "notesSlide");
    if (notes)
      paths.set(
        notes,
        relation(source, path, "notesSlide") ??
          reserve("notesSlides", "notesSlide"),
      );
  }
  for (const list of ["masters", "layouts"] as const) {
    guard(
      base.deck[list].length === source[list].length,
      "Slides couldn't match the original slide layouts.",
    );
    for (const [i, item] of deck[list].entries()) {
      const original = source[list][i];
      if (original) paths.set(item.path, original.path);
    }
  }
  return { paths, numbers };
}

function byDestination(deck: Deck, paths: Paths) {
  const result = new Map<string, string>();
  for (const n of parts(deck)) {
    const path = realPath(paths, n);
    guard(!result.has(path));
    result.set(path, n);
  }
  return result;
}

function bind(root: Element, ids: Map<string, string>, plan: Plan) {
  retarget(root, ids);
  if (root.localName === "presentation") {
    for (const item of root.getElementsByTagNameNS("*", "sldId")) {
      if (
        item.namespaceURI !== slides &&
        item.namespaceURI !==
          "http://schemas.microsoft.com/office/powerpoint/2010/main"
      )
        continue;
      const id = plan.numbers.get(item.getAttribute("id") ?? "");
      guard(id);
      item.setAttribute("id", id);
    }
  }
}

function checkReferences(root: Element, deck: Deck, path: string) {
  const relations = new Set(deck.graph.get(path)?.map((r) => r.id));
  for (const node of [root, ...root.getElementsByTagName("*")]) {
    for (const attr of node.attributes)
      if (attr.namespaceURI === office && attr.value)
        guard(
          relations.has(attr.value),
          "The presentation has an unresolved Office relationship.",
        );
  }
}

function declare(types: Element, source: Deck, path: string, kind: string) {
  if (contentType(source, path) === kind) return;
  guard(!source.overrides.has(path));
  const node = types.ownerDocument.createElementNS(
    types.namespaceURI,
    "Override",
  );
  node.setAttribute("PartName", `/${path}`);
  node.setAttribute("ContentType", kind);
  types.append(node);
}

// Extended properties contain cached counts. Some producers omit them or
// leave stale values. Only refresh existing counters when the model changed.
function refreshCounts(text: string, before: Element, after: Element) {
  const original = parse(text);
  guard(original.namespaceURI === after.namespaceURI);
  for (const counter of ["Slides", "Notes", "HiddenSlides"]) {
    const ns = after.namespaceURI;
    guard(ns);
    const old = child(before, counter, ns),
      next = child(after, counter, ns),
      target = child(original, counter, ns);
    if (target && next && old?.textContent !== next.textContent) {
      guard(!target.childElementCount && /^\d+$/u.test(next.textContent ?? ""));
      target.textContent = next.textContent;
    }
  }
  return render(original);
}

async function equivalent(a: Deck, b: Deck) {
  if (a.zip.names.length !== b.zip.names.length) return false;
  for (const path of a.zip.names)
    if (
      !b.zip.has(path) ||
      !same(await a.zip.read(path), await b.zip.read(path))
    )
      return false;
  return true;
}

async function write(
  source: Deck,
  base: Model,
  current: Model,
  format: string,
) {
  const before = plan(source, base, base),
    after = plan(source, base, current);
  const left = byDestination(base.deck, before.paths),
    right = byDestination(current.deck, after.paths);
  const changes: Changes = new Map();
  const types = source.types.cloneNode(true) as Element;
  for (const [path, from] of left) {
    if (right.has(path) || !source.zip.has(path)) continue;
    // An unmodelled child on a removed part could be lost without any
    // broken references. Only remove a part the engine had in full.
    guard(
      same(await source.zip.read(path), await base.deck.zip.read(from)),
      "Slides can't safely remove a part containing additional Office data.",
    );
    changes.set(path, null);
    if (source.zip.has(relPath(path))) {
      guard(
        base.deck.zip.has(relPath(from)) &&
          same(
            await source.zip.read(relPath(path)),
            await base.deck.zip.read(relPath(from)),
          ),
        "Removing this part would discard additional Office relationships.",
      );
      changes.set(relPath(path), null);
    }
    for (const e of [...types.children])
      if (e.getAttribute("PartName") === `/${path}`) e.remove();
  }

  for (const [path, to] of right) {
    const from = left.get(path);
    const { beforeIds, afterIds } = await mergeLinks(
      source,
      path,
      base.deck,
      from,
      before.paths,
      current.deck,
      to,
      after.paths,
      changes,
    );
    const prior = from ? await base.deck.zip.read(from) : undefined;
    const next = await current.deck.zip.read(to);
    const unchanged = prior && same(prior, next);
    // A reference may have changed even when the generated rId did not.
    if (
      unchanged &&
      path !== mainPart &&
      [...afterIds].every(([id, value]) => beforeIds.get(id) === value)
    )
      continue;
    const kind = contentType(current.deck, to);
    guard(kind);
    if (!from) {
      guard(
        !source.zip.has(path),
        "A new Office part conflicts with an existing part.",
      );
      declare(types, source, path, kind);
    }
    if (!to.endsWith(".xml")) {
      guard(
        !prior ||
          (source.zip.has(path) && same(await source.zip.read(path), prior)),
      );
      changes.set(path, next);
      continue;
    }
    const node = parse(await current.deck.zip.text(to));
    bind(node, afterIds, after);
    if (!from) {
      changes.set(path, render(node));
      continue;
    }
    const old = parse(await base.deck.zip.text(from));
    bind(old, beforeIds, before);
    if (old.isEqualNode(node)) continue;
    if (path === "docProps/app.xml") {
      if (source.zip.has(path))
        changes.set(
          path,
          refreshCounts(await source.zip.text(path), old, node),
        );
      continue;
    }
    guard(
      source.zip.has(path) && contentType(source, path) === kind,
      "The edited part has no matching original Office part.",
    );
    const original = await source.zip.text(path);
    const layout = relation(current.deck, to, "slideLayout");
    const merged = editXml(
      original,
      old,
      node,
      layout ? parse(await current.deck.zip.text(layout)) : undefined,
    );
    if (merged !== original) changes.set(path, merged);
  }
  if (!types.isEqualNode(source.types)) changes.set(typesPart, render(types));
  const bytes = await source.zip.rewrite(changes);
  const output = await readDeck(bytes, format);
  guard(output.pages.length === current.deck.pages.length);
  for (const [i, item] of current.deck.pages.entries()) {
    const actual = output.pages[i];
    guard(
      actual &&
        actual.path === realPath(after.paths, item.path) &&
        actual.id === after.numbers.get(item.id),
    );
    if (!changes.has(actual.path) && !changes.has(relPath(actual.path)))
      continue;
    const saved = parse(await output.zip.text(actual.path));
    const edited = parse(await current.deck.zip.text(item.path));
    const texts = (root: Element) =>
      [...root.getElementsByTagNameNS(drawing, "t")]
        .map((e) => e.textContent)
        .join("");
    guard(
      texts(saved) === texts(edited),
      "The saved slide text could not be verified.",
    );
    guard(child(saved, "cSld") && relation(output, actual.path, "slideLayout"));
    checkReferences(saved, output, actual.path);
  }
  checkReferences(parse(await output.zip.text(mainPart)), output, mainPart);
  return bytes;
}

// Hold the opened source and a clean engine projection, never a speculative
// last save. Replaying the complete delta also handles undo and write retries.
export async function presentationSource(
  original: Uint8Array,
  normalized: Uint8Array,
  format: string,
  ids: readonly number[],
) {
  const source = await readDeck(original, format);
  const base = model(await readDeck(normalized, format), ids);
  guard(source.pages.length === base.deck.pages.length);
  const complete = await equivalent(source, base.deck);
  return async (encoded: Uint8Array, order: readonly number[]) => {
    const current = model(await readDeck(encoded, format), order);
    if (
      ids.length === order.length &&
      ids.every((id, i) => id === order[i]) &&
      (await equivalent(base.deck, current.deck))
    )
      return source.zip.rewrite(new Map());
    // The original was already identical to a complete engine serialization,
    // including all parts and relationship files (e.g. a clean starter).
    if (complete) return encoded;
    return write(source, base, current, format);
  };
}
