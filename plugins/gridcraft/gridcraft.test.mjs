import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { describeFileAction, fileActions } from "../craft-kit/menu.ts";
import {
  anchorPlace,
  clipRange,
  displayAccess,
  formats,
  gridcraft,
  sheetReference,
} from "./gridcraft.ts";
import { hangulSubset } from "./hangul-font.ts";
import { editingActions } from "./header.ts";
import { koreanPdf } from "./korean-pdf.ts";
import { gridPreferences } from "./preferences.ts";
import { exportWorkbook, insertPicture, outputType } from "./workbook-io.ts";
import { workbookTools } from "./workbook-tools.ts";

test("a comment label names the sheet as a formula would", () => {
  assert.equal(sheetReference("Data", "B2:C3"), "Data!B2:C3");
  assert.equal(sheetReference("요약", "B4"), "요약!B4");
  assert.equal(sheetReference("Q1 Plan", "A1"), "'Q1 Plan'!A1");
  assert.equal(sheetReference("Bob's", "A1"), "'Bob''s'!A1");
  // Names that read as a cell or start with a digit need quotes.
  assert.equal(sheetReference("AB12", "A1"), "'AB12'!A1");
  assert.equal(sheetReference("R1C1", "A1"), "'R1C1'!A1");
  assert.equal(sheetReference("2026", "A1"), "'2026'!A1");
});

test("a comment anchors to the sheet and selection", () => {
  assert.deepEqual(anchorPlace("Data", "B2:C3,E5"), {
    data: { sheet: "Data", range: "B2:C3,E5" },
    label: "Data!B2:C3,E5",
  });
});

test("a large selection keeps its first areas in the anchor", () => {
  const areas = Array.from({ length: 800 }, (_, i) => `A${i + 1}`);
  const place = anchorPlace("Data", areas.join(","));
  assert.ok(place);
  assert.ok(JSON.stringify(place.data).length <= 3800);
  assert.ok(areas.join(",").startsWith(place.data.range));
  assert.equal(place.label.length, 200);
  assert.ok(place.label.endsWith("…"));
  assert.equal(anchorPlace("x".repeat(4000), "A1"), null);
});

test("the Agent's view of a selection is clipped to its top-left corner", () => {
  assert.equal(clipRange("B2:C3", 20, 10), "B2:C3");
  assert.equal(clipRange("A1:AZ500", 20, 10), "A1:J20");
  assert.equal(clipRange("$C$9:$A$1", 20, 10), "A1:C9");
  assert.equal(clipRange("Z5", 20, 10), "Z5:Z5");
  assert.equal(clipRange("Y1:AH2,B2", 20, 10), "Y1:AH2");
  assert.equal(clipRange("A:A", 20, 10), null);
});

test("GridCraft writes only the types it can save", () => {
  const saved = Object.entries(formats)
    .filter(([, format]) => format.save)
    .map(([type]) => type);
  assert.deepEqual(saved, ["xlsx", "xlsm", "xltx", "xltm", "csv", "tsv"]);
  assert.equal(formats.xlsx.save, "app");
});

async function spreadsheet() {
  const calls = [];
  const files = [];
  const book = {
    activeCell: "B2",
    selection: "B2:C3,E5",
    activeSheet: 0,
    undo: [],
    redo: [],
    sheets: [{ name: "Budget" }],
  };
  const active = { doc: 42, window: 1, active: true };
  const page = {
    uiInspect: async () => ({}),
    docInspect: async () => book,
    async execute(id, input) {
      if (id === "file.open") return;
      if (id === "window.list") return [active];
      calls.push({ id, input });
      return { bytes: 3, base64: "AP+A" };
    },
  };
  await gridcraft.open(page, "Plan.XLSX", "source");
  const workspace = {
    resourceUri: "ws-file://work/Plan.XLSX",
    async exportFile(name, bytes) {
      files.push([name, ...bytes]);
      return true;
    },
  };
  const send = (type) =>
    exportWorkbook(page, workspace, "Plan.XLSX", type, () => true);
  return { book, active, page, workspace, calls, files, send };
}

test("one export per command with exact engine bytes and a separate filename", async () => {
  const { send, calls, files } = await spreadsheet();
  for (const format of [
    "xlsx",
    "xlsm",
    "xltx",
    "xltm",
    "csv",
    "tsv",
    "html",
    "json",
  ]) {
    assert.equal(await send(format), true);
    assert.deepEqual(calls.splice(0), [
      { id: "file.saveBytes", input: { format } },
    ]);
    const output = format === "xlsx" ? "Plan export.xlsx" : `Plan.${format}`;
    assert.deepEqual(files.splice(0), [[output, 0, 255, 128]]);
  }
});

test("PDF uses print bytes once, preserving the full selection and sheet scope", async () => {
  const { calls, files, send } = await spreadsheet();
  await send("pdf");
  await send("selection");
  await send("all");
  assert.deepEqual(calls, [
    { id: "file.print", input: { sheets: "active" } },
    { id: "file.print", input: { sheets: "active", range: "B2:C3,E5" } },
    { id: "file.print", input: { sheets: "all" } },
  ]);
  assert.deepEqual(
    files.map(([name]) => name),
    ["Plan.pdf", "Plan selection.pdf", "Plan workbook.pdf"],
  );
});

test("no silent whole-sheet fallback, incomplete output, or retry after cancel", async () => {
  const { book, page, workspace, calls, files, send } = await spreadsheet();
  book.selection = null;
  await assert.rejects(send("selection"), /Select cells/);
  assert.deepEqual(calls, []);
  workspace.exportFile = async () => false;
  assert.equal(await send("all"), false);
  assert.equal(calls.length, 1);
  const execute = page.execute;
  page.execute = (id, params) =>
    id === "file.print" ? { bytes: 4, base64: "AP+A" } : execute(id, params);
  await assert.rejects(send("all"), /complete file/);
  assert.deepEqual(files, []);
});

test("an unrelated workbook in GridCraft cannot export or save as the project file", async () => {
  const { page, active, calls, files, send } = await spreadsheet();
  active.doc++;
  await assert.rejects(send("csv"), /project workbook/);
  await assert.rejects(gridcraft.save(page), /project workbook/);
  await assert.rejects(gridcraft.encode(page, "csv"), /project workbook/);
  assert.deepEqual([calls, files], [[], []]);
});

test("no export during an edit, or when the host switched files during encoding", async () => {
  const { page, workspace, calls, files, send } = await spreadsheet();
  page.uiInspect = async () => ({ editor: { draft: "42" } });
  await assert.rejects(send("pdf"), /Finish editing/);
  assert.deepEqual(calls, []);
  page.uiInspect = async () => ({});
  assert.equal(
    await exportWorkbook(
      page,
      workspace,
      "Plan.XLSX",
      "xlsx",
      () => calls.length === 0,
    ),
    false,
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(files, []);
});

test("project pictures require one current same-project selection and a writable target", async () => {
  const { page, workspace, calls } = await spreadsheet();
  let reads = 0;
  workspace.projectFile = async () => {
    reads++;
    return new File(["bad"], "icon.png");
  };
  const file = { fileId: "ws-file://work/icon.png", fileName: "icon.png" };
  const insert = (files, writable = () => true) =>
    insertPicture(
      page,
      workspace,
      { selectFiles: async () => files },
      writable,
    );
  await insert([]);
  await insert([file], () => false);
  await assert.rejects(insert([file, file]), /Choose one/);
  for (const fileId of [
    "ws-file://other/icon.png",
    "ws-file://work/icon.png?ref=abc",
    "https://work/icon.png",
  ])
    await assert.rejects(insert([{ ...file, fileId }]), /this project/);
  let writable = true;
  await insertPicture(
    page,
    workspace,
    {
      selectFiles: async () => {
        writable = false;
        return [file];
      },
    },
    () => writable,
  );
  assert.equal(reads, 0);
  await assert.rejects(insert([file]), /valid PNG or JPEG/);
  assert.equal(reads, 1);
  assert.deepEqual(calls, []);
});

test("device preferences keep editing options without author, history or dictionary", () => {
  const values = new Map();
  const store = gridPreferences({
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
  });
  store.setItem(
    "gridcraft.ui",
    JSON.stringify({
      ribbonCollapsed: true,
      recent: ["private.xlsx"],
      autosave: true,
    }),
  );
  store.setItem(
    "gridcraft.prefs",
    JSON.stringify({
      formulaBar: false,
      userName: "Author",
      userDictionary: ["word"],
    }),
  );
  store.setItem("other", "{}");
  assert.equal(values.size, 2);
  assert.deepEqual(JSON.parse(store.getItem("gridcraft.ui")), {
    ribbonCollapsed: true,
  });
  assert.deepEqual(JSON.parse(values.get("gridcraft.prefs")), {
    formulaBar: false,
  });
  values.set("gridcraft.ui", "broken");
  assert.equal(store.getItem("gridcraft.ui"), null);
  assert.equal(gridPreferences().getItem("gridcraft.ui"), null);
  assert.equal(outputType("selection"), "selection");
  assert.equal(outputType("toString"), "xlsx");
  assert.equal(outputType(null), "xlsx");
});

// The classic xref and plain page operators emitted by GridCraft 0.20.0.
// Write objects out of numeric order as the real engine does.
function sheetPdf(text) {
  let pdf = "%PDF-1.7\n";
  const offsets = ["0000000000 65535 f "];
  function object(id, body) {
    offsets[id] = `${String(pdf.length).padStart(10, "0")} 00000 n `;
    pdf += `${id} 0 obj\n${body}\nendobj\n`;
  }
  object(
    3,
    "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UTF16-H /DescendantFonts [6 0 R] >>",
  );
  object(4, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  object(
    5,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R /F14 3 0 R >> >> /Contents 4 0 R >>",
  );
  object(
    6,
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>",
  );
  object(7, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Kids [5 0 R] /Count 1 >>");
  return Buffer.from(
    `${pdf}xref\n0 8\n${offsets.join("\n")}\ntrailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`,
  );
}
const koreanFace = () =>
  readFileSync(new URL("./fonts/GothicA1-Regular.ttf", import.meta.url));

test("the Korean subset keeps cell positions and exposes the original Unicode text", () => {
  const origin = "1 0 0 1 51.9 642.92 Tm";
  const source = sheetPdf(
    `BT\n/F14 11 Tf\n${origin}\n<C11CC6B8> Tj\n/F1 11 Tf\n( ) Tj\n/F14 11 Tf\n<CEA0D398C778> Tj\nET\n`,
  );
  const fixed = koreanPdf(source, koreanFace);
  const output = Buffer.from(fixed).toString("latin1");
  assert.ok(output.includes(origin));
  assert.ok(output.includes("/FKR 11 Tf"));
  assert.ok(output.includes("/F1 11 Tf\n( ) Tj"));
  assert.ok(output.includes("/ToUnicode"));
  assert.ok(output.includes("/FontFile2"));
  assert.ok(output.includes("/DW 1000"));
  assert.ok(output.includes("<00010002> Tj"));
  assert.ok(output.includes("<000400050003> Tj"));
  for (const [i, char] of [..."서울인캠페"].entries())
    assert.ok(
      output.includes(
        `<000${i + 1}> <${char.charCodeAt(0).toString(16).toUpperCase()}>`,
      ),
    );
  assert.ok(fixed.length < 20000);
  const xref = Number(output.match(/startxref\n(\d+)/)[1]);
  const table = output.slice(xref).split("\n");
  assert.equal(table[0], "xref");
  assert.equal(table[1], "0 13");
  for (let i = 1; i <= 12; i++)
    assert.ok(
      output.startsWith(`${i} 0 obj\n`, Number(table[i + 2].slice(0, 10))),
    );
  assert.equal(koreanPdf(fixed, koreanFace), fixed);
});

test("only Korean runs switch fonts, even when Han and Hangul share a string", () => {
  const mixed = sheetPdf(
    "BT\n/F14 10 Tf\n1 0 0 1 0 0 Tm\n<4E2DAC005B57> Tj\nET\n",
  );
  const output = Buffer.from(koreanPdf(mixed, koreanFace)).toString("latin1");
  assert.ok(output.includes("/F14 3 0 R /FKR 8 0 R"));
  assert.ok(
    output.includes("<4E2D> Tj\n/FKR 10 Tf\n<0001> Tj\n/F14 10 Tf\n<5B57> Tj"),
  );
  const noKorean = sheetPdf(
    "BT\n/F1 11 Tf\n(Campaign) Tj\n/F14 11 Tf\n<4E2D> Tj\nET\n",
  );
  assert.equal(
    koreanPdf(noKorean, () => assert.fail("unexpected font read")),
    noKorean,
  );
});

test("Gothic A1 resolves all 11,172 precomposed syllables and their components", () => {
  const subset = hangulSubset(
    koreanFace(),
    Array.from({ length: 11172 }, (_, i) => 0xac00 + i),
  );
  const font = new DataView(subset.buffer);
  let sum = 0;
  for (let i = 0; i < subset.length; i += 4)
    sum = (sum + font.getUint32(i)) >>> 0;
  assert.equal(sum, 0xb1b0afba);
  const tables = new Map();
  for (let i = 12; i < 12 + font.getUint16(4) * 16; i += 16)
    tables.set(
      String.fromCharCode(...subset.slice(i, i + 4)),
      font.getUint32(i + 8),
    );
  const loca = tables.get("loca");
  for (let glyph = 1; glyph <= 11172; glyph++) {
    assert.ok(
      font.getUint32(loca + 4 * glyph) < font.getUint32(loca + 4 * (glyph + 1)),
    );
  }
});

test("printing asks for all sheets and rejects an incomplete byte count", async () => {
  const { printWorkbook } = await import("./print.ts");
  const execute = async (command, params) => {
    assert.equal(command, "file.print");
    assert.deepEqual(params, { sheets: "all" });
    return { base64: btoa("%PDF-1.7"), bytes: 300, pages: 2 };
  };
  await assert.rejects(printWorkbook({ execute }), /complete/);
});

test("the header dispatches native actions only to its own workbook", async () => {
  const { page, active } = await spreadsheet();
  const calls = [];
  page.request = async (method, params) => calls.push([method, params]);
  await displayAccess(page, false);
  assert.deepEqual(calls.shift(), [
    "ui.workSystemAccess",
    { doc: 42, readOnly: false },
  ]);
  let pictures = 0;
  const commands = editingActions(
    page,
    () => true,
    false,
    (task) => task(),
    async () => {
      pictures++;
    },
  );
  assert.equal(new Set(commands.map(({ id }) => id)).size, commands.length);
  assert.deepEqual(
    commands.filter((c) => c.separator).map((c) => c.id),
    [
      "row-above",
      "chart",
      "text-color",
      "conditional",
      "validation",
      "recalculate",
    ],
  );
  const insert = commands.filter((c) => c.menu === "Insert");
  assert.equal(describeFileAction(insert[0]).menuIcon, "plus");
  assert.equal(describeFileAction(insert[0], true).icon, "plus");
  assert.deepEqual(
    insert.map((c) => describeFileAction(c).icon),
    [
      "betweenHorizontalStart",
      "betweenHorizontalEnd",
      "betweenVerticalStart",
      "betweenVerticalEnd",
      "chartColumn",
      "imagePlus",
      "link",
    ],
  );
  assert.equal(describeFileAction(insert.at(-1)).shortcut, "⌘K");
  for (const [id, icon, legacy] of [
    ["bold", "letterText", "format"],
    ["sort-asc", "table2", "table"],
    ["insert-project-picture", "imagePlus", "image"],
  ]) {
    const action = commands.find((c) => c.id === id);
    assert.equal(describeFileAction(action).icon, icon);
    assert.equal(describeFileAction(action, true).icon, legacy);
  }
  const groups = new Set();
  for (const command of commands) {
    if (command.placement === "toolbar")
      groups.add(command.menu ?? command.label);
    await command.run();
    if (command.id === "insert-project-picture") {
      assert.equal(pictures, 1);
      assert.equal(calls.length, 0);
    } else {
      assert.deepEqual(calls.splice(0), [
        ["ui.workSystem", { doc: 42, action: command.id }],
      ]);
    }
  }
  assert.deepEqual([...groups], ["Undo", "Redo", "Insert", "Format", "Data"]);
  active.doc++;
  await assert.rejects(
    commands.find((c) => c.id === "row-above").run(),
    /project workbook/,
  );
  assert.equal(calls.length, 0);
});

test("a delayed header action cannot edit after revocation", async () => {
  const { page } = await spreadsheet();
  let writable = true;
  const access = () => writable;
  const run = (task) => task();
  const actions = editingActions(page, access, false, run);
  assert.ok(!actions.some(({ id }) => id === "insert-project-picture"));
  const calls = [];
  page.request = async (method, params) => calls.push([method, params]);
  const outstanding = actions.find((c) => c.id === "bold").run();
  writable = false;
  await displayAccess(page, true);
  await outstanding;
  for (const item of actions) await item.run();
  assert.deepEqual(editingActions(page, access, false, run), []);
  writable = true;
  for (const item of editingActions(page, access, true, run)) {
    assert.ok(item.disabled);
    await item.run();
  }
  assert.deepEqual(calls, [
    ["ui.workSystemAccess", { doc: 42, readOnly: true }],
  ]);
});

function menuState(target = "frame") {
  return {
    target,
    busy: false,
    undo: false,
    redo: true,
    frozen: false,
    protected: false,
    bold: true,
    italic: false,
    underline: false,
    strike: false,
    wrap: false,
    colors: Array(70).fill("#123456"),
    text: 14,
    fill: -1,
  };
}

test("Sheet registers guarded theme choices, real menu operations and the complete flat fallback", async () => {
  const { page } = await spreadsheet();
  const calls = [];
  page.request = async (method, params) => calls.push([method, params]);
  const state = menuState();
  const actions = (legacy = false) =>
    editingActions(
      page,
      () => true,
      false,
      (task) => task(),
      async () => {},
      state,
      legacy,
    );
  const list = actions();
  const item = (id) => list.find((c) => c.id === id);
  assert.ok(list.length + 11 <= 256);
  assert.equal(new Set(list.map((c) => c.id)).size, list.length);
  assert.deepEqual(
    list.filter((c) => c.menuRow).map((c) => [c.icon, c.shortcut]),
    [
      ["bold", "⌘B"],
      ["italic", "⌘I"],
      ["underline", "⌘U"],
      ["strikethrough", "⇧⌘X"],
    ],
  );
  assert.equal(item("bold").menuIcon, "letterText");
  assert.equal(item("sort-asc").menuIcon, "table2");
  assert.equal(item("sort-asc").icon, "arrowDownAZ");
  assert.equal(item("filter").shortcut, "⇧⌘F");
  for (const [name, selected] of [
    ["Text color", "text-color-14"],
    ["Fill color", "fill-color-reset"],
  ]) {
    const palette = list.filter((c) => c.menuPath?.[0].label === name);
    assert.equal(palette.length, 72);
    assert.deepEqual(
      palette.filter((c) => c.checked).map((c) => c.id),
      [selected],
    );
    assert.deepEqual(
      ["Theme colors", "Standard colors"].map(
        (g) => palette.filter((c) => c.swatchGroup === g).length,
      ),
      [60, 10],
    );
  }
  for (const id of ["undo", "freeze-none"]) {
    assert.equal(item(id).disabled, true);
    await item(id).run();
  }
  assert.equal(calls.length, 0);
  for (const id of [
    "text-color-14",
    "fill-color-reset",
    "alignment-left",
    "borders-more",
    "freeze-row",
    "fill-color-more",
  ]) {
    await item(id).run();
    assert.deepEqual(calls.shift(), [
      "ui.workSystem",
      { doc: 42, action: id, target: "frame" },
    ]);
  }
  const flat = actions(true);
  assert.equal(flat.length, 31);
  assert.equal(
    flat.some((c) => c.menuPath || c.swatch || c.menuRow),
    false,
  );
  await flat.find((c) => c.id === "text-color").run();
  assert.equal(calls.shift()[1].action, "text-color");
  state.busy = true;
  assert.ok(actions().every((c) => c.disabled));
});

test("a programmatic range change rebinds an identical palette without retargeting stale callbacks", async (t) => {
  const { page, workspace } = await spreadsheet();
  const events = new EventTarget();
  const calls = [];
  const notices = [];
  let target = "D5";
  const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));
  const change = () => events.dispatchEvent(new Event("gridcraft:menu-change"));
  const chip = () => fileActions().find((c) => c.id === "fill-color-6");
  const flat = () => fileActions(true).find((c) => c.id === "fill-color");
  const descriptions = () =>
    fileActions().map((item) => describeFileAction(item));
  page.request = async (method, params) => {
    if (method === "ui.workSystemMenu") return menuState(target);
    assert.equal(method, "ui.workSystem");
    calls.push(params);
    if (params.target !== target)
      throw Error("The selection changed. Open the menu again.");
  };
  const tools = workbookTools(
    page,
    "Book.xlsx",
    { ...workspace, notice: (text) => notices.push(text) },
    undefined,
    events,
  );
  t.after(() => tools.remove());
  tools.readOnly(false);
  assert.equal(chip(), undefined);
  await nextFrame();
  const previous = chip(),
    previousFlat = flat(),
    before = descriptions();
  assert.ok(previous && previousFlat);
  target = "D5:D9";
  change();
  await nextFrame();
  assert.deepEqual(descriptions(), before);
  assert.notEqual(chip(), previous);
  assert.notEqual(flat(), previousFlat);
  await previous.run();
  await previousFlat.run();
  assert.deepEqual(calls, []);
  await chip().run();
  assert.deepEqual(calls, [
    { doc: 42, action: "fill-color-6", target: "D5:D9" },
  ]);
  assert.deepEqual(notices, []);
  // A change racing dispatch must still fail the engine check. Never replay
  // the rejected command on the new selection.
  const registered = chip();
  target = "E7";
  await registered.run();
  await nextFrame();
  assert.deepEqual(notices, ["The selection changed. Open the menu again."]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].target, "D5:D9");
  const pending = chip().run();
  tools.readOnly(true);
  await pending;
  assert.equal(calls.length, 2);
  assert.equal(chip(), undefined);
});

test("late menu snapshots cannot supersede a newer binding or revive a closed workbook", async (t) => {
  const { page, workspace } = await spreadsheet();
  const events = new EventTarget();
  const earlier = Promise.withResolvers();
  const later = Promise.withResolvers();
  const requests = [earlier, later];
  const sent = [];
  page.request = async (method, params) => {
    if (method === "ui.workSystemMenu")
      return requests.shift()?.promise ?? menuState("B2:B4");
    sent.push(params);
  };
  const tools = workbookTools(page, "Book.xlsx", workspace, undefined, events);
  t.after(() => tools.remove());
  tools.readOnly(false);
  events.dispatchEvent(new Event("gridcraft:menu-change"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  later.resolve(menuState("B2:B4"));
  await new Promise((resolve) => setImmediate(resolve));
  const captured = fileActions().find((item) => item.id === "fill-color-6");
  assert.ok(captured);
  earlier.resolve(menuState("A1"));
  await new Promise((resolve) => setImmediate(resolve));
  await captured.run();
  assert.deepEqual(sent, [
    { doc: 42, action: "fill-color-6", target: "B2:B4" },
  ]);
  tools.remove();
  events.dispatchEvent(new Event("gridcraft:menu-change"));
  await captured.run();
  assert.equal(sent.length, 1);
  assert.deepEqual(fileActions(), []);
});
