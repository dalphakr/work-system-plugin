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
  assert.equal(pkg.version, "0.2.0");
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

test("catalog restores only an accessible, matching project/source and photo path", async () => {
  const { projectLink, resolvePhoto } = await import("./catalog.ts");
  const row = {
    projectId: "p",
    projectName: "Studio",
    resourceUri: "ws-file://studio/a/Blue.JPG",
    kind: "file",
    name: "Blue.JPG",
    path: "a/Blue.JPG",
    source: "local",
  };
  const target = projectLink(row);
  const calls = [];
  const host = {
    async request(method, params) {
      calls.push(method);
      assert.deepEqual(params, {
        name: "customFile.list",
        input: { kind: "file", extension: "jpg" },
      });
      return { items: [row] };
    },
  };
  assert.equal(
    (await resolvePhoto(host, target, photoTypes)).resourceUri,
    row.resourceUri,
  );
  assert.equal(
    await resolvePhoto(host, { ...target, source: "remote" }, photoTypes),
    undefined,
  );
  assert.equal(
    await resolvePhoto(host, { ...target, projectId: "other" }, photoTypes),
    undefined,
  );
  assert.equal(
    await resolvePhoto(
      host,
      { ...target, uri: "ws-file://studio/file.txt" },
      photoTypes,
    ),
    undefined,
  );
  await assert.rejects(
    resolvePhoto(
      host,
      { ...target, uri: "https://example.org/a.jpg" },
      photoTypes,
    ),
  );
  assert.deepEqual(calls, Array(3).fill("work-system/command"));
});

test("host storage contains bounded JSON settings and project links only", async () => {
  const { checkedCatalog } = await import("./catalog.ts");
  const entry = {
    link: {
      uri: "ws-file://studio/test.jpg",
      source: "remote",
      projectId: "one",
    },
    hash: "f".repeat(32),
    attributes: { rating: 4, label: "red", flag: "none" },
    albums: [["Studio", "Favorites"]],
    adjustments: { light: { exposure: 0.75 } },
  };
  const catalog = {
    version: 1,
    photos: [entry],
    bindings: [],
    selected: "film",
  };
  assert.deepEqual(checkedCatalog(catalog).parsed, catalog);
  const check = (adjustments) =>
    checkedCatalog({ ...catalog, photos: [{ ...entry, adjustments }] });
  assert.throws(() =>
    check({ masks: [{ components: [{ seg: { data: "aGVsbG8=" } }] }] }),
  );
  assert.throws(() => check({ name: "a".repeat(512 * 1024) }));
  assert.throws(() =>
    checkedCatalog({
      ...catalog,
      photos: [
        {
          ...entry,
          link: { uri: "file:///Users/test/photo.jpg", source: "local" },
        },
      ],
    }),
  );
});

test("an export can never be a source save and a canceled dialog never retries", async () => {
  const { allowExport, exportImage, deliver, outputName } = await import(
    "./output.ts"
  );
  assert.equal(
    outputName("album/Portrait.CR3", "jpg"),
    "Portrait-developed.jpg",
  );
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const received = [];
  const page = {
    docInspect: async () => ({ selection: { active: 42 } }),
    async execute(id, args) {
      if (id === "photo.inspect") return { file_name: "Work.png" };
      assert.equal(id, "app.export");
      assert.deepEqual(args, {
        ids: [42],
        path: "Work-developed.png",
        metadata: "none",
      });
      deliver(args.path, bytes);
    },
  };
  const before = globalThis.window;
  try {
    globalThis.window = {
      workSystemCraft: {
        exportFile: async (...args) => {
          received.push(args);
          return false;
        },
      },
    };
    allowExport("Work.png", false);
    deliver("Work.png", bytes);
    await assert.rejects(exportImage(page, "png"));
    assert.equal(received.length, 0);
    allowExport("Work.png", true);
    await exportImage(page, "png");
    assert.deepEqual(received, [["Work-developed.png", bytes]]);
  } finally {
    allowExport("", false);
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  }
});

test("a queued catalog write cannot follow the host to another document", async () => {
  const { CatalogState } = await import("./catalog.ts");
  const io = { resourceUri: "ws-file://demo/a.png", remember: assert.fail };
  let finish;
  const reading = new Promise((resolve) => {
    finish = resolve;
  });
  const state = new CatalogState(
    {
      execute: async (cmd) => (cmd === "catalog.query" ? { photos: [] } : []),
      docInspect: () => reading,
    },
    io,
  );
  const pending = state.persist();
  await Promise.resolve();
  io.resourceUri = "ws-file://demo/b.png";
  finish({ selection: { active: null } });
  assert.equal(await pending, false);
  io.resourceUri = "ws-file://demo/a.png";
  state.dispose();
  assert.equal(await state.persist(), false);
});

test("photo choices exclude the open document and other projects", async () => {
  const { available } = await import("./project-photos.ts");
  const before = globalThis.window;
  const items = ["demo/current", "other/foreign", "demo/reference"].map(
    (path) => ({
      path: `${path.split("/")[1]}.png`,
      name: `${path.split("/")[1]}.png`,
      kind: "file",
      projectName: "Test",
      source: "remote",
      resourceUri: `ws-file://${path}.png`,
    }),
  );
  try {
    globalThis.window = {
      workSystemCraft: { resourceUri: items[0].resourceUri },
    };
    assert.deepEqual(
      await available({ request: async () => ({ items }) }, "png"),
      [items[2]],
    );
  } finally {
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  }
});
