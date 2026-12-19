import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { formats, lightcraft, photoTypes } from "./lightcraft.ts";
import { changedSettings, presets } from "./recipes.ts";

const sample = {
  id: "warm",
  name: "Sunrise",
  group: "Film",
  settings: { light: { exposure: 0.5 }, color: { vibrance: 10 } },
  note: "retain",
};

test("Work System opens the same extensions from Global, File and Preview", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("plugin.json", import.meta.url), "utf8"),
  );
  const config = pkg.extensions["work-system"];
  assert.equal(pkg.name, lightcraft.id);
  assert.equal(pkg.version, "0.1.0");
  const extensions = Object.keys(formats);
  assert.deepEqual(
    extensions,
    config.fileTypes.map((x) => x.extension),
  );
  for (const type of ["file", "preview"]) {
    const screen = config.screens.find((s) => s.type === type);
    assert.equal(screen.resource, "file.html");
    assert.deepEqual(screen.extensions, extensions);
  }
  assert.equal(
    config.screens.find((s) => s.type === "global").resource,
    "global.html",
  );
  for (const ext of photoTypes) assert.equal(formats[ext].save, undefined);
  assert.deepEqual(
    extensions.filter((ext) => formats[ext].save),
    ["lcpreset", "xmp"],
  );
  assert.ok(config.fileTypes.every((t) => t.icon.endsWith(".svg")));
  assert.equal(lightcraft.query({ preview: true }), "?store=memory&workers=0");
});

test("a partial preset stays partial after a single exposure edit", () => {
  const before = {
    light: { exposure: 0.5, contrast: 0 },
    color: { vibrance: 10, saturation: 0 },
    curve: { master: [] },
  };
  const after = structuredClone(before);
  after.light.exposure = -0.25;
  const changed = changedSettings(sample.settings, before, after);
  assert.deepEqual(changed, {
    light: { exposure: -0.25 },
    color: { vibrance: 10 },
  });
  assert.equal(sample.settings.light.exposure, 0.5);
  assert.deepEqual(
    changedSettings(sample.settings, before, before),
    sample.settings,
  );
});

test("keep recipe IDs, order, unedited entries and wrapper fields on reopen", () => {
  const second = {
    ...sample,
    id: "blue",
    name: "Cool",
    settings: { future: { strength: 0.1 } },
  };
  for (const value of [
    sample,
    [sample, second],
    {
      format: "lightcraft.preset",
      version: 1,
      presets: [sample, second],
      author: "QA",
    },
  ]) {
    const model = presets(JSON.stringify(value));
    const values = model.items.map((item) => item.settings);
    values[0] = { light: { exposure: 1 } };
    const text = new TextDecoder().decode(model.serialize(values));
    const expected = structuredClone(value);
    (expected.presets?.[0] ?? expected[0] ?? expected).settings = values[0];
    assert.deepEqual(JSON.parse(text), expected);
    assert.deepEqual(presets(text).items[0].settings, values[0]);
  }
});

test("resetting optional groups and changing mask arrays round-trips", () => {
  const initial = {
    negative: { invert: true },
    masks: [{ id: 1, name: "Sky" }],
  };
  const current = { masks: [] };
  assert.deepEqual(
    changedSettings({ ...initial, other: "keep" }, initial, current),
    { other: "keep", masks: [] },
  );
});

test("reject malformed, unknown and incomplete recipes before saving", () => {
  for (const value of [
    [],
    { ...sample, settings: [] },
    { version: 2, format: "lightcraft.preset", presets: [sample] },
    { version: 1, format: "other", presets: [sample] },
  ])
    assert.throws(() => presets(JSON.stringify(value)));
  assert.throws(() => presets(JSON.stringify({ ...sample, value: 1e22 })));
  assert.throws(() => presets(JSON.stringify(sample)).serialize([]));
});

test("host save and file shortcuts are reserved, loupe comparison stays available", async () => {
  const keys = await lightcraft.fileShortcuts();
  for (const key of ["Cmd+S", "Cmd+Shift+I", "Cmd+O", "Cmd+N", "Cmd+P"])
    assert.ok(keys.includes(key));
  assert.equal(lightcraft.editsOnKey({ key: "4" }), true);
  assert.equal(lightcraft.editsOnKey({ key: "z", metaKey: true }), true);
  assert.equal(lightcraft.editsOnKey({ key: "y" }), false);
  await assert.rejects(lightcraft.encode({}, "jpeg"), /separate files/);
});

test("reference reads are explicit, scoped to the chosen photo and fail closed", async () => {
  const { available, readPhoto } = await import("./project-photos.ts");
  const item = {
    path: "Album/Blue.JPG",
    name: "Blue.JPG",
    kind: "file",
    source: "local",
    projectName: "Shots",
    resourceUri: "ws-file://qa/Album/Blue.JPG",
  };
  const calls = [];
  const host = {
    async request(method, params) {
      calls.push([method, params]);
      if (method === "work-system/command") {
        return {
          items: [
            item,
            { ...item, path: "Other/photo.png", name: "photo.png" },
          ],
        };
      }
      return { contents: [{ uri: item.resourceUri, blob: "AQID" }] };
    },
  };
  const listed = await available(host, "jpg");
  assert.deepEqual(listed, [item]);
  assert.deepEqual(calls, [
    [
      "work-system/command",
      { name: "customFile.list", input: { kind: "file", extension: "jpg" } },
    ],
  ]);
  assert.equal(await readPhoto(host, listed[0]), "AQID");
  assert.deepEqual(calls[1], ["resources/read", { uri: item.resourceUri }]);
  await assert.rejects(
    readPhoto(host, { ...item, resourceUri: "ws-file://qa/other.jpg" }),
  );
});
