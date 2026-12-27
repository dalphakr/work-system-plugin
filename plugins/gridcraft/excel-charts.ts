import {
  type Book,
  type Changes,
  child,
  children,
  parse,
  required,
  requireSafe,
  serialize,
} from "./excel-package.ts";
import { position } from "./preview-package.ts";

const chartNS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
export type Value = { type: string; text: string };
export type Updates = Map<string, Map<string, Value>>;

// Excel stores point positions relative to the start of the reference. Points
// can be sparse. Match idx, never the index in the list of XML children.
export function chartRange(formula: string) {
  const match =
    /^(?:'((?:[^']|'')+)'|([^!'[\]]+))!(\$?[a-z]{1,3}\$?\d+)(?::(\$?[a-z]{1,3}\$?\d+))?$/i.exec(
      formula,
    );
  requireSafe(match?.[3]);
  const sheet = match[1]?.replaceAll("''", "'") ?? match[2];
  requireSafe(sheet);
  const start = position(match[3]),
    end = position(match[4] ?? match[3]);
  const height = end.row - start.row,
    width = end.col - start.col;
  requireSafe(height >= 0 && width >= 0 && !(height && width));
  return {
    sheet,
    length: height + width + 1,
    index(address: string) {
      const { row, col } = position(address);
      if (row < start.row || row > end.row || col < start.col || col > end.col)
        return;
      return row - start.row + col - start.col;
    },
  };
}
function patchPoints(
  cache: Element,
  length: number,
  updates: Map<number, Value>,
  numeric: boolean,
) {
  const total = required(cache, "ptCount");
  requireSafe(total.getAttribute("val") === String(length));
  const points = children(cache, "pt");
  const indexed = new Map<number, Element>();
  for (const point of points) {
    const idx = point.getAttribute("idx"),
      i = Number(idx);
    requireSafe(
      idx !== null &&
        Number.isInteger(i) &&
        i >= 0 &&
        i < length &&
        !indexed.has(i),
    );
    indexed.set(i, point);
  }
  let changed = false;
  for (const [index, { type, text }] of updates) {
    const current = indexed.get(index);
    if (text === "") {
      if (current) {
        current.remove();
        changed = true;
      }
      continue;
    }
    requireSafe(
      numeric
        ? type === "n" && Number.isFinite(Number(text))
        : type === "s" || type === "str",
    );
    if (current) {
      const value = required(current, "v");
      if (value.textContent === text) continue;
      value.textContent = text;
    } else {
      const pt = cache.ownerDocument.createElementNS(chartNS, "c:pt");
      pt.setAttribute("idx", String(index));
      const v = cache.ownerDocument.createElementNS(chartNS, "c:v");
      v.textContent = text;
      pt.append(v);
      cache.insertBefore(pt, child(cache, "extLst") ?? null);
    }
    changed = true;
  }
  return changed;
}

// A linked save stages the complete chart edit before the cell cache pass.
// Only consult the original if this chart has no staged replacement.
export async function chartXml(book: Book, changes: Changes, part: string) {
  const staged = changes.get(part);
  if (staged === undefined) return book.pkg.text(part);
  requireSafe(staged !== null);
  if (typeof staged === "string") return staged;
  return new TextDecoder("utf-8", { fatal: true }).decode(staged);
}

export async function updateCharts(
  book: Book,
  changes: Changes,
  updates: Updates,
) {
  if (!updates.size) return;
  const names = new Map(
    Array.from(book.sheets.keys(), (n) => [n.toUpperCase(), n]),
  );
  // Keep the caller's staged edits intact if any peer chart fails validation.
  const refreshed = new Map<string, string>();
  for (const part of book.charts) {
    const chart = parse(
      await chartXml(book, changes, part),
      "chartSpace",
      chartNS,
    );
    let changed = false;
    for (const f of Array.from(chart.getElementsByTagNameNS(chartNS, "f"))) {
      const ref = f.parentElement;
      requireSafe(
        ref && ref.namespaceURI === chartNS && required(ref, "f") === f,
      );
      const numeric = ref.localName === "numRef";
      requireSafe(numeric || ref.localName === "strRef");
      const cache = child(ref, numeric ? "numCache" : "strCache");
      if (!cache) continue;
      const range = chartRange(f.textContent ?? "");
      const sheet = names.get(range.sheet.toUpperCase());
      requireSafe(sheet);
      const delta = updates.get(sheet);
      if (!delta) continue;
      const points = new Map<number, Value>();
      for (const [address, value] of delta) {
        const i = range.index(address);
        if (i !== undefined) points.set(i, value);
      }
      if (!points.size) continue;
      if (patchPoints(cache, range.length, points, numeric)) changed = true;
    }
    if (changed) refreshed.set(part, serialize(chart));
  }
  for (const [part, xml] of refreshed) changes.set(part, xml);
}
