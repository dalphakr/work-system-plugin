import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cadcraft } from "./cadcraft.ts";
import { openDxf, saveDxf } from "./dxf-save.ts";
import { readDxf } from "./dxf-tags.ts";

const buf = (s) => new TextEncoder().encode(s);
const pairs = (...items) => `${items.join("\r\n")}\r\n`;
function drawing({
  x = 1,
  foreign = false,
  reactor = "",
  entities,
  other = "",
  header = "",
  version = "AC1032",
  owner = "1F",
} = {}) {
  const line =
    pairs(0, "LINE", 5, "A") +
    reactor +
    pairs(
      330,
      owner,
      100,
      "AcDbEntity",
      8,
      "0",
      100,
      "AcDbLine",
      10,
      x,
      20,
      3,
      30,
      0,
      11,
      x + 10,
      21,
      12,
      31,
      0,
    );
  return buf(
    pairs(
      0,
      "SECTION",
      2,
      "HEADER",
      9,
      "$ACADVER",
      1,
      version,
      9,
      "$HANDSEED",
      5,
      "200",
      9,
      "$EXTMIN",
      10,
      x,
      20,
      3,
      30,
      0,
    ) +
      header +
      (foreign
        ? pairs(
            9,
            "$USERI2",
            70,
            1247,
            9,
            "$CUSTOMPROPERTYTAG",
            1,
            "Drawing code",
            9,
            "$CUSTOMPROPERTY",
            1,
            "B-23",
          )
        : "") +
      pairs(
        0,
        "ENDSEC",
        0,
        "SECTION",
        2,
        "TABLES",
        0,
        "LAYER",
        5,
        "5F",
        2,
        "0",
        0,
        "BLOCK_RECORD",
        5,
        owner,
        2,
        "*Model_Space",
        0,
        "ENDSEC",
        0,
        "SECTION",
        2,
        "ENTITIES",
      ) +
      (entities ?? line) +
      (foreign ? pairs(1001, "OTHER", 1000, "품질 검사", 1004, "00AAFF") : "") +
      pairs(0, "ENDSEC", 0, "SECTION", 2, "OBJECTS") +
      other +
      pairs(0, "ENDSEC", 0, "EOF"),
  );
}
const group = pairs(102, "{ACAD_REACTORS", 330, "BB", 102, "}");
const members = pairs(0, "GROUP", 5, "BB", 340, "A");
const opaque = pairs(0, "XRECORD", 5, "CC", 310, "0011223344", 1, "Later");
test("the project template opens as a native, empty metric drawing", () => {
  const file = JSON.parse(readFileSync(new URL("plugin.json", import.meta.url)))
    .extensions["work-system"].fileTypes;
  const primary = file.filter((t) => t.preferred);
  assert.equal(primary.length, 1);
  const bytes = readFileSync(new URL(primary[0].template, import.meta.url));
  const d = readDxf(bytes);
  assert.equal(d.version, "AC1032");
  assert.equal(d.binary, false);
  assert.equal(d.headers.get("$INSUNITS").tags[1].value, "4");
  assert.equal(d.headers.get("$MEASUREMENT").tags[1].value, "1");
  assert.equal(d.entities.size, 0);
  assert.ok(
    d.records.some(
      (g) =>
        g.kind === "BLOCK_RECORD" &&
        g.tags.some((t) => t.value.toLowerCase() === "*model_space"),
    ),
  );
  assert.doesNotMatch(
    bytes.toString(),
    /\$LASTSAVEDBY|\/Users\/|\\Users\\|https?:|@|\$PROJECTNAME/i,
  );
});
test("moves preserve the complete original header, reactor, dictionary data and XDATA across saves and undo", () => {
  const original = { foreign: true, reactor: group, other: members + opaque };
  const source = drawing(original);
  const base = openDxf(source, drawing({ owner: "21" }));
  for (const x of [4, 9, 4, 1]) {
    const result = saveDxf(base, drawing({ x, owner: "21" }));
    assert.deepEqual(result, drawing({ ...original, x }));
    if (x === 1) assert.equal(result, source);
  }
});
test("changing a constrained line or erasing a referenced line is unsafe", () => {
  const base = openDxf(
    drawing({
      reactor: group,
      other: pairs(0, "ACAD_PROXY_OBJECT", 5, "BB", 330, "A"),
    }),
    drawing(),
  );
  assert.throws(() => saveDxf(base, drawing({ x: 6 })), /constrained/);
  assert.throws(() => saveDxf(base, drawing({ entities: "" })), /cannot map/);
});
test("a missing or reassigned handle and a new drawing version fail closed", () => {
  const b = openDxf(drawing(), drawing());
  assert.throws(() => openDxf(drawing(), drawing({ entities: "" })), /handle/);
  assert.throws(() => saveDxf(b, drawing({ version: "AC1018" })), /version/);
  assert.throws(
    () => saveDxf(b, drawing({ entities: pairs(0, "CIRCLE", 5, "A", 40, 12) })),
    /cannot map/,
  );
  assert.throws(
    () => openDxf(drawing({ other: pairs(0, "XRECORD", 5, "00a") }), drawing()),
    /Duplicate/,
  );
  assert.throws(() => saveDxf(b, drawing({ other: opaque })), /cannot map/);
  assert.throws(
    () => saveDxf(b, drawing({ header: pairs(9, "$INSUNITS", 70, 1) })),
    /cannot map/,
  );
});
test("insert maps owner and advances only the original handle seed", () => {
  const add = pairs(
    0,
    "CIRCLE",
    5,
    "200",
    330,
    "21",
    8,
    "0",
    10,
    1,
    20,
    2,
    40,
    4,
  );
  const before = { entities: "", owner: "21" };
  const result = saveDxf(
    openDxf(drawing({ entities: "", other: opaque }), drawing(before)),
    drawing({ ...before, entities: add }),
  );
  const expected = drawing({
    entities: add.replace("330\r\n21", "330\r\n1F"),
    other: opaque,
  });
  assert.equal(
    new TextDecoder().decode(result),
    new TextDecoder().decode(expected).replace("200", "201"),
  );
});
test("an edit to an unmapped or unknown entity cannot become a deletion", () => {
  const unknown = (x) =>
    drawing({ entities: pairs(0, "CUSTOM_SHAPE", 5, "A", 10, x, 310, "BEEF") });
  const b = openDxf(unknown(1), unknown(1));
  assert.throws(() => saveDxf(b, unknown(5)));
  assert.throws(() => saveDxf(b, drawing({ entities: "" })));
});
test("invalid records, duplicate header versions and inconsistent source bytes stay protected", () => {
  assert.throws(() => readDxf(drawing().slice(0, -8)));
  assert.throws(() =>
    readDxf(drawing({ header: pairs(9, "$ACADVER", 1, "AC1032") })),
  );
  assert.throws(() => readDxf(buf("AC1032\0\0DWG")));
  assert.throws(() =>
    readDxf(
      drawing({ other: pairs(0, "DICTIONARY", 5, "C", 3, "ACAD_SIGNATURE") }),
    ),
  );
  assert.throws(() =>
    saveDxf(openDxf(drawing({ x: 4 }), drawing()), drawing({ x: 5 })),
  );
});
test("no linked write for a DWG, a wrong suffix or an unopened DXF", async () => {
  assert.equal(cadcraft.canSaveOpened("map.dwg"), false);
  await assert.rejects(cadcraft.open({}, "map.dxf", btoa("AC1032")), /match/);
  await assert.rejects(cadcraft.transformSave({}, "map.dwg", drawing()));
  await assert.rejects(cadcraft.transformSave({}, "map.dxf", drawing()));
});
