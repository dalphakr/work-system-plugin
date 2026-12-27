import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { openOpc } from "../craft-kit/opc.ts";
import { checkPackage } from "./package-format.ts";
import {
  mainPart,
  mergeLinks,
  relPath,
  resolvePart,
  uniqueId,
} from "./presentation-package.ts";

const manifest = JSON.parse(
  await readFile(new URL("plugin.json", import.meta.url)),
);
const types = manifest.extensions["work-system"].fileTypes;
const starter = await readFile(
  new URL("templates/Blank.pptx", import.meta.url),
);

test("only the six PowerPoint handlers are preferred and only PPTX has a starter", async () => {
  assert.deepEqual(
    types
      .filter((t) => t.preferred)
      .map((t) => t.extension)
      .sort(),
    ["pot", "potx", "pps", "ppsx", "ppt", "pptx"],
  );
  assert.equal(types[0].name, "Slides presentation");
  assert.equal(types[0].extension, "pptx");
  assert.equal(types[0].kind, "file");
  assert.equal(types[0].template, "templates/Blank.pptx");
  assert.deepEqual(
    types.filter((t) => t.template),
    [types[0]],
  );
  assert.equal(
    manifest.version,
    JSON.parse(await readFile(new URL("package.json", import.meta.url)))
      .version,
  );
});

test("the blank is a one-slide PowerPoint file with an empty title, subtitle and no author or external data", async () => {
  await checkPackage(starter, "pptx");
  const zip = await openOpc(starter);
  assert.deepEqual(
    zip.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/u.test(n)),
    ["ppt/slides/slide1.xml"],
  );
  assert.ok(
    !zip.names.some((n) =>
      /(?:embeddings|media\/|\.bin$|presentation\.json|thumbnail)/iu.test(n),
    ),
  );
  const slide = await zip.text("ppt/slides/slide1.xml");
  assert.match(slide, /<p:ph type="ctrTitle"/u);
  assert.match(slide, /<p:ph type="subTitle"/u);
  assert.doesNotMatch(slide, /<a:t>/u);
  assert.doesNotMatch(
    await zip.text("docProps/core.xml"),
    /<(?:dc:creator|cp:lastModifiedBy|dc:title|dc:subject)\b/u,
  );
  for (const n of zip.names.filter((n) => n.endsWith(".rels")))
    assert.doesNotMatch(await zip.text(n), /TargetMode="External"/iu);
});

test("new slide IDs and relationship IDs cannot overwrite sparse, unrelated allocations", () => {
  const used = new Set(["rId1", "rId3", "rId5"]);
  assert.equal(uniqueId(used), "rId2");
  assert.equal(uniqueId(used), "rId4");
  assert.equal(uniqueId(used), "rId6");
  assert.equal(uniqueId(new Set(["256", "258"]), "", 256), "257");
  assert.equal(relPath(""), "_rels/.rels");
  assert.equal(relPath(mainPart), "ppt/_rels/presentation.xml.rels");
  assert.equal(
    resolvePart("ppt/slides/slide8.xml", "../slideLayouts/slideLayout5.xml"),
    "ppt/slideLayouts/slideLayout5.xml",
  );
  assert.equal(
    resolvePart(mainPart, "/ppt/slides/slide13.xml"),
    "ppt/slides/slide13.xml",
  );
  for (const target of [
    "../../bad",
    "https://example.invalid",
    "path\\name",
    "%2e%2e",
    "path#id",
    "//server",
  ])
    assert.throws(() => resolvePart(mainPart, target));
});

test("unchanged edges match the source by target and role across reordered engine rIds", async () => {
  const file = (path) => ({ type: "slide", target: path, external: false });
  const rel = (id, path) => ({ id, ...file(path) });
  const deck = (...edges) => ({ graph: new Map([[mainPart, edges]]) });
  const io = deck(
    rel("rId8", "ppt/slides/slide6.xml"),
    rel("rId1", "ppt/slides/slide3.xml"),
    { id: "rId2", type: "other", target: "opaque", external: false },
  );
  const old = deck(rel("rId1", "a"), rel("rId2", "b"));
  const changes = new Map();
  const paths = new Map([
    ["a", "ppt/slides/slide3.xml"],
    ["b", "ppt/slides/slide6.xml"],
  ]);
  const { beforeIds, afterIds } = await mergeLinks(
    io,
    mainPart,
    old,
    mainPart,
    paths,
    old,
    mainPart,
    new Map([
      ["b", paths.get("a")],
      ["a", paths.get("b")],
    ]),
    changes,
  );
  assert.deepEqual(
    [...beforeIds],
    [
      ["rId1", "rId1"],
      ["rId2", "rId8"],
    ],
  );
  assert.deepEqual(
    [...afterIds],
    [
      ["rId1", "rId8"],
      ["rId2", "rId1"],
    ],
  );
  assert.equal(changes.size, 0);
});
