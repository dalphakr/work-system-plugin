import assert from "node:assert/strict";
import test from "node:test";
import {
  anchorPlace,
  clipRange,
  formats,
  sheetReference,
} from "./gridcraft.ts";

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
