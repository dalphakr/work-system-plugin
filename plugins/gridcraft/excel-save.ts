import { patchSheet, strings } from "./excel-cells.ts";
import { type Updates, updateCharts } from "./excel-charts.ts";
import {
  type Book,
  type Changes,
  child,
  children,
  type Package,
  parse,
  readBook,
  relations,
  relNS,
  relPath,
  removeChain,
  required,
  requireSafe,
  serialize,
  targets,
  typePath,
  types,
} from "./excel-package.ts";
import { appendSheets } from "./excel-sheets.ts";
import { styleMap } from "./excel-styles.ts";

async function equalPart(a: Package, b: Package, key: string) {
  if (!a.has(key) || !b.has(key)) return !a.has(key) && !b.has(key);
  const left = await a.read(key),
    right = await b.read(key);
  return left.length === right.length && left.every((v, i) => v === right[i]);
}

function sameSheets(a: Book, b: Book) {
  const names = Array.from(a.sheets.keys());
  return (
    names.length === b.sheets.size &&
    Array.from(b.sheets.keys()).every((n, i) => n === names[i])
  );
}

// Book-level changes must not silently disappear during a cell edit. A sheet
// switch is transient and should never overwrite the original workbook view.
async function patchWorkbook(
  source: Book,
  before: Book,
  after: Book,
  changes: Changes,
) {
  const patched = changes.get(source.main);
  const root = parse(
    typeof patched === "string" ? patched : await source.pkg.text(source.main),
    "workbook",
  );
  const a = parse(await before.pkg.text(before.main), "workbook");
  const b = parse(await after.pkg.text(after.main), "workbook");
  if (patched) {
    for (const entry of children(required(b, "sheets"), "sheet")) {
      if (!before.sheets.has(entry.getAttribute("name") ?? "")) entry.remove();
    }
  }
  for (const node of [a, b]) {
    const views = child(node, "bookViews");
    if (views)
      for (const view of children(views, "workbookView"))
        view.removeAttribute("activeTab");
  }
  if (a.isEqualNode(b)) return;
  for (const tag of ["definedNames", "calcPr", "workbookProtection"]) {
    const left = child(a, tag),
      right = child(b, tag);
    if ((!left && !right) || left?.isEqualNode(right ?? null)) continue;
    const old = child(root, tag);
    requireSafe((!left && !old) || old?.isEqualNode(left ?? null));
    if (old) {
      if (right) old.replaceWith(right.cloneNode(true));
      else old.remove();
    } else if (right) {
      const anchor =
        tag === "workbookProtection"
          ? (child(root, "bookViews") ?? required(root, "sheets"))
          : tag === "definedNames"
            ? child(root, "calcPr")
            : undefined;
      root.insertBefore(
        right.cloneNode(true),
        anchor ?? child(root, "extLst") ?? null,
      );
    }
    left?.remove();
    right?.remove();
  }
  requireSafe(a.isEqualNode(b));
  changes.set(source.main, serialize(root));
}

async function mergeTypes(
  source: Book,
  before: Book,
  after: Book,
  changes: Changes,
) {
  const root = types(await source.pkg.text(typePath));
  const old = types(await before.pkg.text(typePath));
  const next = types(await after.pkg.text(typePath));
  let changed = false;
  for (const [tag, key] of [
    ["Override", "PartName"],
    ["Default", "Extension"],
  ] as const) {
    const index = (el: Element) =>
      new Map(children(el, tag).map((n) => [n.getAttribute(key), n]));
    const original = index(root),
      left = index(old),
      right = index(next);
    for (const name of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(name),
        b = right.get(name),
        o = original.get(name);
      if (a?.isEqualNode(b ?? null)) continue;
      if (!a && b && !o) {
        if (tag === "Default")
          root.insertBefore(
            b.cloneNode(true),
            children(root, "Override")[0] ?? null,
          );
        else root.append(b.cloneNode(true));
        changed = true;
      } else requireSafe(o?.isEqualNode(b ?? null));
    }
  }
  if (changed) changes.set(typePath, serialize(root));
}

// The engine links a kept chart by package path and a regenerated chart
// relative to the drawing. If only this spelling changed, retain the source
// relationship bytes (including any extensions the engine did not read).
async function sameChartLinks(
  part: string,
  source: Book,
  before: Book,
  after: Book,
) {
  const match = /^(xl\/drawings\/)_rels\/([^/]+\.xml)\.rels$/.exec(part);
  if (
    !match ||
    !source.pkg.has(part) ||
    !before.pkg.has(part) ||
    !after.pkg.has(part)
  )
    return false;
  const owner = `${match[1]}${match[2]}`;
  if (!source.pkg.has(owner)) return false;
  const original = children(
    relations(await source.pkg.text(part)),
    "Relationship",
  );
  const first = relations(await before.pkg.text(part));
  const next = relations(await after.pkg.text(part));
  const byId = new Map(original.map((n) => [n.getAttribute("Id"), n]));
  const chart = (n: Element) =>
    n.getAttribute("Type") === `${relNS}/chart` &&
    (n.getAttribute("TargetMode") ?? "Internal") === "Internal";
  for (const root of [first, next]) {
    for (const link of children(root, "Relationship")) {
      if (!chart(link)) continue;
      const target = targets(owner, link.getAttribute("Target") ?? "");
      const old = byId.get(link.getAttribute("Id"));
      if (
        !old ||
        !chart(old) ||
        targets(owner, old.getAttribute("Target") ?? "") !== target ||
        !source.charts.includes(target)
      )
        return false;
      link.setAttribute("Target", target);
    }
  }
  return first.isEqualNode(next);
}

async function mergeOtherParts(
  source: Book,
  before: Book,
  after: Book,
  changes: Changes,
) {
  const ignored = new Set([
    typePath,
    before.main,
    before.strings,
    before.styles,
    ...before.sheets.values(),
    ...changes.keys(),
  ]);
  for (const part of new Set([...before.pkg.names, ...after.pkg.names])) {
    if (ignored.has(part) || (await equalPart(before.pkg, after.pkg, part)))
      continue;
    if (await sameChartLinks(part, source, before, after)) continue;
    // Newly inserted pictures, drawings, and their relationships can be
    // copied only if their names and existing relationship IDs are safe.
    requireSafe(
      after.pkg.has(part) && (await equalPart(source.pkg, before.pkg, part)),
    );
    requireSafe(!/vbaProject|externalLinks|activeX|embeddings/i.test(part));
    if (part.endsWith(".rels")) {
      requireSafe(
        !/TargetMode="External"/.test(await after.pkg.text(part)) ||
          before.pkg.has(part),
      );
    }
    changes.set(part, await after.pkg.read(part));
  }
  await mergeTypes(source, before, after, changes);
}

// Compare two encodings of the same live model, never the incoming Excel XML
// against a lossy import. Captures are speculative until the host acknowledges.
export async function workbookSource(
  name: string,
  bytes: Uint8Array,
  snapshot: () => Promise<Uint8Array>,
  starter = false,
) {
  const source = await readBook(name, bytes);
  const before = await readBook(name, await snapshot());
  requireSafe(sameSheets(source, before));
  let exact =
    source.pkg.names.length === before.pkg.names.length && !source.hasVba;
  if (exact)
    for (const key of source.pkg.names) {
      if (!(await equalPart(source.pkg, before.pkg, key))) {
        exact = false;
        break;
      }
    }
  return async (encoded: Uint8Array) => {
    const after = await readBook(name, encoded);
    requireSafe(before.hasVba === after.hasVba);
    const changes: Changes = new Map();
    // A pristine starter has no foreign content. If the engine round-trips
    // every part exactly, its structural operations are safe as well.
    if (starter || (exact && !source.charts.length)) {
      if (before.pkg.names.length === after.pkg.names.length) {
        let unchanged = true;
        for (const key of before.pkg.names)
          if (!(await equalPart(before.pkg, after.pkg, key))) {
            unchanged = false;
            break;
          }
        if (unchanged) return source.pkg.rewrite(changes);
      }
      return encoded;
    }

    const tables = await Promise.all([
      strings(source),
      strings(before),
      strings(after),
    ]);
    const styles = await styleMap(source, before, after);
    const updates: Updates = new Map();
    let invalidateChain = false,
      shared = false;
    for (const title of source.sheets.keys()) {
      const result = await patchSheet(
        [source, before, after],
        tables,
        title,
        styles,
        updates,
        changes,
      );
      invalidateChain ||= result.chain;
      shared ||= result.shared;
    }
    await appendSheets(source, before, after, tables[2], styles, changes);
    styles.write(changes);
    if (shared && source.strings) {
      // Edited text is inline. Preserve old string indices and rich runs,
      // including strings referenced from more than one worksheet.
      const sst = parse(await source.pkg.text(source.strings), "sst");
      sst.removeAttribute("count");
      sst.removeAttribute("uniqueCount");
      changes.set(source.strings, serialize(sst));
    }
    await patchWorkbook(source, before, after, changes);
    await mergeOtherParts(source, before, after, changes);
    if (invalidateChain) await removeChain(source, changes);
    await updateCharts(source, changes, updates);
    const result = await source.pkg.rewrite(changes);
    if (changes.has(relPath(source.main)) || changes.has(typePath)) {
      // Resolve the resulting graph again after allocating a new sheet ID
      // or discarding the optional calculation chain.
      const finalBook = await readBook(name, result);
      requireSafe(
        sameSheets(after, finalBook) && source.hasVba === finalBook.hasVba,
      );
    }
    return result;
  };
}
