import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";
import { excelType, parse, readBook, requireSafe } from "./excel-package.ts";
import { workbookSource } from "./excel-save.ts";
import { previewWorkbook } from "./preview.ts";
import { printWorkbook } from "./print.ts";

// GridCraft's page commands (gridcraft-cli commands) behind the kit's adapter.

const workbook = z.object({
  activeCell: z.string().nullish(),
  activeSheet: z.number().int().nonnegative(),
  selection: z.string().nullish(),
  undo: z.array(z.string()),
  redo: z.array(z.string()),
  sheets: z.array(
    z.object({ name: z.string(), usedRange: z.string().nullish() }),
  ),
});
const dialog = z.union([z.string(), z.object({ name: z.string() })]).nullish();
const screen = z.object({
  editor: z.unknown().nullish(),
  dialog,
  backstage: z.unknown().nullish(),
});
const windows = z.array(
  z.object({ window: z.number(), doc: z.number(), active: z.boolean() }),
);
const documents = new WeakMap<CraftPage, number>();

/** An app-internal window must never save another workbook to the host file. */
export async function checkDocument(page: CraftPage) {
  const list = windows.parse(await page.execute("window.list", {}));
  const active = list.find((item) => item.active);
  if (!active || active.doc !== documents.get(page))
    throw new Error("Return to the project workbook first.");
  return active.doc;
}
export async function displayAccess(page: CraftPage, readOnly: boolean) {
  const doc = documents.get(page);
  if (doc !== undefined)
    await page.request("ui.workSystemAccess", { doc, readOnly });
}

const commands = z.array(
  z.object({ id: z.string(), shortcut: z.string().nullish() }),
);
const encoded = z.object({ base64: z.string() });
const place = z.object({ sheet: z.string().min(1), range: z.string().min(1) });
const cell = z.object({
  input: z.string().nullish(),
  formula: z.string().nullish(),
});
const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const read = z.object({ values: z.array(z.array(value.catch(null))) });

/** The workbook types GridCraft reads. The ones it can't write are read-only. */
export const formats: Record<string, CraftFormat> = {
  xlsx: { save: "app" },
  xlsm: { save: { encode: "xlsm" } },
  xltx: { save: { encode: "xltx" } },
  xltm: { save: { encode: "xltm" } },
  csv: { save: { encode: "csv" } },
  tsv: { save: { encode: "tsv" } },
  xls: {},
  xlt: {},
  xlsb: {},
  ods: {},
  slk: {},
};

/** A sheet name as a formula writes it, quoted unless it is a plain word. */
export function sheetReference(sheet: string, range: string) {
  const plain =
    /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(sheet) &&
    !/^[A-Za-z]{1,3}[0-9]+$/.test(sheet) &&
    !/^[Rr][0-9]*[Cc][0-9]*$/.test(sheet);
  return `${plain ? sheet : `'${sheet.replaceAll("'", "''")}'`}!${range}`;
}

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** A selection small enough for a comment anchor: its first areas. */
export function anchorPlace(sheet: string, selection: string) {
  const areas = selection.split(",");
  let range = selection;
  while (areas.length > 1 && bytes(JSON.stringify({ sheet, range })) > 3800) {
    areas.pop();
    range = areas.join(",");
  }
  if (bytes(JSON.stringify({ sheet, range })) > 3800) return null;
  const label = sheetReference(sheet, range);
  return {
    data: { sheet, range },
    label: label.length > 200 ? `${label.slice(0, 199)}…` : label,
  };
}

function column(letters: string) {
  let index = 0;
  for (const letter of letters.toUpperCase())
    index = index * 26 + letter.charCodeAt(0) - 64;
  return index;
}

function letters(index: number) {
  let text = "";
  for (let rest = index; rest > 0; rest = Math.floor((rest - 1) / 26))
    text = String.fromCharCode(65 + ((rest - 1) % 26)) + text;
  return text;
}

/** The top-left corner of a selection's first area, at most rows by columns. */
export function clipRange(selection: string, rows: number, columns: number) {
  const area =
    /^\$?([A-Za-z]{1,3})\$?([0-9]+)(?::\$?([A-Za-z]{1,3})\$?([0-9]+))?$/.exec(
      selection.split(",")[0]?.trim() ?? "",
    );
  if (!area) return null;
  const [, c1 = "A", r1 = "1", c2 = c1, r2 = r1] = area;
  const left = Math.min(column(c1), column(c2));
  const top = Math.min(Number(r1), Number(r2));
  const right = Math.min(Math.max(column(c1), column(c2)), left + columns - 1);
  const bottom = Math.min(Math.max(Number(r1), Number(r2)), top + rows - 1);
  return `${letters(left) + top}:${letters(right)}${bottom}`;
}

async function inspectWorkbook(page: CraftPage) {
  return workbook.parse(await page.docInspect({}));
}

export async function workbookView(page: CraftPage) {
  const [doc, ui] = await Promise.all([
    inspectWorkbook(page),
    page.uiInspect({}),
  ]);
  const state = screen.parse(ui);
  return {
    doc,
    busy:
      state.editor != null || state.dialog != null || state.backstage != null,
  };
}

function dialogName(value: z.output<typeof dialog>) {
  return typeof value === "string" ? value : value?.name;
}

type LinkedWorkbook = {
  page: CraftPage;
  name: string;
  transform?: Awaited<ReturnType<typeof workbookSource>>;
  protected?: boolean;
};
let linked: LinkedWorkbook | undefined;
let blankWorkbook: string | undefined;
export function setBlankWorkbook(base64: string) {
  blankWorkbook = base64;
}

export const gridcraft: CraftAdapter = {
  id: "gridcraft",
  title: "Sheet",
  formats,
  emptyTitle: "No spreadsheets yet",

  // GridCraft's mode for hosts that own the files: no title bar or File tab.
  query({ author }) {
    const query = new URLSearchParams({ chrome: "none" });
    if (author) query.set("author", author);
    return `?${query.toString()}`;
  },

  preview: previewWorkbook,

  async ready(page) {
    await page.execute("app.language.set", { language: "en" });
  },

  async theme(page, theme) {
    await page.execute("view.theme", { mode: theme });
  },

  async open(page, name, base64) {
    const currentFile: LinkedWorkbook = { page, name };
    linked = currentFile;
    documents.delete(page);
    await page.execute("file.open", { name, base64 });
    // The file is the app's only workbook: close the one shown before.
    const list = windows.parse(await page.execute("window.list", {}));
    const current = list.find((item) => item.active);
    if (!current) throw new Error("Sheet could not open this workbook.");
    for (const window of list)
      if (!window.active)
        await page.execute("window.close", {
          window: window.window,
          force: true,
        });
    requireSafe(linked === currentFile);
    documents.set(page, current.doc);
    // The reader can sniff a workbook even under a text suffix. Never follow
    // that import with an in-place save of only its displayed values.
    if (/\.(csv|tsv)$/i.test(name)) {
      const head = fromBase64(base64.slice(0, 12));
      currentFile.protected =
        (head[0] === 0x50 &&
          head[1] === 0x4b &&
          head[2] === 3 &&
          head[3] === 4) ||
        (head[0] === 0xd0 &&
          head[1] === 0xcf &&
          head[2] === 0x11 &&
          head[3] === 0xe0);
    }
    if (excelType(name)) {
      // Keep imports viewable even when the package cannot be safely rewritten.
      try {
        const format = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
        currentFile.transform = await workbookSource(
          name,
          fromBase64(base64),
          async () =>
            fromBase64(
              encoded.parse(await page.execute("file.saveBytes", { format }))
                .base64,
            ),
          base64 === blankWorkbook,
        );
      } catch {
        currentFile.transform = undefined;
      }
    }
  },

  async canOverwrite(_page, name, bytes) {
    if (/\.(csv|tsv)$/i.test(name)) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return !text.includes("\0") && !text.startsWith("PK\x03\x04");
    }
    const book = await readBook(name, bytes);
    const workbook = parse(await book.pkg.text(book.main), "workbook");
    if (
      // Some writers emit an empty element in every unlocked workbook.
      Array.from(
        workbook.getElementsByTagNameNS("*", "workbookProtection"),
      ).some((node) => node.hasAttributes() || node.childElementCount) ||
      workbook.getElementsByTagNameNS("*", "fileSharing").length ||
      // The ordinary workbook reader skips chart sheets. Their protection
      // cannot be established from the worksheet map.
      workbook.getElementsByTagNameNS("*", "sheet").length !== book.sheets.size
    )
      return false;
    // A whole-file overwrite would also remove protection on untouched sheets.
    for (const path of book.sheets.values()) {
      const sheet = parse(await book.pkg.text(path), "worksheet");
      if (
        sheet.getElementsByTagNameNS("*", "sheetProtection").length ||
        sheet.getElementsByTagNameNS("*", "protectedRanges").length
      )
        return false;
    }
    return true;
  },

  canSaveOpened(name) {
    if (linked?.name === name && linked.protected) return false;
    return !excelType(name) || (linked?.name === name && !!linked.transform);
  },

  async transformSave(page, name, bytes) {
    const source = linked;
    requireSafe(
      source?.page === page && source.name === name && !source.protected,
    );
    await checkDocument(page);
    if (!excelType(name)) return bytes;
    requireSafe(source.transform);
    const result = await source.transform(bytes);
    requireSafe(linked === source);
    await checkDocument(page);
    return result;
  },

  // Save in the web build: the workbook goes out as xlsx, after GridCraft asks
  // about anything xlsx would lose.
  async save(page) {
    await checkDocument(page);
    await page.request("ui.dialog", { name: "saveAs", saveAs: false });
  },

  async print(page) {
    await checkDocument(page);
    if ((await workbookView(page)).busy)
      throw new Error(
        "Finish editing the cell or close the dialog before printing.",
      );
    const bytes = await printWorkbook(page);
    await checkDocument(page);
    return bytes;
  },

  async encode(page, format) {
    await checkDocument(page);
    return encoded.parse(await page.execute("file.saveBytes", { format }))
      .base64;
  },

  async inspect(page) {
    const { doc, busy } = await workbookView(page);
    return {
      token: JSON.stringify([doc.undo, doc.redo]),
      undo: doc.undo.length,
      busy,
    };
  },

  async holdsSave(page) {
    return (
      dialogName(screen.parse(await page.uiInspect({})).dialog) === "saveLoss"
    );
  },

  async undo(page) {
    await page.execute("edit.undo", {});
  },

  async redo(page) {
    await page.execute("edit.redo", {});
  },

  async fileShortcuts(page) {
    return commands
      .parse(await page.commands())
      .flatMap(({ id, shortcut }) =>
        id.startsWith("file.") && shortcut ? [shortcut] : [],
      );
  },

  async selection(page) {
    const doc = await inspectWorkbook(page);
    const sheet = doc.sheets[doc.activeSheet];
    return sheet && doc.selection
      ? anchorPlace(sheet.name, doc.selection)
      : null;
  },

  async reveal(page, data) {
    const target = place.safeParse(data);
    if (target.success)
      await page.execute("selection.set", {
        sheet: target.data.sheet,
        range: target.data.range,
      });
  },

  // A comment on a sheet that is gone, such as a deleted or renamed one, is Outdated.
  async missing(page, places) {
    const names = new Set(
      (await inspectWorkbook(page)).sheets.map((s) => s.name),
    );
    return places.map((data) => {
      const target = place.safeParse(data);
      return !target.success || !names.has(target.data.sheet);
    });
  },

  async context(page, name) {
    const doc = await inspectWorkbook(page);
    const sheet = doc.sheets[doc.activeSheet];
    if (!sheet) return null;
    const structured: Record<string, Json> = {
      file: name,
      sheet: sheet.name,
      sheets: doc.sheets.map((item) => ({
        name: item.name,
        usedRange: item.usedRange ?? null,
      })),
    };
    const lines = [
      `${name} is open in Sheet on the sheet ${sheet.name}.`,
      "Sheets: " +
        doc.sheets
          .map((item) =>
            item.usedRange ? `${item.name} (${item.usedRange})` : item.name,
          )
          .join(", ") +
        ".",
    ];
    if (doc.selection) {
      structured.selection = sheetReference(sheet.name, doc.selection);
      lines.push(`Selected: ${structured.selection}.`);
    }
    if (doc.activeCell) {
      const active = cell.parse(
        await page.execute("cell.get", { cell: doc.activeCell }),
      );
      structured.activeCell = doc.activeCell;
      structured.input = active.input ?? null;
      if (active.formula) structured.formula = active.formula;
      if (active.input)
        lines.push(
          `Active cell ${doc.activeCell}: ${active.input.slice(0, 500)}`,
        );
    }
    const range = doc.selection && clipRange(doc.selection, 20, 10);
    if (range) {
      const { values } = read.parse(
        await page.execute("sheet.read", {
          range,
          sheet: sheet.name,
          formatted: true,
        }),
      );
      structured.values = { range, rows: values };
      if (
        values.some((row) => row.some((item) => item !== null && item !== ""))
      )
        lines.push(
          "Values of " +
            range +
            ":\n" +
            values
              .map((row) => row.map((item) => String(item ?? "")).join("\t"))
              .join("\n"),
        );
    }
    return { text: lines.join("\n"), structured };
  },
};
