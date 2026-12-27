import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openOpc } from "../craft-kit/opc.ts";
import { numericSpans } from "./excel-cells.ts";
import { chartRange, chartXml } from "./excel-charts.ts";
import { excelType, relPath, targets } from "./excel-package.ts";
import { gridcraft } from "./gridcraft.ts";

test("only the native workbook is preferred and has a passive, complete starter", async () => {
  const manifest = JSON.parse(readFileSync("plugin.json", "utf8"));
  const files = manifest.extensions["work-system"].fileTypes;
  assert.deepEqual(
    files.filter((f) => f.preferred || f.template).map((f) => f.extension),
    ["xlsx"],
  );
  const seed = files.find((f) => f.extension === "xlsx");
  assert.equal(seed.name, "Sheet workbook");
  assert.equal(seed.template, "templates/Blank.xlsx");
  const bytes = readFileSync(seed.template);
  const book = await openOpc(bytes);
  assert.deepEqual(book.names.slice().sort(), [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);
  assert.ok(
    (await book.text("[Content_Types].xml")).includes(excelType("New.xlsx")),
  );
  assert.match(
    await book.text("xl/workbook.xml"),
    /<sheet name="Sheet1" sheetId="1" r:id="rId1"\/>/,
  );
  assert.match(await book.text("xl/worksheets/sheet1.xml"), /<sheetData\/>/);
  for (const key of book.names)
    assert.doesNotMatch(
      await book.text(key),
      /External|macroEnabled|vbaProject|creator|author|lastModifiedBy/i,
    );
});

test("all four workbook types have distinct main types", () => {
  const types = ["XLSX", "xlsm", "xltx", "XLTM"].map((ext) =>
    excelType(`Book.${ext}`),
  );
  assert.equal(new Set(types).size, 4);
  assert.match(types[0], /sheet\.main/);
  assert.match(types[1], /sheet\.macroEnabled/);
  assert.match(types[2], /template\.main/);
  assert.match(types[3], /template\.macroEnabled/);
  assert.equal(excelType("Book.xlsx.csv"), undefined);
});

test("local relationship resolution preserves the actual part and rejects escaping the package", () => {
  assert.equal(
    targets("xl/books/b.xml", "../sheets/one.xml"),
    "xl/sheets/one.xml",
  );
  assert.equal(targets("xl/book.xml", "/other/data.xml"), "other/data.xml");
  assert.equal(relPath("xl/books/b.xml"), "xl/books/_rels/b.xml.rels");
  for (const bad of [
    "../../other.xml",
    "https://example.com/book",
    "foo?download",
    "a#b",
    "%2e%2e/test",
    "file:test",
  ])
    assert.throws(() => targets("xl/workbook.xml", bad));
});

test("numeric edits leave attributes, untouched values, shared text and formula spelling intact", () => {
  const cells =
    '<c r="B1" s="5"><v>9</v></c><c r="C1"><f>B1*2</f><v>18</v></c><c r="D1" t="s"><v>9</v></c>';
  const updated = numericSpans(
    cells,
    new Map([
      ["B1", "12"],
      ["C1", "24"],
    ]),
  );
  assert.equal(
    updated,
    '<c r="B1" s="5"><v>12</v></c><c r="C1"><f>B1*2</f><v>24</v></c><c r="D1" t="s"><v>9</v></c>',
  );
  assert.equal(numericSpans(cells, new Map([["B1", "<v/>"]])), cells);
});

test("chart ranges address points by index including quoted names, singletons and horizontal series", () => {
  const a = chartRange("'A''s costs'!$B$4:$B$9");
  assert.equal(a.sheet, "A's costs");
  assert.equal(a.index("B7"), 3);
  assert.equal(a.index("C7"), undefined);
  assert.equal(chartRange("Sales!Y4:AB4").index("AA4"), 2);
  assert.equal(chartRange("Sales!B3").index("B3"), 0);
  for (const bad of [
    "Sales!B4:A4",
    "[other]Sales!C3",
    "Sales!B3:C4",
    "INDIRECT(A1)",
    "Sales!XFE1",
  ])
    assert.throws(() => chartRange(bad));
});

test("fail closed for mismatched or malformed opens, then reset on the next file", async () => {
  const page = {
    execute: async (id) =>
      id === "window.list" ? [{ doc: 3, active: true, window: 1 }] : undefined,
  };
  await gridcraft.open(page, "File.xlsx", "YWJj");
  assert.equal(gridcraft.canSaveOpened("File.xlsx"), false);
  await assert.rejects(
    gridcraft.transformSave(page, "File.xlsx", new Uint8Array([1])),
  );
  await gridcraft.open(page, "File.csv", "UEsDBA==");
  assert.equal(gridcraft.canSaveOpened("File.csv"), false);
  await assert.rejects(
    gridcraft.transformSave(page, "File.csv", new Uint8Array([1])),
  );
  await gridcraft.open(page, "File.csv", "YQ==");
  assert.equal(gridcraft.canSaveOpened("File.csv"), true);
  const bytes = new Uint8Array([49]);
  assert.equal(await gridcraft.transformSave(page, "File.csv", bytes), bytes);
  await assert.rejects(gridcraft.transformSave(page, "File.xlsx", bytes));
});

test("chart cache refresh selects the staged bytes or text before the original", async () => {
  const part = "xl/charts/chart1.xml";
  const book = { pkg: { text: async () => "Original" } };
  const changes = new Map();
  assert.equal(await chartXml(book, changes, part), "Original");
  changes.set(part, "Edited");
  assert.equal(await chartXml(book, changes, part), "Edited");
  const data = new TextEncoder().encode("!Edited in Seoul!").subarray(1, 16);
  changes.set(part, data);
  assert.equal(await chartXml(book, changes, part), "Edited in Seoul");
  for (const unsafe of [null, Uint8Array.of(255)]) {
    changes.set(part, unsafe);
    await assert.rejects(chartXml(book, changes, part));
  }
});
