import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { openOpc } from "./opc.ts";

// Independent fixtures, including records written to a non-seekable stream.
function archive(...parts) {
  const locals = [];
  const directory = [];
  let offset = 0;
  for (const [name, value, flags = 0x800] of parts) {
    const path = Buffer.from(name);
    const data = Buffer.from(value);
    const body = deflateRawSync(data, { level: 1 });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(path.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt32LE(offset, 42);
    directory.push(central, path);
    const trailer = flags & 8 ? central.subarray(16, 28) : Buffer.alloc(0);
    if (!trailer.length) central.copy(local, 14, 16, 28);
    const record = Buffer.concat([local, path, body, trailer]);
    locals.push(record);
    offset += record.length;
  }
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(parts.length, 8);
  footer.writeUInt16LE(parts.length, 10);
  const index = Buffer.concat(directory);
  footer.writeUInt32LE(index.length, 12);
  footer.writeUInt32LE(offset, 16);
  return { bytes: Buffer.concat([...locals, index, footer]), locals, offset };
}

const key = "word/document.xml";
const rel = "_rels/.rels";
const types = "[Content_Types].xml";
const file = [key, "<doc>original</doc>"];
const links = [rel, '<Relationship Id="rId3" Target="word/document.xml"/>', 8];
const opaque = ["extension/opaque.bin", [255, 0, 195, 42, 1]];

test("edits preserve raw opaque records, descriptors and unmentioned relationships", async () => {
  const { bytes, locals } = archive(file, links, opaque, ["cache.bin", "old"]);
  const original = Buffer.from(bytes);
  const opc = await openOpc(bytes);
  bytes.fill(0);
  const edited = "<doc>서울</doc>".repeat(32);
  const data = await opc.rewrite(
    new Map([
      [key, edited],
      ["cache.bin", null],
      ["extra/한글.bin", Uint8Array.of(7)],
    ]),
  );
  for (const record of locals.slice(1, 3))
    assert.ok(Buffer.from(data).includes(record));
  const reopened = await openOpc(data);
  assert.deepEqual(reopened.names, [key, rel, opaque[0], "extra/한글.bin"]);
  assert.equal(await reopened.text(key), edited);
  assert.equal(await reopened.text(rel), links[1]);
  assert.deepEqual(await reopened.read("extra/한글.bin"), Uint8Array.of(7));
  assert.equal(reopened.has("cache.bin"), false);
  await assert.rejects(reopened.read("cache.bin"));
  await assert.rejects(reopened.text(opaque[0]));
  (await opc.read(key)).fill(0);
  assert.equal(await opc.text(key), file[1]);
  assert.deepEqual(Buffer.from(await opc.rewrite(new Map())), original);
  assert.deepEqual(Buffer.from(await opc.rewrite(new Map([file]))), original);
});

test("rejects duplicate, ambiguous and invalid names in archives and patches", async () => {
  const opc = await openOpc(archive(file).bytes);
  await assert.rejects(openOpc(archive(file, file).bytes));
  for (const name of [
    "word/Document.xml",
    "word",
    "word/document.xml/more",
    "word/./x",
    "../x",
    "a//b",
    "/x",
    "a\\b",
    "a%2fb",
    "a\0x",
    "a#x",
    "a?b",
    "x.",
  ]) {
    await assert.rejects(openOpc(archive(file, [name, "x"]).bytes), name);
    await assert.rejects(opc.rewrite(new Map([[name, "x"]])), name);
  }
  await assert.rejects(openOpc(archive(["é", "a"], ["e\u0301", "b"]).bytes));
  await assert.rejects(openOpc(archive([Buffer.of(0xff), "x"]).bytes));
  await assert.rejects(openOpc(archive([key, Buffer.of(0xff)]).bytes));
  await assert.rejects(opc.rewrite(new Map([[key, "\ud800"]])));
});

test("validates opaque CRCs and lengths before any source edit", async () => {
  for (const [field, value] of [
    [14, 0],
    [22, 1],
    [22, 0x40000001],
  ]) {
    const { bytes, offset } = archive(opaque);
    bytes.writeUInt32LE(value, field);
    bytes.writeUInt32LE(value, offset + field + 2);
    await assert.rejects(openOpc(bytes));
  }
  const { bytes, offset } = archive(file, links);
  for (const pos of [6, 8, 30, offset - 1, offset + 42, bytes.length - 12]) {
    const damaged = Buffer.from(bytes);
    damaged[pos] ^= 1;
    await assert.rejects(openOpc(damaged));
  }
  await assert.rejects(openOpc(bytes.subarray(0, -1)));
  await assert.rejects(openOpc(archive([key, "x", 1]).bytes));
});

test("rejects signed package origins, signature types and relationships at any location", async () => {
  const opc = await openOpc(archive(file).bytes);
  for (const marker of [
    ["_XMLSIGNATURES/sig1.xml", "<Signature/>"],
    ["word/vbaProjectSignature.bin", "x"],
    [
      types,
      '<Default ContentType="application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml"/>',
    ],
    [
      rel,
      '<Relationship Type="http://schemas.openxmlformats.org/package/2006/relationships/digital&#x2d;signature/origin"/>',
    ],
  ]) {
    await assert.rejects(openOpc(archive(file, marker).bytes), /Signed/);
    await assert.rejects(opc.rewrite(new Map([marker])), /Signed/);
  }
});
