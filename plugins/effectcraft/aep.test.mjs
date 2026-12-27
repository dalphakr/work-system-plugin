import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bindAfterEffects } from "./aep.ts";
import { layersOf } from "./aep-tree.ts";
import { projects } from "./formats.ts";
import { relativeUri, storedPath } from "./media.ts";

const raw = (n) => Buffer.alloc(n);
const text = (s) => Buffer.from(s);
const integer = (n) => {
  const b = raw(4);
  b.writeUInt32BE(n);
  return b;
};
const cat = (...parts) => Buffer.concat(parts);
const chunk = (id, data) =>
  cat(text(id), integer(data.length), data, raw(data.length % 2));
const list = (type, ...parts) => chunk("LIST", cat(text(type), ...parts));
const encoded = (o) => new TextEncoder().encode(JSON.stringify(o));
const scalar = (v) => ({ t: "Scalar", v });

// Only structural records needed by the patcher. No vendor project is shipped.
function sample({ expression = false, duplicate = false } = {}) {
  const head = raw(20);
  head.writeUInt32BE(0x00610005);
  head.writeUInt32BE(0x0f110e02, 4);
  const item = raw(24);
  item.writeUInt16BE(4);
  item.writeUInt32BE(70, 16);
  const comp = raw(204);
  comp.writeUInt32BE(25600, 8);
  comp.writeUInt32BE(128000, 44);
  comp.writeUInt32BE(0xffffffff, 36);
  comp.writeUInt16BE(320, 140);
  comp.writeUInt16BE(180, 142);
  const ld = raw(164);
  ld.writeUInt32BE(72);
  ld[39] = 7;
  const header = raw(124);
  header.writeUInt32BE(0xdb990001);
  header[68] = 1;
  header.writeUInt32BE(25600, 12);
  header[120] = Number(expression);
  const keys = raw(52);
  keys.writeUInt32BE(0xd00bee);
  keys.writeUInt32BE(2, 8);
  keys.writeUInt32BE(48, 16);
  const data = raw(96);
  data.writeUInt16BE(257, 4);
  data.writeUInt32BE(51200, 48);
  data.writeUInt16BE(257, 52);
  data.writeDoubleBE(1, 56);
  const prop = cat(
    chunk("tdmn", text("ADBE Opacity")),
    list(
      "tdbs",
      chunk("tdsb", integer(1)),
      chunk("tdb4", header),
      list("list", chunk("lhd3", keys), chunk("ldat", data)),
    ),
  );
  const layer = list(
    "Layr",
    chunk("ldta", ld),
    list(
      "tdgp",
      chunk("tdmn", text("ADBE Transform Group")),
      list("tdgp", prop, duplicate ? prop : raw(0)),
    ),
  );
  const source = cat(
    chunk(
      "RIFX",
      cat(
        text("Egg!"),
        chunk("head", head),
        chunk("svap", head.subarray(4, 8)),
        chunk("test", text("odd")),
        list(
          "Fold",
          list("Item", chunk("idta", item), chunk("cdta", comp), layer),
        ),
      ),
    ),
    text("metadata"),
  );
  const opacity = {
    match: "opacity",
    value: scalar(0),
    keys: [
      { time: 0, value: scalar(0) },
      { time: 508032000000, value: scalar(100) },
    ],
  };
  const transform = {
    match: "transform",
    children: [
      opacity,
      ...["rotation", "scale", "position"].map((match) => ({ match })),
    ],
  };
  const modelLayer = {
    id: 4,
    switches: { video: true, audio: true, locked: false },
    props: { children: [transform] },
  };
  const kind = {
    type: "Comp",
    layers: [modelLayer],
    width: 320,
    height: 180,
    duration: 1270080000000,
    work_area: [0, 1270080000000],
    background: [0, 0, 0],
  };
  const model = { schema: 2, items: { 2: { id: 2, kind } } };
  const bind = () =>
    bindAfterEffects(new Uint8Array(source), false, [2], encoded(model));
  return { source, model, modelLayer, kind, opacity, bind };
}

test("native capture uses the original on every save, undo and retry", () => {
  const { source, model, opacity, bind } = sample();
  const save = bind();
  model.activeComp = 2;
  assert.deepEqual(Buffer.from(save(encoded(model))), source);
  for (const v of [35, 50, 100, 35]) {
    opacity.keys[1].value.v = v;
    const expected = Buffer.from(source);
    expected.writeDoubleBE(v / 100, expected.indexOf("ldat") + 8 + 56);
    assert.deepEqual(Buffer.from(save(encoded(model))), expected);
  }
});
test("switches preserve unrelated bits and work areas stay on the native time base", () => {
  const { source, model, modelLayer, kind, bind } = sample();
  const save = bind();
  modelLayer.switches.video = false;
  kind.work_area = [254016000000, 762048000000];
  const expected = Buffer.from(source);
  expected[expected.indexOf("ldta") + 8 + 39] = 6;
  expected.writeUInt32BE(25600, expected.indexOf("cdta") + 8 + 28);
  expected.writeUInt32BE(76800, expected.indexOf("cdta") + 8 + 36);
  assert.deepEqual(Buffer.from(save(encoded(model))), expected);
  kind.work_area[0]++;
  assert.throws(() => save(encoded(model)));
});
test("unsupported, ambiguous or expression-driven edits never produce a partial save", () => {
  for (const opts of [{ expression: true }, { duplicate: true }]) {
    const { model, opacity, bind } = sample(opts);
    const save = bind();
    opacity.keys[1].value.v = 42;
    assert.throws(() => save(encoded(model)));
  }
  for (const change of [
    ({ opacity }) => opacity.keys[0].time++,
    ({ opacity }) => (opacity.keys[1].value.v = 110),
    ({ opacity }) => opacity.keys.pop(),
    ({ modelLayer }) => {
      modelLayer.name = "Rename";
    },
    ({ modelLayer }) => modelLayer.id++,
    ({ model }) => {
      model.next_id = Number.MAX_SAFE_INTEGER + 1;
    },
    ({ kind }) => kind.layers.push(kind.layers[0]),
    ({ kind }) => {
      kind.width = 999;
    },
    ({ model }) => {
      model.unmapped = true;
    },
  ]) {
    const f = sample();
    const save = f.bind();
    f.modelLayer.switches.video = false;
    change(f);
    assert.throws(() => save(encoded(f.model)));
  }
});
test("damaged sizes, unknown versions, alternate encodings and mismatched records fail closed", () => {
  const { source, model } = sample();
  for (const offset of [
    0,
    4,
    8,
    source.indexOf("head") + 8,
    source.indexOf("ldta") + 4,
  ]) {
    const copy = Buffer.from(source);
    copy[offset] ^= 128;
    assert.throws(() => layersOf(copy, false));
  }
  assert.throws(() => bindAfterEffects(source, false, [3], encoded(model)));
  assert.throws(() => bindAfterEffects(source, false, [2, 2], encoded(model)));
  assert.throws(() => layersOf(text("<!DOCTYPE fake><fake/>"), true));
});

test("Motion starts with a real composition and resolves links relative to its required member", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("plugin.json", import.meta.url), "utf8"),
  );
  const types = pkg.extensions["work-system"].fileTypes;
  const folder = types.filter((t) => t.template);
  assert.equal(folder.length, 1);
  assert.equal(folder[0].extension, "motion");
  assert.equal(folder[0].kind, "folder");
  assert.deepEqual(folder[0].required, [projects.motion.folderMember]);
  const seed = JSON.parse(
    await readFile(
      new URL(
        `${folder[0].template}/${projects.motion.folderMember}`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(seed.items[seed.activeComp].kind.type, "Comp");
  assert.deepEqual(seed.items[seed.activeComp].kind.layers, []);
  assert.deepEqual(
    types.filter((t) => t.preferred).map((t) => t.extension),
    ["motion", "aep", "aepx"],
  );
  const uri = "ws-file://P/Scenes/Opening.motion";
  const asset = "ws-file://P/Media/Plate.png";
  assert.equal(storedPath(uri, asset), "../../Media/Plate.png");
  assert.equal(relativeUri(uri, "../../Media/Plate.png"), asset);
  assert.equal(relativeUri(uri, "../../../Media/Plate.png"), null);
});
