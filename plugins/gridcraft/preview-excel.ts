import type { CraftAdapter } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { chartsFor } from "./preview-chart.ts";
import {
  children,
  first,
  position,
  spreadsheetParts,
} from "./preview-package.ts";
import {
  type Cell,
  maxCells,
  type Sheet,
  unavailable,
} from "./preview-table.ts";

type Source = Parameters<NonNullable<CraftAdapter["preview"]>>[0];
type Style = Omit<Cell, "text"> & { format?: string };
const builtIn = new Map([
  [0, "General"],
  [1, "0"],
  [2, "0.00"],
  [3, "#,##0"],
  [4, "#,##0.00"],
  [9, "0%"],
  [10, "0.00%"],
  [49, "@"],
]);

function color(node?: Element) {
  const rgb = node?.getAttribute("rgb");
  return rgb && /^(?:[\da-f]{2})?[\da-f]{6}$/i.test(rgb)
    ? `#${rgb.slice(-6)}`
    : undefined;
}

function styles(root: Element): Style[] {
  const codes = new Map(builtIn);
  for (const item of children(first(root, "numFmts"), "numFmt"))
    codes.set(
      Number(item.getAttribute("numFmtId")),
      item.getAttribute("formatCode") ?? "",
    );
  const fonts = children(first(root, "fonts"), "font");
  const fills = children(first(root, "fills"), "fill");
  return children(first(root, "cellXfs"), "xf").map((xf) => {
    const font = fonts[Number(xf.getAttribute("fontId"))];
    const fill = fills[Number(xf.getAttribute("fillId"))];
    const align = first(xf, "alignment")?.getAttribute("horizontal");
    return {
      format: codes.get(Number(xf.getAttribute("numFmtId"))),
      bold: !!first(font, "b"),
      italic: !!first(font, "i"),
      color: color(first(font, "color")),
      background:
        first(fill, "patternFill")?.getAttribute("patternType") === "solid"
          ? color(first(fill, "fgColor"))
          : undefined,
      align:
        align === "left" || align === "right" || align === "center"
          ? align
          : undefined,
    };
  });
}

function richString(node: Element | undefined) {
  if (!node) return "";
  // rPh is a pronunciation guide, not a second copy of the cell.
  return Array.from(node.children)
    .map((child) =>
      child.localName === "t"
        ? child.textContent
        : child.localName === "r"
          ? first(child, "t")?.textContent
          : "",
    )
    .join("");
}

const computed = z.object({
  sheet: z.string(),
  range: z.string(),
  values: z.array(
    z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  ),
});

export type Worksheet = Sheet & {
  cells: Map<number, Map<number, Cell>>;
  hiddenRows: Set<number>;
  hiddenCols: Set<number>;
};

function isHidden(node: Element) {
  const hidden = node.getAttribute("hidden");
  return hidden !== null && hidden !== "0" && hidden !== "false";
}

function coordinates(
  cols: Map<number, number>,
  hidden: Set<number>,
  root: Element,
) {
  let count = 0;
  for (const col of children(first(root, "cols"), "col")) {
    const min = Number(col.getAttribute("min"));
    const max = Number(col.getAttribute("max"));
    const width = Number(col.getAttribute("width") ?? 12);
    count += max - min + 1;
    if (
      !Number.isInteger(min) ||
      !Number.isInteger(max) ||
      min < 1 ||
      max > 16384 ||
      max < min ||
      count > 100000 ||
      !Number.isFinite(width)
    )
      unavailable();
    for (let i = min; i <= max; i++) {
      if (isHidden(col) || width <= 0) hidden.add(i);
      cols.set(i, Math.round(width * 7));
    }
  }
}

function stringsForCell(
  node: Element,
  strings: string[],
  style: Style,
  needsEngine: () => void,
): Cell {
  const { format, ...display } = style;
  const type = node.getAttribute("t") ?? "n";
  const raw = first(node, "v")?.textContent ?? "";
  let text = raw;
  if (format === ";;;") return { text: "" };
  if (type === "s") text = strings[Number(raw)] ?? unavailable();
  else if (type === "inlineStr") text = richString(first(node, "is"));
  else if (type === "b") text = raw === "1" ? "TRUE" : "FALSE";
  else if (type === "n" && raw !== "") {
    const number = Number(raw);
    if (!Number.isFinite(number)) unavailable();
    if (format !== "General" && format !== "@") {
      const decimal = /^(#,##)?0(\.0{1,10})?(%)?$/.exec(format ?? "");
      if (decimal) {
        const digits = (decimal[2]?.length ?? 1) - 1;
        text = number.toLocaleString("en-US", {
          useGrouping: !!decimal[1],
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
          style: decimal[3] ? "percent" : "decimal",
        });
      } else needsEngine();
    }
    return { ...display, text, numeric: true, number };
  }
  if (!raw && first(node, "f")) needsEngine();
  return { ...display, text };
}

const rowNumbers = (from: number, to: number, hidden: Set<number>) =>
  Array.from({ length: to - from + 1 }, (_, i) => i + from).filter(
    (i) => !hidden.has(i),
  );

async function worksheet(
  root: Element,
  name: string,
  strings: string[],
  formats: Style[],
  source: Source,
  limit: number,
) {
  const sheet: Worksheet = {
    name,
    rows: [],
    cells: new Map(),
    hiddenRows: new Set(),
    hiddenCols: new Set(),
  };
  const widths = new Map<number, number>();
  coordinates(widths, sheet.hiddenCols, root);
  const data = first(root, "sheetData");
  const zeroHeight = first(root, "sheetFormatPr")?.getAttribute("zeroHeight");
  if (!data || zeroHeight === "1" || zeroHeight === "true") unavailable();
  let top = Infinity,
    bottom = 0,
    left = Infinity,
    right = 0;
  const pending = new Set<Cell>();
  let previous = 0;
  for (const row of children(data, "row")) {
    const r = Number(row.getAttribute("r") ?? previous + 1);
    if (!Number.isInteger(r) || r <= previous || r > 1048576) unavailable();
    previous = r;
    if (isHidden(row) || Number(row.getAttribute("ht") ?? 1) <= 0) {
      sheet.hiddenRows.add(r);
      continue;
    }
    const line = new Map<number, Cell>();
    let last = 0;
    for (const node of children(row, "c")) {
      const ref = node.getAttribute("r");
      const { row: actual, col } = ref
        ? position(ref)
        : { row: r, col: last + 1 };
      if (actual !== r || col <= last || col > 16384) unavailable();
      last = col;
      if (sheet.hiddenCols.has(col)) continue;
      const style = formats[Number(node.getAttribute("s"))] ?? {
        format: "General",
      };
      let calculate = false;
      const cell = stringsForCell(node, strings, style, () => {
        calculate = true;
      });
      if (calculate) pending.add(cell);
      if (!calculate && cell.text === "" && !cell.background) continue;
      line.set(col, cell);
      top = Math.min(top, r);
      bottom = r;
      left = Math.min(left, col);
      right = Math.max(right, col);
    }
    if (line.size) sheet.cells.set(r, line);
  }
  if (!bottom) return sheet;
  const merges = children(first(root, "mergeCells"), "mergeCell").map(
    (item) => {
      const [a, b] = (item.getAttribute("ref") ?? "").split(":");
      const start = position(a ?? ""),
        end = position(b ?? "");
      if (!sheet.cells.get(start.row)?.has(start.col)) return null;
      right = Math.max(right, end.col);
      bottom = Math.max(bottom, end.row);
      return { start, end };
    },
  );
  if ((bottom - top + 1) * (right - left + 1) > limit) unavailable();
  // Formula results saved in the workbook win. Consult the isolated GridCraft
  // engine only for uncached calculations and non-trivial display formats.
  if (pending.size) {
    const page = await source.engine();
    const colName = (n: number): string =>
      n > 0
        ? colName(Math.floor((n - 1) / 26)) +
          String.fromCharCode(65 + ((n - 1) % 26))
        : "";
    const range = `${colName(left) + top}:${colName(right)}${bottom}`;
    source.signal.throwIfAborted();
    const output = computed.parse(
      await page.execute("sheet.read", { sheet: name, range, formatted: true }),
    );
    if (output.sheet !== name || output.range !== range) unavailable();
    for (const [r, line] of sheet.cells)
      for (const [c, cell] of line) {
        if (!pending.has(cell)) continue;
        const value = output.values[r - top]?.[c - left];
        if (value === undefined) unavailable();
        cell.text = String(value ?? "");
      }
  }
  let covered = 0;
  for (const merge of merges) {
    if (!merge) continue;
    const { start, end } = merge;
    if (end.row < start.row || end.col < start.col) unavailable();
    covered += (end.row - start.row + 1) * (end.col - start.col + 1);
    if (covered > limit) unavailable();
    const rows = rowNumbers(start.row, end.row, sheet.hiddenRows);
    const cols = rowNumbers(start.col, end.col, sheet.hiddenCols);
    const origin = sheet.cells.get(start.row)?.get(start.col);
    if (!origin || origin.covered) unavailable();
    origin.rowSpan = rows.length;
    origin.colSpan = cols.length;
    for (const r of rows) {
      const values = sheet.cells.get(r) ?? new Map<number, Cell>();
      for (const c of cols)
        if (r !== start.row || c !== start.col)
          values.set(c, { text: "", covered: true });
      sheet.cells.set(r, values);
    }
  }
  const columns = rowNumbers(left, right, sheet.hiddenCols);
  sheet.widths = columns.map((col) => widths.get(col) ?? 100);
  sheet.rows = rowNumbers(top, bottom, sheet.hiddenRows).map((r) =>
    columns.map((c) => sheet.cells.get(r)?.get(c) ?? { text: "" }),
  );
  return sheet;
}

export async function readExcel(input: Source) {
  const source = spreadsheetParts(input.bytes, input.signal);
  const path = "xl/workbook.xml";
  const book = await source.xml(path);
  const resolve = await source.links(path);
  const strings = source.has("xl/sharedStrings.xml")
    ? children(await source.xml("xl/sharedStrings.xml"), "si").map(richString)
    : [];
  const formats = source.has("xl/styles.xml")
    ? styles(await source.xml("xl/styles.xml"))
    : [];
  const sheets: Worksheet[] = [];
  const drawings: { sheet: Worksheet; path: string }[] = [];
  let limit = maxCells;
  for (const entry of children(first(book, "sheets"), "sheet")) {
    if ((entry.getAttribute("state") ?? "visible") !== "visible") continue;
    const name = entry.getAttribute("name");
    if (!name || sheets.length >= 256 || sheets.some((s) => s.name === name))
      unavailable();
    const file = resolve(entry);
    const root = await source.xml(file);
    if (root.localName !== "worksheet") unavailable();
    const sheet = await worksheet(root, name, strings, formats, input, limit);
    limit -= sheet.rows.length * (sheet.widths?.length ?? 0);
    sheets.push(sheet);
    const drawing = first(root, "drawing");
    if (drawing)
      drawings.push({ sheet, path: (await source.links(file))(drawing) });
  }
  for (const drawing of drawings) {
    drawing.sheet.figures = await chartsFor(
      source,
      drawing.path,
      sheets,
      drawing.sheet,
    );
  }
  return sheets;
}
