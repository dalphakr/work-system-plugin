import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { bundle } from "./bundle.ts";
import { checkedSave, FrameBudget } from "./editor.ts";
import { imageSize } from "./image.ts";
import { context, formats, missing, place } from "./photocraft.ts";
import {
  checkedPhotoshop,
  compositePixels,
  photoshopVersion,
} from "./photoshop.ts";
import manifest from "./plugin.json" with { type: "json" };

// Minimal STORE fixture, including a 64-bit document ID that JSON.parse
// cannot represent exactly and a separate binary payload behind the manifest.
const layer = {
  id: 8,
  name: "Ink",
  visible: true,
  opacity: 0.5,
  blend: "Normal",
};
function sample(name = "Art.pcraft") {
  const doc = {
    id: 0,
    name,
    size: { width: 640, height: 480 },
    mode: "Rgb",
    depth: "U8",
    layers: [layer],
  };
  const json = JSON.stringify({ format_version: 1, document: doc }).replace(
    '"id":0',
    '"id":9007199254740997',
  );
  const files = [
    ["manifest.json", Buffer.from(json)],
    ["thumb.png", Buffer.from([222, 173, 190, 239])],
  ];
  const locals = [],
    directory = [];
  let pos = 0;
  for (const [entry, data] of files) {
    const local = Buffer.alloc(30),
      central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    central.writeUInt32LE(0x02014b50);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(entry.length, 26);
    local.copy(central, 16, 14, 28);
    central.writeUInt32LE(pos, 42);
    locals.push(local, Buffer.from(entry), data);
    directory.push(central, Buffer.from(entry));
    pos += 30 + entry.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(2, 8);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(pos, 16);
  return Buffer.concat([...locals, ...directory, end]);
}

test("binding a browser session name preserves native tokens, CRCs, offsets and binary entries", () => {
  const original = sample('Paint "B".pcraft');
  const opened = bundle(original);
  const alias = opened.rename("海 · landscape.pdn");
  assert.deepEqual(Buffer.from(alias), sample("海 · landscape.pdn"));
  assert.deepEqual(
    Buffer.from(bundle(alias).rename(opened.info.name)),
    original,
  );
  assert.match(bundle(alias).manifest, /9007199254740997/);
});

test("rejects another tab, a different export, a damaged manifest or a truncated zip", () => {
  const target = "Art.pcraft";
  assert.deepEqual(checkedSave(target, target, sample()).info.layers, [layer]);
  assert.equal(checkedSave(target, target, sample()).id, "9007199254740997");
  assert.throws(() =>
    checkedSave(target, target, sample(), "9007199254740996"),
  );
  assert.throws(() => checkedSave(target, "Art.psd", sample()));
  assert.throws(() => checkedSave(target, target, sample("Other.pcraft")));
  const damaged = sample();
  damaged[damaged.indexOf("Ink")] = 99;
  assert.throws(() => checkedSave(target, target, damaged));
  assert.throws(() => bundle(sample().subarray(0, -1)));
  assert.throws(() => bundle(new Uint8Array()));
});

test("only native documents may replace a source and both screens cover the manifest", () => {
  assert.deepEqual(
    Object.keys(formats).filter((ext) => formats[ext].save),
    ["psd", "psb", "pcraft"],
  );
  for (const screen of manifest.extensions["work-system"].screens)
    if (screen.type !== "global")
      assert.deepEqual(screen.extensions, Object.keys(formats));
});

test("canvas anchors follow the document size and reject arbitrary input", () => {
  const info = bundle(sample()).info;
  const { data } = place(info);
  assert.equal(missing(info, data), false);
  assert.equal(missing(info, { ...data, width: 128 }), true);
  assert.equal(missing(info, { ...data, layer: 8 }), true);
  assert.equal(missing(null, data), true);
});

test("Agent sees top layers in visual order, bounded names and no pixel data", () => {
  const info = bundle(sample()).info;
  info.layers = Array.from({ length: 50 }, (_, id) => ({
    ...layer,
    id,
    name: "x".repeat(900),
  }));
  const answer = context(info, "Cover.pcraft", true);
  assert.equal(answer.structured.layerCount, 50);
  assert.equal(answer.structured.layers.length, 24);
  assert.equal(answer.structured.layers[0].id, 49);
  assert.ok(answer.text.length < 4096);
  assert.match(context(null, "Photo.jpg", false).text, /read-only/);
});

test("imported dimensions come from encoded headers and incomplete segments give no anchor", () => {
  const data = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000280000001e0",
    "hex",
  );
  assert.deepEqual(imageSize(data), { width: 640, height: 480 });
  const jpeg = Buffer.from("ffd8ffe0000300ffc000080801e0028001", "hex");
  assert.deepEqual(imageSize(jpeg), { width: 640, height: 480 });
  assert.equal(imageSize(jpeg.subarray(0, -1)), null);
  assert.equal(imageSize(data.subarray(0, 15)), null);
  assert.equal(imageSize(sample()), null);
});

test("a changed native tree prevents source replacement even after successful encoding", () => {
  const opened = bundle(sample());
  const other = bundle(sample("Renamed.pcraft"));
  assert.equal(opened.equivalent(other.manifest), true);
  assert.equal(
    opened.equivalent(other.manifest.replace("Ink", "Erase")),
    false,
  );
});

test("a covered frame or a suspended renderer cannot exhaust the browser IO budget", () => {
  const budget = new FrameBudget(500);
  assert.equal(budget.tick(0, true), false);
  assert.equal(budget.tick(100, true), false);
  assert.equal(budget.tick(7200, false), false);
  assert.equal(budget.tick(20000, true), false);
  assert.equal(budget.tick(30000, true), false);
  assert.equal(budget.tick(30150, true), true);
});

test("Photo creates a layered Photoshop document and prefers only PSD and PSB", () => {
  const entries = manifest.extensions["work-system"].fileTypes;
  assert.deepEqual(
    entries.filter((x) => x.preferred).map((x) => x.extension),
    ["psd", "psb"],
  );
  assert.deepEqual(
    entries.filter((x) => x.template).map((x) => [x.name, x.template]),
    [["Photo image", "templates/Blank.psd"]],
  );
  const blank = readFileSync(new URL("./templates/Blank.psd", import.meta.url));
  assert.equal(photoshopVersion("Photo.PSD", blank), 1);
  assert.equal(blank.readInt16BE(42), 2);
  assert(blank.includes(Buffer.from("Layer 1")));
  const { width, height, data } = compositePixels("Blank.psd", blank);
  assert.deepEqual([width, height], [960, 640]);
  assert.equal(data.length, 960 * 640 * 4);
  assert(data.every((v) => v === 255));
  assert.throws(() => photoshopVersion("Photo.psb", blank));
  assert.throws(() => photoshopVersion("Photo.psd", sample()));
  assert.throws(() => compositePixels("Photo.psd", blank.subarray(0, -1)));
});

test("Photoshop save must return the same Rust document and container", () => {
  const bytes = readFileSync(new URL("./templates/Blank.psd", import.meta.url));
  const info = bundle(sample("Photo.psd")).info;
  const result = (id = "42", writable = true) =>
    JSON.stringify({
      info,
      id,
      writable,
      digest: "a".repeat(64),
      embedded: [],
    });
  const capture = checkedPhotoshop(
    "Photo.psd",
    "42",
    new Uint8Array(),
    result(),
    bytes,
  );
  assert.deepEqual(capture.rename("Photo.psd"), bytes);
  assert.throws(() => capture.rename("Other.psd"));
  assert.throws(() =>
    checkedPhotoshop("Photo.psd", "41", new Uint8Array(), result(), bytes),
  );
  assert.throws(() =>
    checkedPhotoshop(
      "Photo.psd",
      "42",
      new Uint8Array(),
      result("42", false),
      bytes,
    ),
  );
  assert.throws(() =>
    checkedPhotoshop("Photo.psb", "42", new Uint8Array(), result(), bytes),
  );
  assert.throws(() =>
    checkedPhotoshop("Photo.psd", "42", new Uint8Array(), result(), sample()),
  );
  assert.throws(
    () =>
      checkedPhotoshop(
        "Photo.psd",
        "42",
        new Uint8Array(),
        '{"error":"loss"}',
        bytes,
      ),
    /loss/,
  );
});

test("PSB preview reads wide row lengths and rejects damaged or oversized rows", () => {
  const bytes = Buffer.alloc(26 + 8 + 8 + 2 + 12 + 6);
  bytes.write("8BPS");
  bytes.writeUInt16BE(2, 4);
  bytes.writeUInt16BE(3, 12);
  bytes.writeUInt32BE(1, 14);
  bytes.writeUInt32BE(2, 18);
  bytes.writeUInt16BE(8, 22);
  bytes.writeUInt16BE(3, 24);
  bytes.writeUInt16BE(1, 42);
  for (let i = 0; i < 3; i++) bytes.writeUInt32BE(2, 44 + i * 4);
  bytes.set([255, 10, 255, 20, 255, 30], 56);
  assert.deepEqual(
    [...compositePixels("Photo.psb", bytes).data],
    [10, 20, 30, 255, 10, 20, 30, 255],
  );
  bytes[56] = 254;
  assert.throws(() => compositePixels("Photo.psb", bytes));
  bytes.writeUInt32BE(300000, 14);
  bytes.writeUInt32BE(300000, 18);
  assert.throws(() => compositePixels("Photo.psb", bytes));
});
