import assert from "node:assert/strict";
import test from "node:test";
import {
  anchorPlace,
  drawingOf,
  dxfVersion,
  editsOnKey,
  formats,
  head,
  isBinaryDxf,
  saveRefusal,
} from "./cadcraft.ts";
import {
  base64Text,
  fontSample,
  fromBase64,
  isFont,
  sampleLines,
} from "./fonts.ts";
import { outputName } from "./outputs.ts";
import { parse, pick } from "./preferences.ts";
import {
  describeMissing,
  folderOf,
  pickFont,
  placeOf,
  placeOfUri,
  shxKey,
} from "./references.ts";

const base64 = (text) => Buffer.from(text, "latin1").toString("base64");
const ascii = (version) =>
  "  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\n" +
  version +
  "\r\n  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_1252\r\n";

test("CADCraft's web build saves DXF only", () => {
  assert.deepEqual(Object.keys(formats), ["dxf", "dwg"]);
  assert.equal(formats.dwg.save, undefined);
  assert.equal(formats.dxf.save, "app");
});

test("the DXF version comes from the header in text and binary files", () => {
  assert.equal(dxfVersion(head(base64(ascii("AC1015")))), "AC1015");
  assert.equal(dxfVersion(head(base64(ascii("AC1032")))), "AC1032");
  const binary =
    "AutoCAD Binary DXF\r\n\x1a\0\0\0SECTION\0\x02\0HEADER\0\x09\0$ACADVER\0\x01\0AC1018\0";
  assert.equal(dxfVersion(head(base64(binary))), "AC1018");
  assert.ok(isBinaryDxf(head(base64(binary))));
  assert.ok(!isBinaryDxf(head(base64(ascii("AC1015")))));
  assert.equal(
    dxfVersion(head(base64("  0\r\nSECTION\r\n  2\r\nENTITIES\r\n"))),
    null,
  );
  assert.equal(head("not base64!"), "");
});

test("only the start of a large file is decoded", () => {
  const text = ascii("AC1024") + "x".repeat(200_000);
  // Whole base64 groups: the first 65,536 bytes and the rest of their group.
  assert.equal(head(base64(text)).length, 65_538);
});

test("a file CADCraft can't give back unchanged is never saved over", () => {
  const clean = { version: "AC1015", skipped: 0, notes: [] };
  assert.equal(saveRefusal(clean), null);
  assert.equal(saveRefusal({ ...clean, version: "AC1032" }), null);
  assert.match(saveRefusal({ ...clean, version: "AC1009" }), /R11\/R12 DXF/);
  assert.match(saveRefusal({ ...clean, version: "AC1014" }), /R14 DXF/);
  assert.match(saveRefusal({ ...clean, version: null }), /DXF 2018/);
  // A version newer than CADCraft writes would be saved as another.
  assert.match(
    saveRefusal({ ...clean, version: "AC1033" }),
    /version AC1033, which CAD doesn't write/,
  );
  for (const version of ["AC1018", "AC1021", "AC1024", "AC1027"])
    assert.equal(saveRefusal({ ...clean, version }), null, version);
  assert.match(saveRefusal({ ...clean, skipped: 3 }), /left out 3 records/);
  assert.match(
    saveRefusal({
      ...clean,
      notes: ["DXF: 1 linetype has more than 12 dash elements."],
    }),
    /left out part of it.*linetype/,
  );
});

test("the file's drawing is found by its name in CADCraft", () => {
  const file = (index, title, path = null, active = false) => ({
    index,
    title,
    path,
    active,
    dirty: false,
    revision: 1,
  });
  const list = [file(0, "plan.dxf"), file(1, "Drawing1", null, true)];
  assert.equal(drawingOf(list, "plan.dxf")?.index, 0);
  assert.equal(drawingOf(list, "other.dxf"), undefined);
  // After a save its path names it.
  assert.equal(drawingOf([file(0, "x", "plan.dxf")], "plan.dxf")?.index, 0);
  // Two drawings of one name are not told apart.
  assert.equal(
    drawingOf([file(0, "plan.dxf"), file(1, "plan.dxf")], "plan.dxf"),
    undefined,
  );
});

test("a comment anchors to the selected objects and their space", () => {
  assert.deepEqual(anchorPlace("Model", ["1A3"], ["Line"]), {
    data: { space: "Model", handles: ["1A3"] },
    label: "Line 1A3",
  });
  assert.deepEqual(
    anchorPlace(
      "Layout1",
      ["2A", "2B", "2C", "2D", "2E"],
      ["Line", "Circle", "Line", "Hatch", "MText"],
    ),
    {
      data: { space: "Layout1", handles: ["2A", "2B", "2C", "2D", "2E"] },
      label: "Layout1 · 5 objects: Line, Circle, Hatch, …",
    },
  );
  assert.equal(anchorPlace("Model", [], []), null);
});

test("a large selection keeps its first handles within the anchor's size", () => {
  const handles = Array.from({ length: 5000 }, (_, i) =>
    (0x1000 + i).toString(16).toUpperCase(),
  );
  const place = anchorPlace(
    "Model",
    handles,
    handles.map(() => "Line"),
  );
  assert.ok(place);
  assert.equal(place.data.handles.length, 200);
  assert.ok(Buffer.byteLength(JSON.stringify(place.data)) < 4096);
  assert.equal(place.label, "5000 objects: Line");
});

test("a read-only drawing keeps the keys that only look", () => {
  const key = (key, mods = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...mods,
  });
  for (const k of ["ArrowLeft", "Escape", "Enter", "F7", "F8", "Shift"])
    assert.equal(editsOnKey(key(k)), false, k);
  for (const k of ["c", "a", "f"])
    assert.equal(editsOnKey(key(k, { metaKey: true })), false, k);
  for (const k of ["l", "Delete", "Backspace", " "])
    assert.equal(editsOnKey(key(k)), true, k);
  for (const k of ["v", "x", "z"])
    assert.equal(editsOnKey(key(k, { metaKey: true })), true, k);
  assert.equal(editsOnKey(key("a", { isComposing: true })), true);
});

test("an output keeps CADCraft's file name and never a path", () => {
  assert.equal(outputName("plan-Model.pdf"), "plan-Model.pdf");
  assert.equal(outputName("C:\\work\\part.dxf"), "part.dxf");
  assert.equal(outputName("/tmp/sheet A.png"), "sheet A.png");
  for (const bad of ["", "..", "dir/", "a\u0007b.dxf", "x".repeat(256)])
    assert.equal(outputName(bad), null, JSON.stringify(bad));
});

test("SHX names are looked up as CADCraft looks them up", () => {
  assert.equal(shxKey("romans.shx"), "romans.shx");
  assert.equal(shxKey("ROMANS"), "romans.shx");
  assert.equal(shxKey("C:\\Fonts\\GBCBIG.SHX"), "gbcbig.shx");
  assert.equal(shxKey("txt"), "txt.shx");
  for (const other of ["arial.ttf", "CADCraft Stroke", "", null, ".shx"])
    assert.equal(shxKey(other), null, String(other));
});

test("a font is read from the drawing's folder, else its only copy in the project", () => {
  const file = (project, path) => ({
    path,
    name: path.split("/").at(-1),
    resourceUri: `ws-file://${project}/${path.split("/").map(encodeURIComponent).join("/")}`,
  });
  const drawing = placeOfUri("ws-file://p1/plans/floor%20one.dxf");
  assert.deepEqual(drawing, { project: "p1", path: "plans/floor one.dxf" });
  const beside = file("p1", "plans/RomanS.shx");
  const elsewhere = file("p1", "fonts/romans.shx");
  const other = file("p2", "plans/romans.shx");
  assert.equal(
    pickFont("romans.shx", drawing, [elsewhere, beside, other]),
    beside,
  );
  assert.equal(pickFont("romans.shx", drawing, [elsewhere, other]), elsewhere);
  // Two copies elsewhere in the project: which one would be a guess.
  assert.equal(
    pickFont("romans.shx", drawing, [elsewhere, file("p1", "lib/romans.shx")]),
    null,
  );
  // Another project's font is never read.
  assert.equal(pickFont("romans.shx", drawing, [other]), null);
  assert.equal(folderOf("floor.dxf"), "");
  for (const bad of [
    undefined,
    "",
    "https://p1/a.dxf",
    "ws-file://p1/%E0%A4%A.dxf",
  ])
    assert.equal(placeOfUri(bad), null, String(bad));
});

test("without the file's URI its place is its name, or the place remembered with it", () => {
  const a = {
    path: "a/plan.dxf",
    name: "plan.dxf",
    resourceUri: "ws-file://p1/a/plan.dxf",
  };
  const b = {
    path: "plan.dxf",
    name: "plan.dxf",
    resourceUri: "ws-file://p2/plan.dxf",
  };
  assert.deepEqual(placeOf("plan.dxf", [a], null), {
    project: "p1",
    path: "a/plan.dxf",
  });
  assert.equal(placeOf("plan.dxf", [a, b], null), null);
  assert.deepEqual(
    placeOf("plan.dxf", [a, b], { project: "p2", path: "plan.dxf" }),
    { project: "p2", path: "plan.dxf" },
  );
  // A remembered place no longer listed is not used.
  assert.equal(
    placeOf("plan.dxf", [a, b], { project: "p3", path: "plan.dxf" }),
    null,
  );
});

test("the member's settings leave out the drawing, the host's and desktop paths", () => {
  const kept = pick(
    {
      showToolbar: false,
      historyLines: 6,
      docking: { hidden: [] },
      theme: "dark",
      interfaceLanguage: "uk",
      showFileTabs: true,
      recentFiles: ["/Users/a/b.dxf"],
      lastLispDir: "/Users/a",
      dialog: "options",
    },
    {
      PICKBOX: 7,
      OSMODE: 4133,
      GRIDUNIT: [1, 1],
      SNAPUNIT: [1, 1],
      SAVEFILEPATH: "/tmp",
      SAVETIME: 10,
      QNEWTEMPLATE: "/a.dwt",
      modelBackground: "#202830",
      theme: "dark",
      checkUpdatesAtStart: true,
    },
  );
  assert.deepEqual(kept, {
    version: 1,
    ui: { docking: { hidden: [] }, historyLines: 6 },
    options: { OSMODE: 4133, PICKBOX: 7, modelBackground: "#202830" },
  });
  assert.deepEqual(parse(JSON.stringify(kept)), kept);
  for (const bad of [null, "", "{", '{"version":2,"ui":{},"options":{}}'])
    assert.equal(parse(bad), null, String(bad));
});

test("the member hears which references the screen couldn't load", () => {
  const none = { linked: ["qa.shx"], missing: [], xrefs: [], images: [] };
  assert.equal(describeMissing(none), "");
  const text = describeMissing({
    linked: [],
    missing: ["romans.shx"],
    xrefs: [{ name: "part", path: "part.dxf", status: "Not Found" }],
    images: [{ name: "logo", path: "logo.png", status: "Not Found" }],
  });
  assert.match(text, /romans\.shx/);
  assert.match(text, /part\.dxf, logo\.png aren't shown/);
});

test("an SHX font opens as a sample drawing whose text uses it", () => {
  assert.ok(isFont("Fonts/RomanS.SHX"));
  assert.ok(!isFont("plan.dxf"));
  const dxf = fontSample("RomanS.SHX");
  assert.match(dxf, /\r\n {2}2\r\nSHX\r\n[\s\S]*\r\n {2}3\r\nromans\.shx\r\n/);
  for (const line of sampleLines)
    assert.ok(dxf.includes(`\r\n${line}\r\n`), line);
  assert.equal(dxf.match(/\r\nTEXT\r\n/g).length, sampleLines.length + 1);
  assert.ok(dxf.endsWith("  0\r\nEOF\r\n"));
  assert.throws(() => fontSample("arial.ttf"));
  assert.equal(Buffer.from(base64Text("ü"), "base64").toString("utf8"), "ü");
  assert.deepEqual([...new Uint8Array(fromBase64("AAH/"))], [0, 1, 255]);
});

test("printing never sends a partial drawing or a mislabeled export", async () => {
  const { printDrawing } = await import("./print.ts");
  const pdf = "%PDF-1.7";
  const page = {
    execute: async (command, params) => {
      assert.equal(command, "document.bytes");
      assert.deepEqual(params, { format: "pdf" });
      return { data: btoa(pdf), bytes: pdf.length };
    },
  };
  assert.deepEqual(await printDrawing(page), new TextEncoder().encode(pdf));
  await assert.rejects(
    printDrawing({
      execute: async () => ({
        data: btoa(pdf),
        bytes: pdf.length,
        warnings: ["missing layer"],
      }),
    }),
    /missing layer/,
  );
  await assert.rejects(
    printDrawing({ execute: async () => ({ data: btoa("DXF"), bytes: 3 }) }),
    /complete/,
  );
});

test("The five primary actions and grouped tools call native CADCraft commands", async () => {
  const { drawingTools, invokeTool } = await import("./commands.ts");
  assert.equal(
    new Set(drawingTools.map((t) => t.id)).size,
    drawingTools.length,
  );
  assert.deepEqual(
    drawingTools.filter((t) => t.placement === "toolbar").map((t) => t.label),
    ["Undo", "Redo", "Layers", "Properties", "Measure"],
  );
  assert.deepEqual(
    drawingTools
      .filter((t) => t.menu === "Drawing setup")
      .map((t) => t.command),
    ["Modeling", "ui.dialog.layers", "xref", "style", "dimstyle", "units"],
  );
  assert.deepEqual(
    drawingTools
      .filter((t) => t.menu === "Plot and publish")
      .map((t) => t.command),
    ["plot", "publish", "pdfbook", "pagesetup"],
  );
  const calls = [];
  const page = {
    request: (method, p) => calls.push([method, p]),
    execute: (method, p) => calls.push([method, p]),
  };
  for (const tool of drawingTools)
    await invokeTool(page, tool.command, "Project.DXF");
  await invokeTool(page, "Drawing version", "Project.DXF");
  assert.deepEqual(
    calls
      .filter(([method]) => method === "ui.workspace")
      .map(([, params]) => params.group),
    ["Modeling", "All commands", "Drawing version"],
  );
  assert.deepEqual(
    calls
      .filter(([method]) => method === "ui.menu.invoke")
      .map(([, params]) => params.command),
    [
      "ui.panel.layers",
      "ui.panel.properties",
      "dist",
      "ui.dialog.layers",
      "xref",
      "style",
      "dimstyle",
      "units",
      "plot",
      "publish",
      "pagesetup",
      "ui.dialog.find",
      "options",
      "ui.dialog.commands",
    ],
  );
  assert.deepEqual(
    calls.filter(([method]) => !method.startsWith("ui.")),
    [
      ["u", {}],
      ["redo", {}],
      ["pdfbook", { path: "Project.pdf" }],
    ],
  );
});

test("Only two distinct groups of small sheet text get preview enlargements", async () => {
  const { details } = await import("./preview.ts");
  const label = (x, y) => ({
    geometry: { insert: { x, y }, height: 2, value: "Example" },
  });
  const bounds = [
    [0, 0],
    [190, 85],
  ];
  const entries = [
    label(147, 70),
    label(147, 66),
    label(146, 10),
    label(165, 6),
  ];
  const windows = details(bounds, { entities: entries });
  assert.equal(windows.length, 2);
  assert.ok(windows[0][0][1] > windows[1][1][1]);
  assert.deepEqual(details(bounds, { entities: entries.slice(0, 3) }), []);
  assert.deepEqual(
    details(bounds, { entities: entries.map(() => label(55, 20)) }),
    [],
  );
  assert.deepEqual(details(bounds, {}), []);
});

test("CAD uses the same action IDs in the header and its overflow", async () => {
  const { drawingTools, invokeTool } = await import("./commands.ts");
  const { describeFileAction } = await import("../craft-kit/menu.ts");
  const actions = drawingTools.map((tool) => describeFileAction(tool));
  const primary = actions.filter((t) => t.placement === "toolbar");
  assert.deepEqual(
    primary.map((t) => t.icon),
    ["undo", "redo", "layers", "slidersHorizontal", "ruler"],
  );
  assert.deepEqual(
    primary.filter((t) => t.separator).map((t) => t.id),
    ["layers"],
  );
  assert.deepEqual(
    primary.filter((t) => t.presentation === "icon").map((t) => t.shortcut),
    ["⌘Z", "⇧⌘Z"],
  );
  assert.deepEqual(
    actions.filter((t) => t.menuIcon).map((t) => t.menuIcon),
    ["draftingCompass", "scrollText"],
  );
  assert.ok(actions.filter((t) => t.menu).every((t) => t.icon));
  assert.deepEqual(
    drawingTools.map((t) => describeFileAction(t, true).id),
    actions.map((t) => t.id),
  );
  const call = await invokeTool(
    { execute: (id, p) => [id, p] },
    "pdfbook",
    "Sheet.dwg",
  );
  assert.deepEqual(call, ["pdfbook", { path: "Sheet.pdf" }]);
});

test("CAD active tools follow panel visibility and the measured result", async () => {
  const { activeDrawingTools } = await import("./commands.ts");
  const ui = { showPalettes: true, webPalette: "properties" };
  assert.deepEqual(activeDrawingTools({ ui }), ["properties"]);
  assert.deepEqual(
    activeDrawingTools({
      ui: { ...ui, webPalette: "layers" },
      measuring: true,
    }),
    ["layers", "measure"],
  );
  assert.deepEqual(
    activeDrawingTools({ ui: { ...ui, showPalettes: false }, measuring: true }),
    ["measure"],
  );
  assert.deepEqual(activeDrawingTools({ ui: {} }), []);
  assert.deepEqual(
    activeDrawingTools({ ui: { ...ui, webPalette: "blocks" } }),
    [],
  );
});
