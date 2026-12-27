// Run with node --experimental-transform-types --import <DOM preload> --test
// excel-charts.dom.test.mjs. The preload supplies DOMParser and XMLSerializer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openOpc } from "../craft-kit/opc.ts";
import { updateCharts } from "./excel-charts.ts";
import { readBook, relNS, sheetNS } from "./excel-package.ts";
import { workbookSource } from "./excel-save.ts";

const part = "xl/charts/chart1.xml",
  sheet = "xl/worksheets/sheet1.xml";
const drawing = "xl/drawings/drawing1.xml";
const chartRels = "xl/drawings/_rels/drawing1.xml.rels";
const links = (target) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNS}/image" Target="../media/image1.png"/><Relationship Id="rId2" Type="${relNS}/chart" Target="${target}"/></Relationships>`;
const chartNS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const chart = (title, column = "C", value = 1) =>
  `<c:chartSpace xmlns:c="${chartNS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:val><c:numRef><c:f>Sheet1!$${column}$2</c:f><c:numCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${value}</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;
const cells = (b, c) =>
  `<worksheet xmlns="${sheetNS}"><sheetData><row r="2"><c r="B2"><v>${b}</v></c><c r="C2"><v>${c}</v></c></row></sheetData></worksheet>`;

test("a newly named starter retains its default cell style on first save and reopen", async () => {
  const bytes = readFileSync("templates/Blank.xlsx");
  const file = "New workbook.xlsx";
  const source = await readBook(file, bytes);
  assert.equal(source.styles, "xl/styles.xml");
  assert.equal(source.sheets.get("Sheet1"), sheet);
  const xml = await source.pkg.text(sheet);
  const staged = await source.pkg.rewrite(
    new Map([
      [
        sheet,
        xml.replace(
          "<sheetData></sheetData>",
          '<sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData>',
        ),
      ],
    ]),
  );
  const save = await workbookSource(file, bytes, async () => bytes, true);
  assert.deepEqual(Buffer.from(await save(bytes)), bytes);
  const reopened = await readBook(file, await save(staged));
  assert.equal(reopened.styles, source.styles);
  assert.equal(
    await reopened.pkg.text(reopened.styles),
    await source.pkg.text(source.styles),
  );
  assert.match(
    await reopened.pkg.text(reopened.sheets.get("Sheet1")),
    /<c r="A1"><v>42<\/v><\/c>/,
  );
});

async function model() {
  const seed = await openOpc(readFileSync("templates/Blank.xlsx"));
  const types = "[Content_Types].xml";
  return seed.rewrite(
    new Map([
      [sheet, cells(2, 1)],
      [part, chart("Original")],
      [
        drawing,
        `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:c="${chartNS}" xmlns:r="${relNS}"><c:chart r:id="rId2"/></xdr:wsDr>`,
      ],
      [chartRels, links(`/${part}`)],
      [
        types,
        (await seed.text(types)).replace(
          "</Types>",
          `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`,
        ),
      ],
    ]),
  );
}

for (const foreign of [false, true])
  test(`two saves retain the staged title, range and refreshed cache on a ${foreign ? "foreign" : "matching"} package`, async () => {
    const baseline = await model();
    const pkg = await openOpc(baseline);
    const source = foreign
      ? await pkg.rewrite(
          new Map([
            ["customXml/item1.xml", "<original/>"],
            [chartRels, links("../charts/chart1.xml")],
          ]),
        )
      : baseline;
    const save = await workbookSource(
      "Chart.xlsx",
      source,
      async () => baseline,
    );
    const capture = async (xml, sheetXml) => {
      // GridCraft switches from package-absolute to owner-relative targets
      // when it regenerates a chart for a real chart.set title change.
      const staged = new Map([
        [part, xml],
        [chartRels, links("../charts/chart1.xml")],
      ]);
      if (sheetXml) staged.set(sheet, sheetXml);
      const result = await openOpc(await save(await pkg.rewrite(staged)));
      if (foreign)
        assert.equal(await result.text("customXml/item1.xml"), "<original/>");
      assert.equal(
        await result.text(chartRels),
        links(foreign ? "../charts/chart1.xml" : `/${part}`),
      );
      return result.text(part);
    };
    assert.equal(await capture(chart("Edited")), chart("Edited"));
    for (const [column, stale, current] of [
      ["C", 1, 13],
      ["B", 2, 29],
    ]) {
      for (const value of [stale, current]) {
        const input = chart("Edited", column, value);
        const output = await capture(input, cells(29, 13));
        assert.match(output, /<a:t>Edited<\/a:t>/);
        assert.ok(output.includes(`Sheet1!$${column}$2`));
        assert.ok(output.includes(`<c:v>${current}</c:v>`));
        if (value === current) assert.equal(output, input);
      }
    }
    assert.equal(
      await capture(chart("Edited", "B", 2), cells(2, 13)),
      chart("Edited", "B", 2),
    );
    assert.deepEqual(await save(baseline), source);
  });

test("a failing peer rejects the whole cache pass without discarding staged edits", async () => {
  const peer = "xl/charts/chart2.xml";
  const book = {
    sheets: new Map([["Sheet1", sheet]]),
    charts: [part, peer],
    pkg: { text: async () => chart("Original") },
  };
  const updates = new Map([
    ["Sheet1", new Map([["C2", { type: "n", text: "13" }]])],
  ]);
  for (const invalid of [
    null,
    Uint8Array.of(255),
    "<bad/>",
    chart("Bad").replace('idx="0"', 'idx="1"'),
  ]) {
    const staged = new TextEncoder().encode(chart("Edited"));
    const changes = new Map([
      [part, staged],
      [peer, invalid],
    ]);
    await assert.rejects(updateCharts(book, changes, updates));
    assert.equal(changes.get(part), staged);
    assert.equal(changes.get(peer), invalid);
  }
  const changes = new Map([
    [part, chart("Edited")],
    [peer, chart("Second")],
  ]);
  await updateCharts(book, changes, updates);
  assert.match(changes.get(part), /Edited.*<c:v>13<\/c:v>/);
  assert.match(changes.get(peer), /Second.*<c:v>13<\/c:v>/);
});

test("a chart link spelling change cannot hide a changed target, ID, mode or sibling", async () => {
  const baseline = await model();
  const pkg = await openOpc(baseline);
  const rels = links("../charts/chart1.xml");
  const original = rels.replace(
    "</Relationships>",
    '<Relationship Id="rIdLocal" Type="urn:custom" Target="extra.xml"/></Relationships>',
  );
  const source = await pkg.rewrite(
    new Map([
      [chartRels, original],
      ["xl/drawings/extra.xml", "<custom/>"],
    ]),
  );
  const save = await workbookSource("Chart.xlsx", source, async () => baseline);
  const change = async (value) =>
    save(
      await pkg.rewrite(
        new Map([
          [part, chart("New")],
          [chartRels, value],
        ]),
      ),
    );
  const result = await openOpc(await change(rels));
  assert.equal(await result.text(chartRels), original);
  assert.match(await result.text(part), /<a:t>New<\/a:t>/);
  for (const bad of [
    links("../charts/chart2.xml"),
    links("../../../charts/chart1.xml"),
    rels.replace("rId2", "rId3"),
    rels.replace('Id="rId2"', 'Id="rId2" TargetMode="External"'),
    rels.replace("image1", "image2"),
  ])
    await assert.rejects(change(bad));
});
