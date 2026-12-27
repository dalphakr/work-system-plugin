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
  assert.equal(pkg.version, "0.5.0");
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
  const xmp = config.fileTypes.find((f) => f.extension === "xmp");
  assert.equal(xmp.template, undefined);
  assert.deepEqual(xmp.sidecarFor, photoTypes.slice(photoTypes.indexOf("dng")));
  assert.deepEqual(
    config.fileTypes.filter((t) => t.preferred).map((t) => t.extension),
    [...xmp.sidecarFor, "xmp"],
  );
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

test("the header and Photos submenu call the native editor, without opening files or writing", async () => {
  const { editorActions } = await import("./tools.ts");
  const calls = [];
  const actions = editorActions({
    execute: async (id, params) => {
      calls.push([id, params]);
    },
  });
  assert.equal(new Set(actions.map((x) => x.id)).size, actions.length);
  const buttons = actions.filter((x) => x.placement === "toolbar");
  assert.deepEqual(
    buttons.map(({ icon, separator }) => [icon, Boolean(separator)]),
    [
      ["undo", false],
      ["redo", false],
      ["squareSplitHorizontal", true],
    ],
  );
  // A lone key is an engine binding but invalid in the host hint schema.
  assert.deepEqual(
    buttons.map((button) => button.shortcut),
    ["⌘Z", "⇧⌘Z", undefined],
  );
  const photos = actions.filter((action) => action.menu === "Photos");
  assert.equal(photos[0].menuIcon, "images");
  assert.deepEqual(
    photos.map((action) => action.icon),
    [
      "grid2x2",
      "columns2",
      "galleryHorizontal",
      "find",
      "arrowDownAZ",
      "folderPlus",
      "copy",
      "settings",
    ],
  );
  for (const action of buttons) await action.run();
  assert.deepEqual(
    calls.map((x) => x[0]),
    ["edit.undo", "edit.redo", "view.detail", "view.beforeAfter"],
  );
  calls.length = 0;
  for (const row of actions.filter((x) => x.menu === "Photos")) await row.run();
  assert.deepEqual(
    calls.map((x) => x[0]),
    [
      "view.photoGrid",
      "view.compare",
      "view.survey",
      "view.focusSearch",
      "workSystem.commands",
      "workSystem.commands",
      "photo.virtualCopy",
      "workSystem.commands",
    ],
  );
  assert.deepEqual(
    calls.filter((x) => x[0] === "workSystem.commands").map((x) => x[1].group),
    ["sort", "albums", "all"],
  );
});

test("a sample preview only describes explicit adjustments on the first preset", async () => {
  const { previewRows } = await import("./preview.ts");
  const item = presets(
    JSON.stringify([
      sample,
      { ...sample, id: "cold", settings: { color: { saturation: 40 } } },
    ]),
  ).items[0];
  assert.deepEqual(previewRows(item), [
    { title: "Light", rows: [{ name: "Exposure", value: "+0.50" }] },
    { title: "Color", rows: [{ name: "Vibrance", value: "+10" }] },
  ]);
  assert.deepEqual(
    previewRows({
      ...item,
      settings: {
        color: { saturation: -18, vibrance: 0 },
        light: { contrast: 0 },
      },
    }),
    [{ title: "Color", rows: [{ name: "Saturation", value: "−18" }] }],
  );
});

test("old and protected host-menu callbacks cannot reach a new engine document", async () => {
  const { libraryTools, resetView, setProtected, setComparison } = await import(
    "./tools.ts"
  );
  const { fileActions } = await import("../craft-kit/menu.ts");
  const baseline = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLCanvasElement: globalThis.HTMLCanvasElement,
  };
  const calls = [];
  class Canvas {
    style = {};
  }
  const canvas = new Canvas();
  try {
    globalThis.window = { workSystemCraft: { exportFile: assert.fail } };
    globalThis.HTMLCanvasElement = Canvas;
    globalThis.document = {
      getElementById: (id) => (id === "lightcraft_canvas" ? canvas : null),
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    const page = { execute: async (id) => calls.push(id) };
    libraryTools(page, true, assert.fail);
    setProtected(false);
    const first = fileActions();
    const toolbar = first.filter((a) => a.placement === "toolbar");
    assert.equal(toolbar.length, 3);
    const compared = () =>
      fileActions().filter((entry) => entry.id === "lc-compare");
    setComparison(true);
    setComparison(true);
    assert.deepEqual(
      compared().map((row) => row.checked),
      [true],
    );
    setComparison(false);
    assert.deepEqual(
      compared().map((row) => row.checked),
      [false],
    );
    assert.deepEqual(calls, []);
    assert.deepEqual(
      first.filter((a) => a.menu === "Export image").map((a) => a.id),
      ["export-jpg", "export-png", "export-tif", "export-webp"],
    );
    await toolbar[0].run();
    setProtected(true);
    setComparison(true);
    assert.deepEqual(fileActions(), []);
    await toolbar[1].run();
    resetView();
    libraryTools(page, true, assert.fail);
    setProtected(false);
    assert.equal(Boolean(compared()[0].checked), false);
    await toolbar[1].run();
    assert.deepEqual(calls, ["edit.undo"]);
  } finally {
    setProtected(true);
    resetView();
    for (const [key, value] of Object.entries(baseline)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test("print and sample preview consume only their own rendered image without a download", async () => {
  const { renderPhoto, allowExport, deliver } = await import("./output.ts");
  const header = new Uint8Array([255, 216, 255, 0]);
  const outputs = [];
  const before = globalThis.window;
  try {
    globalThis.window = {
      workSystemCraft: { exportFile: (...args) => outputs.push(args) },
    };
    allowExport("Test.lcpreset", true);
    const calls = [];
    const page = {
      async execute(command, args) {
        calls.push([command, args]);
        deliver(args.path, header.buffer);
      },
    };
    assert.deepEqual(await renderPhoto(page, 7, true), header);
    assert.deepEqual(await renderPhoto(page, 8), header);
    assert.deepEqual(outputs, []);
    assert.deepEqual(
      calls.map(([key, params]) => [
        key,
        params.ids,
        params.metadata,
        params.longEdge,
      ]),
      [
        ["app.export", [7], "none", 1280],
        ["app.export", [8], "none", undefined],
      ],
    );
    assert.notEqual(calls[0][1].path, calls[1][1].path);
    deliver(calls[0][1].path, header.buffer);
    await Promise.resolve();
    assert.deepEqual(outputs, []);
  } finally {
    allowExport("", false);
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  }
});

test("Camera Raw uses hundredths of an EV and byte-grid curve points", async () => {
  const { scalarValue, points } = await import("./camera-raw.ts");
  assert.equal(scalarValue("light.exposure", 0.75), "+0.75");
  assert.equal(scalarValue("light.contrast", -17), "-17");
  assert.throws(() => scalarValue("light.exposure", 5.01));
  assert.throws(() => scalarValue("light.exposure", 0.004));
  assert.throws(() => scalarValue("light.contrast", Infinity));
  assert.deepEqual(points([]), ["0, 0", "255, 255"]);
  assert.deepEqual(
    points([
      { x: 0, y: 0 },
      { x: 0.5, y: 0.6 },
      { x: 1, y: 1 },
    ]),
    ["0, 0", "128, 153", "255, 255"],
  );
  assert.throws(
    () =>
      points([
        { x: 0, y: 0 },
        { x: 0.0001, y: 1 },
        { x: 1, y: 1 },
      ]),
    /overlap/,
  );
});

test("new XMP has a single escaped RAW leaf and no catalog, image or identity metadata", async () => {
  const { newPacket } = await import("./xmp.ts");
  const text = newPacket('Test & "Sun".NEF');
  assert.match(text, /crs:RawFileName="Test &amp; &quot;Sun&quot;.NEF"/);
  assert.match(text, /photoshop:SidecarForExtension="NEF"/);
  assert.doesNotMatch(text, /lc:|xmpMM:|GPS|SerialNumber|creator|<script/i);
  assert.throws(() => newPacket("../other.nef"));
});

const pairState = () => ({
  primary: { uri: "ws-file://project/root/Leaf.CR2", etag: "a".repeat(64) },
  sidecar: { uri: "ws-file://project/root/Leaf.xmp", etag: "b".repeat(64) },
  token: "c".repeat(64),
  guarded: true,
  writable: true,
});
test("bound RAW and sidecar saves use the observed conditional companion and read back every acknowledgement", async () => {
  const { Companion } = await import("./companions.ts");
  for (const root of ["primary", "sidecar"]) {
    const state = pairState();
    const uri = state[root].uri;
    let text = "";
    const calls = [];
    const host = {
      async request(method, p) {
        calls.push(method);
        if (method === "work-system/files/companions") {
          assert.equal(p.uri, uri);
          return structuredClone(state);
        }
        if (method === "work-system/files/writeCompanion") {
          assert.deepEqual(Object.keys(p).sort(), [
            "blob",
            "ifMatch",
            "token",
            "uri",
          ]);
          assert.equal(p.uri, uri);
          assert.equal(p.ifMatch, state.sidecar.etag);
          assert.equal(p.token, state.token);
          text = atob(p.blob);
          state.token = (calls.length + 10).toString(16).padStart(64, "0");
          state.sidecar.etag = calls.length.toString(16).padStart(64, "0");
          return { ...state.sidecar };
        }
        assert.equal(method, "resources/read");
        assert.equal(p.uri, state.sidecar.uri);
        return {
          contents: [{ uri: p.uri, text, _meta: { etag: state.sidecar.etag } }],
        };
      },
    };
    const binding = new Companion(host, uri, structuredClone(state));
    await binding.commit("first", () => true);
    await binding.commit("undo", () => true);
    assert.equal(text, "undo");
    assert.equal(calls.filter((m) => m === "resources/read").length, 2);
    assert.equal(calls.includes("openai/resources/write"), false);
  }
});

test("companion saves stop on a changed source, ACR, sidecar, checkout, grant or tab", async () => {
  const { Companion } = await import("./companions.ts");
  for (const change of [
    (s) => {
      s.primary.etag = "1".repeat(64);
    },
    (s) => {
      s.sidecar.etag = "1".repeat(64);
    },
    (s) => {
      s.guarded = false;
    },
    (s) => {
      s.writable = false;
    },
    (s) => {
      s.token = "2".repeat(64);
    },
    (s) => {
      s.sidecar.uri = "ws-file://project/else/Leaf.xmp";
    },
    (s) => {
      s.primary.uri = "ws-file://different/root/Leaf.CR2";
    },
    (s) => {
      s.primary = null;
    },
    null,
  ]) {
    const original = pairState(),
      observed = structuredClone(original);
    change?.(observed);
    const calls = [];
    const link = new Companion(
      {
        async request(m) {
          calls.push(m);
          return observed;
        },
      },
      original.primary.uri,
      original,
    );
    await assert.rejects(link.commit("edited", () => !!change));
    assert.deepEqual(calls, ["work-system/files/companions"]);
  }
});

test("creation uses a null precondition, mismatched byte readback invalidates the binding", async () => {
  const { Companion } = await import("./companions.ts");
  const state = pairState();
  state.sidecar.etag = null;
  state.guarded = false;
  const link = new Companion(
    {
      async request(m, p) {
        if (m === "work-system/files/companions") return structuredClone(state);
        if (m === "work-system/files/writeCompanion") {
          assert.equal(p.ifMatch, null);
          state.token = "d".repeat(64);
          state.sidecar.etag = "e".repeat(64);
          return { ...state.sidecar };
        }
        assert.equal(m, "resources/read");
        return {
          contents: [
            {
              uri: state.sidecar.uri,
              text: "different",
              _meta: { etag: state.sidecar.etag },
            },
          ],
        };
      },
    },
    state.primary.uri,
    structuredClone(state),
  );
  await assert.rejects(
    link.commit("candidate", () => true),
    /verify/,
  );
  assert.equal(link.writable, false);
});

test("a missing original or stale root cannot grant an XMP writer", async () => {
  const { openPair } = await import("./companions.ts");
  const state = pairState();
  const denied = {
    async request() {
      throw new Error("denied");
    },
  };
  await assert.rejects(
    openPair(denied, state.primary.uri, new Uint8Array([1])),
    /denied/,
  );
  const host = {
    async request(m, p) {
      if (m === "work-system/files/companions") return state;
      assert.equal(m, "resources/read");
      return {
        contents: [
          { uri: p.uri, blob: "AQ==", _meta: { etag: state.primary.etag } },
        ],
      };
    },
  };
  await assert.rejects(
    openPair(host, state.primary.uri, new Uint8Array([2])),
    /changed/,
  );
  state.primary = null;
  assert.equal(
    await openPair(host, state.sidecar.uri, new Uint8Array([1])),
    undefined,
  );
});
test("a Preview or fixed revision never requests siblings", async () => {
  const { findCameraFile } = await import("./camera-session.ts");
  let called = 0;
  const previous = globalThis.window;
  try {
    globalThis.window = {
      workSystemCraft: {
        resourceUri: "ws-file://project/root/Leaf.CR2?ref=abc",
      },
    };
    for (const preview of [true, false]) {
      await findCameraFile(
        {
          async request() {
            called++;
          },
        },
        "Leaf.CR2",
        new Uint8Array([1]),
        preview,
        false,
      );
    }
    assert.equal(called, 0);
  } finally {
    globalThis.window = previous;
  }
});
test("Camera Raw never serializes unknown adjustments or missing WB calibration", async () => {
  const { patchCamera, cameraSettings } = await import("./camera-raw.ts");
  const packet = { read: () => undefined, rewrite: assert.fail };
  const before = { light: { exposure: 0 }, wb: { mode: "asShot" }, spots: [] };
  const map = { relative: true, kelvin: false };
  await assert.rejects(
    patchCamera({}, 1, packet, map, before, {
      ...before,
      spots: [{ mode: "heal" }],
    }),
    /spots/,
  );
  await assert.rejects(
    patchCamera({}, 1, packet, map, before, {
      ...before,
      wb: { mode: "custom", temp: 5200, tint: 12 },
    }),
    /as-shot/,
  );
  const projection = await cameraSettings(
    {
      execute: async () => ({
        ...map,
        settings: { masks: [{}], spots: [{}], light: { exposure: 1 } },
        skipped: ["Mask: unknown"],
      }),
    },
    "heal_patchmatch",
    1,
  );
  assert.deepEqual(projection.settings, { light: { exposure: 1 } });
});

// Keep the kit's real dirty tracking and the adapter's actual camera save.
// The fixture substitutes the engine and the conditional host acknowledgement.
async function cameraVisit(t, root = "Test.CR2") {
  const { DocumentSync } = await import("../craft-kit/document-sync.ts");
  const { LightSession } = await import("./session.ts");
  const { CameraSession } = await import("./camera-session.ts");
  const original = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLCanvasElement: globalThis.HTMLCanvasElement,
  };
  class Canvas extends EventTarget {
    style = {};
  }
  const canvas = new Canvas();
  globalThis.HTMLCanvasElement = Canvas;
  globalThis.document = {
    getElementById: () => canvas,
    querySelectorAll: () => [],
  };
  globalThis.window = new EventTarget();
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const photo = {
    id: 1,
    fileName: "Test.CR2",
    format: "CR2",
    width: 12,
    height: 10,
    copyOf: null,
    path: "web/hash/Test.CR2",
    edited: true,
  };
  const model = { light: { exposure: 0 } };
  const page = {
    uiInspect: async () => ({ storage: "memory", workers: { alive: 0 } }),
    async execute(id, params) {
      if (id === "catalog.query") return { photos: [photo] };
      if (id === "develop.get") return structuredClone(model);
      if (id === "workSystem.cameraRaw")
        return {
          settings: { light: { exposure: Number(params.xmp) } },
          kelvin: true,
          relative: false,
          skipped: [],
        };
      assert.ok(["app.language.english", "map.tileSource"].includes(id), id);
    },
  };
  const ready = LightSession.prototype.ready;
  let session;
  t.mock.method(LightSession.prototype, "ready", function () {
    session = this;
    return ready.call(this);
  });
  const uri = `ws-file://example/${root}`;
  const writes = [],
    editing = [],
    notices = [];
  const link = {
    uri,
    writable: true,
    existing: false,
    invalidate() {
      this.writable = false;
    },
    async commit(text) {
      writes.push(text);
    },
  };
  const packet = {
    text: "0",
    read: () => "0",
    rewrite: (changes) => changes.get("Exposure2012"),
  };
  const sync = new DocumentSync(
    {
      read: async () => ({ blob: "AA==", etag: "e1", revision: 1 }),
      readDraft: async () => null,
      editing: (dirty) => {
        editing.push(dirty);
      },
      write: assert.fail,
      keepDraft: assert.fail,
      discardDraft: assert.fail,
    },
    {
      show: async () => {},
      capture: assert.fail,
      canSaveOpened: () => lightcraft.canSaveOpened(root),
      canFlushSeparate: () => lightcraft.localEdits(root),
      flushSeparate: () => lightcraft.flushSeparate(page),
    },
    root.endsWith(".xmp"),
    () => {},
  );
  t.after(() => sync.dispose());
  const io = {
    resourceUri: uri,
    notice: (value) => notices.push(value),
    markSeparateDirty: () => sync.markSeparateDirty(),
    flush: t.mock.fn(() => sync.flush(true)),
  };
  window.workSystemCraft = io;
  await lightcraft.ready(page, { preview: false });
  session.name = root;
  session.photo = photo;
  session.catalog = { persist: async () => true };
  session.cameraFile = true;
  session.camera = await CameraSession.open(
    page,
    photo.id,
    { link, packet },
    () => page.execute("develop.get"),
  );
  session.protect(false);
  await sync.load();
  assert.equal(sync.editable, false);
  const edit = (value, event = "lightcraft-edit") => {
    model.light.exposure = value;
    window.dispatchEvent(new Event(event));
  };
  return {
    edit,
    model,
    session,
    io,
    page,
    link,
    sync,
    writes,
    editing,
    notices,
  };
}

test("immediate close before the debounce waits for XMP and drains an edit during the acknowledgement", async (t) => {
  const { edit, sync, editing, writes, link, io } = await cameraVisit(t);
  const first = Promise.withResolvers();
  const ack = Promise.withResolvers();
  link.commit = async (text) => {
    writes.push(text);
    if (writes.length === 1) {
      first.resolve();
      await ack.promise;
    }
  };
  edit(1.25, "lightcraft-edit-start");
  assert.deepEqual(editing, [true]);
  assert.equal(sync.separateDirty, true);
  assert.deepEqual(writes, []);
  const close = sync.flush(true);
  await first.promise;
  assert.equal(sync.dirty, true);
  const blur = sync.flush();
  edit(-0.25);
  ack.resolve();
  assert.deepEqual(await Promise.all([close, blur]), [true, true]);
  assert.deepEqual(writes, ["+1.25", "-0.25"]);
  assert.deepEqual(editing, [true, false]);
  t.mock.timers.tick(1000);
  assert.equal(io.flush.mock.callCount(), 0);
});

test("XMP entry autosave goes through the workspace and a clean Save never writes again", async (t) => {
  const { edit, sync, io, page, writes, editing } = await cameraVisit(
    t,
    "Test.xmp",
  );
  edit(0.75);
  t.mock.timers.tick(849);
  assert.equal(io.flush.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(io.flush.mock.callCount(), 1);
  assert.equal(await io.flush.mock.calls[0].result, true);
  assert.equal(await lightcraft.saveSeparate(page), true);
  assert.equal(await lightcraft.flushSeparate({}), false);
  assert.equal(sync.dirty, false);
  assert.deepEqual(editing, [true, false]);
  assert.deepEqual(writes, ["+0.75"]);
});

test("drag, unsupported adjustments and failed acknowledgements keep close pending", async (t) => {
  const { edit, sync, editing, model, link, writes, notices } =
    await cameraVisit(t);
  edit(1, "pointerdown");
  assert.equal(sync.dirty, true);
  assert.equal(await sync.flush(true), false);
  model.spots = [{ mode: "heal" }];
  window.dispatchEvent(new Event("pointerup"));
  assert.equal(await sync.flush(true), false);
  assert.match(notices.at(-1), /spots/);
  assert.deepEqual(writes, []);
  delete model.spots;
  edit(1);
  link.commit = async () => {
    throw new Error("No acknowledgement");
  };
  assert.equal(await sync.flush(true), false);
  assert.equal(sync.dirty, true);
  assert.deepEqual(editing, [true]);
  edit(0);
  assert.equal(await sync.flush(true), true);
  assert.deepEqual(editing, [true, false]);
});

test("an external replacement while a RAW edit is pending cannot become an ordinary overwrite or draft", async (t) => {
  const { edit, sync, writes, io } = await cameraVisit(t);
  edit(0.5);
  await sync.changed("changed", "other");
  assert.equal(await sync.resolve("overwrite", "other"), false);
  assert.equal(await sync.resolve("keepEditing"), false);
  assert.equal(await sync.flush(true), false);
  assert.equal(sync.dirty, true);
  assert.deepEqual(writes, []);
  io.resourceUri = "ws-file://example/Other.CR2";
  t.mock.timers.tick(1000);
  assert.equal(io.flush.mock.callCount(), 0);
});

test("stale visits, loss of access and device-only photos cannot report a companion save", async (t) => {
  const { edit, io, sync, page, session, link, writes, editing } =
    await cameraVisit(t);
  io.resourceUri = "ws-file://example/Other.CR2";
  edit(1);
  assert.equal(await lightcraft.flushSeparate(page), false);
  io.resourceUri = link.uri;
  const camera = session.camera;
  session.camera = undefined;
  session.cameraFile = false;
  edit(1.5);
  assert.equal(await lightcraft.flushSeparate(page), false);
  assert.deepEqual(editing, []);
  session.camera = camera;
  session.cameraFile = true;
  edit(2);
  session.protect(true);
  assert.equal(await sync.flush(true), false);
  assert.equal(sync.dirty, true);
  assert.deepEqual(writes, []);
});

test("draft replacement checks document identity and protects other metadata", async (t) => {
  const { session, page } = await cameraVisit(t);
  const bytes = (value) => new TextEncoder().encode(JSON.stringify(value));
  assert.equal(
    await lightcraft.canOverwrite(page, session.name, bytes(sample)),
    false,
  );
  session.name = "Existing.lcpreset";
  session.cameraFile = false;
  session.recipes = presets(JSON.stringify(sample));
  const canReplace = (value) =>
    lightcraft.canOverwrite(page, session.name, bytes(value));
  assert.equal(
    await canReplace({ ...sample, settings: { light: { exposure: 1 } } }),
    true,
  );
  assert.equal(await canReplace({ ...sample, id: "replacement" }), false);
  assert.equal(await canReplace({ ...sample, note: "new metadata" }), false);
  assert.equal(await canReplace([sample]), false);
  assert.equal(await canReplace("invalid"), false);
});
