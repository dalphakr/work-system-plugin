import type { CraftAdapter } from "@work-system/craft-plugin-kit/types";
import { readExcel } from "./preview-excel.ts";

import { delimited, type Sheet, unavailable } from "./preview-table.ts";

function renderSheet(sheet: Sheet) {
  const body = document.createElement("div");
  body.className = "gc-sheet";
  if (sheet.rows.length) {
    const table = document.createElement("table");
    table.ariaLabel = sheet.name;
    const group = document.createElement("colgroup");
    const widths = sheet.widths?.map((w) => Math.max(1, Math.min(w, 480)));
    if (widths?.length) {
      const total = widths.reduce((sum, width) => sum + width, 0);
      table.style.minWidth = `${widths.length * 80}px`;
      table.style.tableLayout = "fixed";
      for (const width of widths) {
        const col = document.createElement("col");
        col.style.width = `${(width / total) * 100}%`;
        group.append(col);
      }
    }
    if (!sheet.figures?.length) table.classList.add("gc-stretch");
    table.append(group);
    const tbody = table.createTBody();
    const numeric = new Set<number>();
    for (const row of sheet.rows.slice(1))
      row.forEach((cell, i) => {
        if (cell.numeric) numeric.add(i);
      });
    for (const [line, row] of sheet.rows.entries()) {
      const tr = tbody.insertRow();
      for (const [index, cell] of row.entries()) {
        if (cell.covered) continue;
        const td = tr.insertCell();
        td.textContent = cell.text;
        if (cell.colSpan) td.colSpan = cell.colSpan;
        if (cell.rowSpan) td.rowSpan = cell.rowSpan;
        if (cell.background) {
          td.style.backgroundColor = cell.background;
          td.style.color = cell.color ?? "black";
        } else if (cell.color) {
          td.style.color = cell.color;
          td.style.backgroundColor = "white";
        }
        if (cell.bold) td.style.fontWeight = "600";
        if (cell.italic) td.style.fontStyle = "italic";
        const heading =
          !line && cell.bold && !cell.colSpan && numeric.has(index);
        td.style.textAlign =
          cell.align ?? (cell.numeric || heading ? "right" : "left");
      }
    }
    body.append(table);
  }
  body.append(...(sheet.figures ?? []));
  if (!body.childElementCount) {
    const empty = document.createElement("p");
    empty.textContent = "This sheet is empty.";
    body.append(empty);
  }
  return body;
}

export const previewWorkbook: NonNullable<CraftAdapter["preview"]> = async (
  input,
) => {
  const { name, bytes, signal } = input;
  signal.throwIfAborted();
  let sheets: Sheet[];
  if (/\.[ct]sv$/i.test(name)) {
    const encoding =
      bytes[0] === 255 && bytes[1] === 254
        ? "utf-16le"
        : bytes[0] === 254 && bytes[1] === 255
          ? "utf-16be"
          : "utf-8";
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    sheets = [
      { name, rows: delimited(text, /\.tsv$/i.test(name) ? "\t" : ",") },
    ];
  } else if (/\.xl[st][xm]$/i.test(name)) {
    sheets = await readExcel(input);
  } else unavailable();
  signal.throwIfAborted();
  return workbookTabs(sheets, signal);
};

// Only the readable sheet and its navigation live in the message. Switching
// sheets does not select a range, touch a workspace or run an engine command.
export function workbookTabs(sheets: Sheet[], signal: AbortSignal) {
  const root = document.createElement("section");
  root.className = "gc-preview";
  const navigation = document.createElement("div");
  navigation.role = "tablist";
  navigation.ariaLabel = "Worksheets";
  let active = -1;
  function show(index: number) {
    if (signal.aborted || index === active) return;
    const sheet = sheets[index];
    if (!sheet) unavailable();
    const body = renderSheet(sheet);
    if (sheets.length > 1) {
      body.id = "gc-sheet-panel";
      body.role = "tabpanel";
      body.tabIndex = 0;
      body.setAttribute("aria-labelledby", `gc-sheet-${index}`);
    }
    if (active !== -1) root.firstElementChild?.remove();
    root.prepend(body);
    active = index;
    Array.from(navigation.children).forEach((button, i) => {
      button.ariaSelected = String(index === i);
      button.setAttribute("tabindex", index === i ? "0" : "-1");
    });
  }
  if (sheets.length > 1) {
    sheets.forEach((sheet, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.id = `gc-sheet-${index}`;
      button.role = "tab";
      button.setAttribute("aria-controls", "gc-sheet-panel");
      button.textContent = sheet.name;
      button.addEventListener("click", () => show(index), { signal });
      button.addEventListener(
        "keydown",
        (event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
            return;
          const n = sheets.length;
          const next = {
            ArrowLeft: (index + n - 1) % n,
            ArrowRight: (index + 1) % n,
            Home: 0,
            End: n - 1,
          }[event.key];
          if (typeof next !== "number") return;
          event.preventDefault();
          event.stopPropagation();
          show(next);
          navigation
            .querySelector<HTMLButtonElement>('[aria-selected="true"]')
            ?.focus();
        },
        { signal },
      );
      navigation.append(button);
    });
  }
  show(0);
  if (sheets.length > 1) root.append(navigation);
  return root;
}
