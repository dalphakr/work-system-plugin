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

const base64 = (text) => Buffer.from(text, "latin1").toString("base64");
const ascii = (version) =>
  "  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\n" +
  version +
  "\r\n  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_1252\r\n";

test("CADCraft's web build saves DXF only", () => {
  assert.deepEqual(Object.keys(formats), ["dxf"]);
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
    /version AC1033, which CADCraft doesn't write/,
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
