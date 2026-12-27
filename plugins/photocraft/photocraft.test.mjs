import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { bundle } from "./bundle.ts";
import { checkedSave, FrameBudget } from "./editor.ts";
import { imageSize } from "./image.ts";
import { context, formats, missing, place } from "./photocraft.ts";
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
    ["pcraft"],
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
