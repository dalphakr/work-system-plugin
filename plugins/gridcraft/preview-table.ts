export type Cell = {
  text: string;
  numeric?: boolean;
  number?: number;
  bold?: boolean;
  italic?: boolean;
  background?: string;
  color?: string;
  align?: "left" | "center" | "right";
  colSpan?: number;
  rowSpan?: number;
  covered?: boolean;
};
export type Sheet = {
  name: string;
  rows: Cell[][];
  widths?: number[];
  figures?: HTMLElement[];
};

export const maxCells = 100_000;
export function unavailable(): never {
  throw new Error("Preview unavailable for this spreadsheet.");
}

// Keep original strings, including zero prefixes, multi-line fields and literal formulas.
export function delimited(text: string, delimiter: string): Cell[][] {
  if (text.includes("\0") || text.length > 8 * 1024 * 1024) unavailable();
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let start = 0;
  let count = 0;
  let columns = 0;
  while (start < text.length) {
    let end = start;
    let field: string;
    if (text[start] === '"') {
      end++;
      for (;;) {
        end = text.indexOf('"', end);
        if (end < 0) unavailable();
        if (text[++end] !== '"') break;
        end++;
      }
      field = text.slice(start + 1, end - 1).replaceAll('""', '"');
    } else {
      while (
        end < text.length &&
        text[end] !== delimiter &&
        text[end] !== "\r" &&
        text[end] !== "\n"
      )
        end++;
      field = text.slice(start, end);
    }
    if (++count > maxCells) unavailable();
    row.push({ text: field, numeric: /^[-+]?\d+(\.\d+)?%?$/.test(field) });
    const next = text[end];
    start = end + 1;
    if (next === delimiter) {
      if (start < text.length) continue;
      row.push({ text: "" });
    } else if (next === "\r" && text[start] === "\n") start++;
    else if (next !== undefined && next !== "\r" && next !== "\n")
      unavailable();
    columns = Math.max(columns, row.length);
    rows.push(row);
    row = [];
  }
  if (columns * rows.length > maxCells) unavailable();
  for (const line of rows)
    while (line.length < columns) line.push({ text: "" });
  return rows;
}
