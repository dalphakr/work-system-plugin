import type { Updates, Value } from "./excel-charts.ts";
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
import type { styleMap } from "./excel-styles.ts";
import { position } from "./preview-package.ts";

type Cell = Value & { formula?: string; style: number };
type StyleMap = Awaited<ReturnType<typeof styleMap>>;
export async function strings(book: Book) {
  if (!book.strings) return [];
  const root = parse(await book.pkg.text(book.strings), "sst");
  return children(root, "si").map(textOf);
}
function textOf(item: Element) {
  return (
    child(item, "t")?.textContent ??
    children(item, "r")
      .map((run) => child(run, "t")?.textContent ?? "")
      .join("")
  );
}
function cellValue(node: Element | undefined, table: string[]): Cell {
  if (!node) return { type: "n", text: "", style: 0 };
  let type = node.getAttribute("t") ?? "n";
  let text = child(node, "v")?.textContent ?? "";
  if (type === "s") {
    const item = table[Number(text)];
    requireSafe(item !== undefined && /^\d+$/.test(text));
    text = item;
  } else if (type === "inlineStr") {
    type = "s";
    text = textOf(required(node, "is"));
  }
  return {
    type,
    text,
    formula: child(node, "f")?.textContent ?? undefined,
    style: Number(node.getAttribute("s")),
  };
}
function cells(root: Element) {
  const result = new Map<string, Element>();
  const data = required(root, "sheetData");
  const rows = new Map<number, Element>();
  for (const row of children(data, "row")) {
    const r = Number(row.getAttribute("r"));
    requireSafe(r >= 1 && r <= 1048576 && !rows.has(r));
    rows.set(r, row);
    for (const cell of children(row, "c")) {
      const key = cell.getAttribute("r");
      requireSafe(key && !result.has(key) && position(key).row === r);
      result.set(key, cell);
    }
  }
  return { data, rows, byRef: result };
}
function insertCell(sheet: ReturnType<typeof cells>, key: string) {
  const { row: r, col } = position(key);
  const doc = sheet.data.ownerDocument;
  let row = sheet.rows.get(r);
  if (!row) {
    row = doc.createElementNS(sheetNS, "row");
    row.setAttribute("r", String(r));
    const next = children(sheet.data, "row").find(
      (n) => Number(n.getAttribute("r")) > r,
    );
    sheet.data.insertBefore(row, next ?? null);
    sheet.rows.set(r, row);
  }
  row.removeAttribute("spans");
  const cell = doc.createElementNS(sheetNS, "c");
  cell.setAttribute("r", key);
  const next = children(row, "c").find(
    (n) => position(n.getAttribute("r") ?? "").col > col,
  );
  row.insertBefore(cell, next ?? child(row, "extLst") ?? null);
  return cell;
}
function updateValue(
  cell: Element,
  previous: Cell,
  next: Cell,
  fresh?: Element,
) {
  requireSafe(!cell.hasAttribute("cm") && !cell.hasAttribute("vm"));
  const formula = child(cell, "f");
  if (previous.formula !== next.formula) {
    requireSafe(!formula?.attributes.length);
    formula?.remove();
    const replacement = fresh && child(fresh, "f");
    if (replacement) {
      requireSafe(!replacement.attributes.length);
      cell.prepend(replacement.cloneNode(true));
    }
  } else if (next.formula !== undefined) requireSafe(formula);
  const value = child(cell, "v");
  child(cell, "is")?.remove();
  if (next.type === "s") {
    value?.remove();
    cell.setAttribute("t", "inlineStr");
    const item = cell.ownerDocument.createElementNS(sheetNS, "is");
    const t = cell.ownerDocument.createElementNS(sheetNS, "t");
    if (next.text.trim() !== next.text)
      t.setAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "xml:space",
        "preserve",
      );
    t.textContent = next.text;
    item.append(t);
    cell.insertBefore(item, child(cell, "extLst") ?? null);
    return;
  }
  requireSafe(["n", "str", "b", "e", "d"].includes(next.type));
  if (next.type === "n") cell.removeAttribute("t");
  else cell.setAttribute("t", next.type);
  if (next.text === "") {
    value?.remove();
    return;
  }
  const v = value ?? cell.ownerDocument.createElementNS(sheetNS, "v");
  v.textContent = next.text;
  if (!value) cell.insertBefore(v, child(cell, "extLst") ?? null);
}

// For value-only edits retain the worksheet's literal XML too. The DOM is
// authoritative. A different prefix, escaping or shape uses serialization.
export function numericSpans(xml: string, edits: ReadonlyMap<string, string>) {
  return xml.replace(
    /<c\s+[^<>]*?\br="([A-Z]+[0-9]+)"[^<>]*>(?:<f(?:\s[^<>]*)?>[^<]*<\/f>)?<v>[^<]*<\/v>/g,
    (fragment, ref: string) => {
      const text = edits.get(ref);
      if (text === undefined || !text || !Number.isFinite(Number(text)))
        return fragment;
      return fragment.replace(/<v>[^<]*<\/v>$/, `<v>${text}</v>`);
    },
  );
}

function sameValue(a: Cell, b: Cell) {
  return a.type === b.type && a.text === b.text && a.formula === b.formula;
}
function rowShape(row: Element | undefined) {
  if (!row) return "";
  return Array.from(row.attributes)
    .filter((a) => a.name !== "r" && a.name !== "spans")
    .map((a) => `${a.name}=${a.value}`)
    .join(";");
}
function outer(root: Element) {
  const copy = root.cloneNode(true) as Element;
  required(copy, "sheetData").remove();
  child(copy, "dimension")?.remove();
  for (const view of Array.from(
    copy.getElementsByTagNameNS(sheetNS, "sheetView"),
  )) {
    view.removeAttribute("tabSelected");
    view.removeAttribute("topLeftCell");
    for (const sel of children(view, "selection")) sel.remove();
  }
  return copy;
}
export async function patchSheet(
  books: [Book, Book, Book],
  tables: [string[], string[], string[]],
  title: string,
  styles: StyleMap,
  updates: Updates,
  changes: Changes,
) {
  const [source, before, after] = books;
  const path = source.sheets.get(title),
    oldPath = before.sheets.get(title),
    newPath = after.sheets.get(title);
  requireSafe(path && oldPath && newPath);
  const original = await source.pkg.text(path);
  const sheet = parse(original, "worksheet");
  const old = parse(await before.pkg.text(oldPath), "worksheet");
  const current = parse(await after.pkg.text(newPath), "worksheet");
  const target = cells(sheet),
    left = cells(old),
    right = cells(current);
  const numeric = new Map<string, string>();
  const delta = new Map<string, Value>();
  let chain = false,
    shared = false,
    changed = false,
    expanded = false;
  for (const row of new Set([...left.rows.keys(), ...right.rows.keys()]))
    requireSafe(rowShape(left.rows.get(row)) === rowShape(right.rows.get(row)));
  for (const key of new Set([...left.byRef.keys(), ...right.byRef.keys()])) {
    const fresh = right.byRef.get(key);
    const previous = cellValue(left.byRef.get(key), tables[1]),
      next = cellValue(fresh, tables[2]);
    const different = !sameValue(previous, next);
    if (!different && previous.style === next.style) continue;
    changed = true;
    const existing = target.byRef.get(key);
    if (!existing) expanded = true;
    const cell = existing ?? insertCell(target, key);
    if (different) {
      const initial = cellValue(existing, tables[0]);
      // Never replace an opaque formula with an imported error or an unrelated
      // cached value when the engine did not understand the original input.
      requireSafe(
        (initial.formula === undefined) === (previous.formula === undefined),
      );
      if (initial.formula === undefined && initial.text && initial.type === "s")
        requireSafe(previous.type === "s" && previous.text === initial.text);
      if (
        next.type === "e" &&
        previous.type !== "e" &&
        next.formula === previous.formula
      )
        throw new Error("A dependent formula could not be recalculated.");
      if (cell.getAttribute("t") === "s") shared = true;
      if (previous.formula !== next.formula) chain = true;
      updateValue(cell, previous, next, fresh);
      if (next.type === "n") numeric.set(key, next.text);
      delta.set(key, next);
    }
    if (previous.style !== next.style) {
      const id = styles.id(next.style);
      if (id) cell.setAttribute("s", String(id));
      else cell.removeAttribute("s");
    }
  }
  if (delta.size) updates.set(title, delta);
  if (expanded) {
    // Optional dimension can be omitted when widening the used range.
    const dim = child(sheet, "dimension"),
      ref = child(current, "dimension")?.getAttribute("ref");
    if (dim && ref) dim.setAttribute("ref", ref);
    else dim?.remove();
  }
  const a = outer(old),
    b = outer(current);
  if (!a.isEqualNode(b)) {
    for (const name of [
      "mergeCells",
      "autoFilter",
      "pageMargins",
      "pageSetup",
      "headerFooter",
      "sheetProtection",
      "sheetViews",
      "dataValidations",
      "cols",
      "drawing",
      "tableParts",
      "hyperlinks",
      "legacyDrawing",
    ]) {
      const from = child(a, name),
        to = child(b, name);
      if (from?.isEqualNode(to ?? null) || (!from && !to)) continue;
      const existing = child(sheet, name),
        replacement = child(current, name);
      requireSafe(
        (!existing && !from) || existing?.isEqualNode(child(old, name) ?? null),
      );
      if (existing) {
        if (replacement) existing.replaceWith(replacement.cloneNode(true));
        else existing.remove();
      } else if (replacement) {
        const later = new Set(
          Array.from(current.children)
            .slice(Array.from(current.children).indexOf(replacement) + 1)
            .map((el) => el.localName),
        );
        const anchor = Array.from(sheet.children).find(
          (el) => later.has(el.localName) || el.localName === "extLst",
        );
        sheet.insertBefore(replacement.cloneNode(true), anchor ?? null);
      }
      from?.remove();
      to?.remove();
      changed = true;
    }
    requireSafe(a.isEqualNode(b));
  }
  if (changed) {
    const patched = numeric.size ? numericSpans(original, numeric) : original;
    const output =
      patched !== original && parse(patched, "worksheet").isEqualNode(sheet)
        ? patched
        : serialize(sheet);
    const checked = cells(parse(output, "worksheet"));
    for (const [key, next] of delta) {
      const saved = cellValue(checked.byRef.get(key), tables[0]);
      requireSafe(saved.type === next.type && saved.text === next.text);
    }
    changes.set(path, output);
  }
  return { chain, shared };
}

// An appended worksheet has no prior shared-string or style indices. Convert
// its text inline and map styles before it joins the original workbook.
export function appendedSheet(xml: string, values: string[], styles: StyleMap) {
  const sheet = parse(xml, "worksheet");
  const views = child(sheet, "sheetViews");
  if (views)
    for (const view of children(views, "sheetView"))
      view.removeAttribute("tabSelected");
  for (const row of children(required(sheet, "sheetData"), "row")) {
    requireSafe(!row.hasAttribute("s"));
    for (const cell of children(row, "c")) {
      const value = cellValue(cell, values);
      if (value.type === "s") updateValue(cell, value, value, cell);
      if (value.style) cell.setAttribute("s", String(styles.id(value.style)));
    }
  }
  for (const col of Array.from(sheet.getElementsByTagNameNS(sheetNS, "col")))
    requireSafe(!col.hasAttribute("style"));
  return serialize(sheet);
}
