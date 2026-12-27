import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openOpc } from "../craft-kit/opc.ts";
import { designArchive } from "./archive.ts";
import { documentFields, restoreFields } from "./fields.ts";

const blank = readFileSync(
  new URL("template/document.figcraft", import.meta.url),
);
const doc = "document.json";
// The template itself uses a ZIP64 size pair. Use the same bytes to exercise
// the adapter, then a classic one-member fixture for kit-authored variants.
function classicBlank() {
  const buf = Buffer.from(blank);
  const central = buf.readUInt32LE(buf.length - 6);
  for (const [sizes, extra] of [
    [18, 30 + doc.length],
    [central + 20, central + 46 + doc.length],
  ]) {
    assert.equal(buf.readUInt32LE(extra), 0x00100001);
    buf.writeUInt32LE(buf.readUInt32LE(extra + 12), sizes);
    buf.writeUInt32LE(buf.readUInt32LE(extra + 4), sizes + 4);
    buf.writeUInt16LE(0xffff, extra);
  }
  return buf;
}
const pkg = await openOpc(classicBlank());
const text = await pkg.text(doc);
const seed = JSON.parse(text);
const make = (body, parts = []) =>
  pkg.rewrite(new Map([[doc, body], ...parts]));
test("the folder seed is one blank page without user content and survives a normal save", async () => {
  assert.deepEqual(pkg.names, [doc]);
  assert.deepEqual(seed.pages, [1]);
  assert.deepEqual(seed.comments, []);
  assert.deepEqual(seed.imageIndex, []);
  assert.deepEqual(Object.keys(seed.nodes), ["1"]);
  assert.equal(seed.name, "Untitled");
  const preserve = await designArchive(blank);
  const changed = await make(text.replace("Untitled", "Updated"));
  assert.equal(await preserve(changed), changed);
  const corrupt = Buffer.from(blank);
  corrupt[30 + doc.length + 4] ^= 1;
  await assert.rejects(designArchive(corrupt));
});
test("linked capture keeps opaque parts, exact field tokens and real edits through multiple saves", async () => {
  const data = Uint8Array.of(1, 0, 255);
  const future = '{"value":18446744073709551614,"tag":"{,}","items":[1,2]}';
  const source = text
    .replace('{"format"', `{"opaque":${future},"format"`)
    .replace('"name":"Page 1"', '"extra":[1,{"key":"a,b"}],"name":"Page 1"');
  const preserve = await designArchive(
    await make(source, [["extensions/payload.bin", data]]),
  );
  for (const name of ["P1", "P2", "Page 1"]) {
    const result = await preserve(await make(text.replace("Page 1", name)));
    const reopened = await openOpc(result);
    const body = await reopened.text(doc);
    assert(body.includes(future));
    const model = JSON.parse(body);
    assert.equal(model.nodes[1].name, name);
    assert.deepEqual(model.nodes[1].extra, [1, { key: "a,b" }]);
    assert.deepEqual(await reopened.read("extensions/payload.bin"), data);
    await designArchive(result);
  }
  await assert.rejects(
    preserve(await make(text.replace(seed.nodes[1].guid, "f".repeat(32)))),
  );
  await assert.rejects(
    preserve(await make(text, [["extensions/payload.bin", Uint8Array.of(8)]])),
  );
});
test("a layer extension requires its original identity and cannot be duplicated", () => {
  const input = text.replace(
    '"name":"Page 1"',
    '"future":true,"name":"Page 1"',
  );
  const fields = documentFields(input, pkg.has);
  assert.throws(() => restoreFields(input, fields));
  assert.throws(() =>
    restoreFields(text.replace('"type":"page"', '"type":"frame"'), fields),
  );
  assert.throws(() =>
    documentFields(input.replace(seed.nodes[1].guid, "0".repeat(32)), pkg.has),
  );
  assert.throws(() =>
    documentFields(input.replace('"future":', '"future":1,"future":'), pkg.has),
  );
});
test("image bytes must match their address and the document index on open and on capture", async () => {
  const bytes = Uint8Array.of(1, 2, 3);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const body = JSON.stringify({ ...seed, imageIndex: [{ hash }] });
  const good = await make(body, [[`images/${hash}`, bytes]]);
  const preserve = await designArchive(good);
  assert.equal(await preserve(good), good);
  for (const bad of [
    await make(body),
    await make(body, [[`images/${hash}`, Uint8Array.of(4)]]),
  ]) {
    await assert.rejects(designArchive(bad));
    await assert.rejects(preserve(bad));
  }
});
test("a foreign archive, newer schema and detached recovery images cannot become a source", async () => {
  for (const bad of [
    await pkg.rewrite(
      new Map([
        [doc, null],
        ["canvas.fig", "foreign"],
      ]),
    ),
    await make(text.replace('"version":1', '"version":2')),
    await make(text, [["recovery/images.json", "{}"]]),
  ])
    await assert.rejects(designArchive(bad));
});

test("a missing index cannot hide a dangling image fill or stroke", async () => {
  const hash = "a".repeat(64);
  const preserve = await designArchive(blank);
  for (const key of ["fills", "strokes"]) {
    const data = structuredClone(seed);
    data.nodes[1][key] = [{ type: "image", image: hash }];
    const file = await make(JSON.stringify(data));
    await assert.rejects(designArchive(file));
    await assert.rejects(preserve(file));
    data.nodes[1][key][0].image = "rest-image-missing";
    await designArchive(await make(JSON.stringify(data)));
  }
});
