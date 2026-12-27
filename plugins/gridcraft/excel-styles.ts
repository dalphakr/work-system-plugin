import {
  type Book,
  type Changes,
  child,
  children,
  parse,
  required,
  requireSafe,
  serialize,
  sheetNS,
} from "./excel-package.ts";

function appendUnique(group: Element, item: Element) {
  const entries = children(group, item.localName);
  const existing = entries.findIndex((other) => item.isEqualNode(other));
  if (existing >= 0) return existing;
  group.append(item);
  group.setAttribute("count", String(entries.length + 1));
  return entries.length;
}

// Engine style indices are local to its own rebuilt style table. Append only
// the styles actually requested by edited cells, keeping all original IDs.
function copyFormat(source: Element, model: Element, id: number) {
  if (!id) return 0;
  const xf = children(required(model, "cellXfs"), "xf")[id];
  requireSafe(xf);
  const next = xf.cloneNode(true) as Element;
  for (const kind of ["font", "fill", "border"]) {
    const key = `${kind}Id`;
    if (!next.hasAttribute(key)) continue;
    const index = Number(next.getAttribute(key));
    const item = children(required(model, `${kind}s`), kind)[index];
    requireSafe(item);
    const mapped = appendUnique(
      required(source, `${kind}s`),
      item.cloneNode(true) as Element,
    );
    next.setAttribute(key, String(mapped));
  }
  const format = Number(xf.getAttribute("numFmtId"));
  if (format >= 164) {
    const item = children(required(model, "numFmts"), "numFmt").find(
      (n) => Number(n.getAttribute("numFmtId")) === format,
    );
    requireSafe(item);
    let group = child(source, "numFmts");
    if (!group) {
      group = source.ownerDocument.createElementNS(sheetNS, "numFmts");
      source.prepend(group);
    }
    const entries = children(group, "numFmt");
    const other = entries.find(
      (e) => e.getAttribute("formatCode") === item.getAttribute("formatCode"),
    );
    let number = other?.getAttribute("numFmtId");
    if (!number) {
      const ids = new Set(
        entries.map((e) => Number(e.getAttribute("numFmtId"))),
      );
      let n = 164;
      while (ids.has(n)) n++;
      requireSafe(n < 65536);
      number = String(n);
      const node = item.cloneNode(true) as Element;
      node.setAttribute("numFmtId", number);
      group.append(node);
      group.setAttribute("count", String(entries.length + 1));
    }
    next.setAttribute("numFmtId", number);
  }
  if (next.hasAttribute("xfId")) next.setAttribute("xfId", "0");
  return appendUnique(required(source, "cellXfs"), next);
}

export async function styleMap(source: Book, before: Book, after: Book) {
  requireSafe(before.styles && after.styles);
  const baseline = parse(await before.pkg.text(before.styles), "styleSheet");
  const model = parse(await after.pkg.text(after.styles), "styleSheet");
  const original = source.styles
    ? parse(await source.pkg.text(source.styles), "styleSheet")
    : undefined;
  const mapped = new Map<number, number>();
  // The engine appends cell styles. Don't silently reinterpret existing IDs
  // if a global change replaced a definition without a cell-level delta.
  for (const name of [
    "fonts",
    "fills",
    "borders",
    "cellXfs",
    "cellStyleXfs",
    "dxfs",
    "cellStyles",
    "numFmts",
  ]) {
    const previous = child(baseline, name);
    const current = child(model, name);
    if (!previous) continue;
    for (const [i, element] of Array.from(previous.children).entries())
      requireSafe(element.isEqualNode(current?.children[i] ?? null));
  }
  return {
    id(index: number) {
      if (!index) return 0;
      requireSafe(original);
      const prior = mapped.get(index);
      if (prior !== undefined) return prior;
      const id = copyFormat(original, model, index);
      mapped.set(index, id);
      return id;
    },
    write(changes: Changes) {
      if (mapped.size && source.styles && original)
        changes.set(source.styles, serialize(original));
    },
  };
}
