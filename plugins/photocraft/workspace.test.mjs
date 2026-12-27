import assert from "node:assert/strict";
import test from "node:test";
import { editorPreferences } from "./preferences.ts";
import {
  listImages,
  outputName,
  PlacementFile,
  placedSource,
  readImage,
  recallImages,
  rememberImage,
} from "./workspace.ts";

const item = {
  name: "Sky.png",
  resourceUri: "ws-file://project/images/Sky.png",
  path: "images/Sky.png",
  source: "local",
  projectName: "Demo",
  kind: "file",
};
const source = "ws-file://project/cover.pcraft";
const host = {
  async request(method, params) {
    assert.equal(method, "work-system/command");
    assert.deepEqual(params, {
      name: "customFile.list",
      input: { kind: "file", extension: "png" },
    });
    return {
      items: [
        item,
        { ...item, resourceUri: "ws-file://other/images/Sky.png" },
        { ...item, resourceUri: source },
        { ...item, path: "index.html" },
      ],
    };
  },
};

test("a project image is offered only in scope, then read again through its exact URI", async () => {
  assert.deepEqual(await listImages(host, "png", source), [item]);
  await assert.rejects(listImages(host, "txt", source));
  let calls = 0;
  const api = {
    resourceUri: source,
    projectFile: async (uri) => {
      assert.equal(uri, item.resourceUri);
      calls++;
      return new File(["pixels"], item.name);
    },
  };
  const picked = await readImage(api, item);
  assert.equal(picked.ext, "png");
  assert.equal(picked.digest.length, 64);
  await assert.rejects(
    readImage(api, { ...item, resourceUri: "ws-file://other/img.png" }),
  );
  await assert.rejects(readImage(api, { ...item, resourceUri: source }));
  assert.equal(calls, 1);
});

test("a paired project file is restored only while the member can read it and its Smart Object is present", async () => {
  const memory = new Map();
  const api = {
    resourceUri: source,
    recall: async (k) => memory.get(k),
    remember: async (k, v) => memory.set(k, structuredClone(v)),
    projectFile: async () => new File(["initial"], item.name),
  };
  const picked = await readImage(api, item);
  const original = { id: 1, name: item.name, blob: "a".repeat(64) };
  const added = { id: 2, name: item.name, blob: "b".repeat(64) };
  assert.equal(placedSource([], [original, added], picked), null);
  assert.equal(placedSource([original], [original], picked), null);
  const record = placedSource([original], [original, added], picked);
  const { write } = rememberImage(api, [], record);
  await write;
  assert.deepEqual(Object.keys(record).sort(), [
    "blob",
    "digest",
    "ext",
    "uri",
  ]);
  const restore = async (layers) =>
    (await recallImages(api, host, layers)).accessible;
  assert.deepEqual(await restore([added]), [{ item, changed: false }]);
  assert.deepEqual(await restore([original]), []);
  api.projectFile = async () => new File(["changed"], item.name);
  assert.deepEqual(await restore([added]), [{ item, changed: true }]);
  api.projectFile = async () => {
    throw new Error("forbidden");
  };
  assert.deepEqual(await restore([added]), []);
});

test("preferences restore visual settings without credentials, history or action shortcuts", () => {
  const values = new Map();
  const storage = {
    getItem: (k) => values.get(k),
    setItem: (k, v) => values.set(k, v),
  };
  const key = "photocraft.preferences";
  const prefs = editorPreferences(storage, false);
  prefs.setItem(
    key,
    JSON.stringify({
      interface: { showCanvasDots: false, other: "private" },
      historyLog: { path: "private" },
      integrations: { token: "private" },
      shortcuts: { "file.save": "F5" },
    }),
  );
  assert.deepEqual(JSON.parse(values.get(key)), {
    interface: { showCanvasDots: false },
  });
  const restored = JSON.parse(editorPreferences(storage, true).getItem(key));
  assert.equal(restored.interface.showCanvasDots, false);
  assert.equal(restored.interface.language, "en");
  assert.equal(restored.shortcuts, undefined);
  assert.equal(editorPreferences(undefined, true).getItem("missing"), null);
});

test("rendered and layered outputs have their own names and a single drop supplies bytes only once", async () => {
  assert.equal(outputName("Photo.v1.PCRAFT", "pcraft"), "Photo.v1 copy.pcraft");
  assert.equal(outputName("Photo.png", "png"), "Photo copy.png");
  assert.equal(outputName("Photo.pcraft", "jpg"), "Photo copy.jpg");
  const image = new PlacementFile(["one"], "one.png");
  const [first, second] = await Promise.allSettled([
    image.arrayBuffer(),
    image.arrayBuffer(),
  ]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
});

test("header actions honor the native enabled set and separate the command groups", async () => {
  const { commandItems, headerCommands } = await import("./commands.ts");
  const received = [];
  const actions = commandItems(
    new Set(["edit.redo", "select.inverse", "more"]),
    (id) => received.push(id),
  );
  assert.deepEqual(
    actions.filter((a) => a.placement === "toolbar").map((a) => a.label),
    ["Undo", "Redo"],
  );
  assert.deepEqual(
    [...new Set(actions.flatMap((a) => a.menu ?? []))],
    ["Image", "Select", "Filter", "View"],
  );
  assert.deepEqual(
    actions
      .filter((a) => a.placement === "toolbar")
      .map((a) => [a.icon, a.presentation]),
    [
      ["undo", "icon"],
      ["redo", "icon"],
    ],
  );
  assert.deepEqual(
    [...new Set(actions.filter((a) => a.menu).map((a) => a.menuIcon))],
    ["image", "squareDashed", "wand", "grid3x3"],
  );
  assert.ok(actions.every((a) => a.icon));
  assert.equal(new Set(actions.map((a) => a.id)).size, headerCommands.length);
  for (const item of actions) item.run();
  assert.deepEqual(received, ["edit.redo", "select.inverse", "more"]);
});

test("inspector associates only authorized, unambiguous Smart Object sources", async () => {
  const { layerSources } = await import("./commands.ts");
  const embedded = [
    { id: 12, blob: "a", name: "Sky.png" },
    { id: 15, blob: "b", name: "Sky.png" },
  ];
  const record = { uri: item.resourceUri, blob: "b" };
  const refs = [{ item, changed: true }];
  assert.deepEqual(layerSources(embedded, [record], refs), [
    [15, item.path, true],
  ]);
  assert.deepEqual(layerSources(embedded, [record], []), []);
  assert.deepEqual(
    layerSources(
      embedded,
      [record, { ...record, uri: "ws-file://project/other/Sky.png" }],
      refs,
    ),
    [],
  );
  assert.deepEqual(
    layerSources(
      [{ ...embedded[1], id: Number.MAX_SAFE_INTEGER + 1 }],
      [record],
      refs,
    ),
    [],
  );
});

test("revoked, disposed and nested views cannot reuse file commands", async () => {
  const { FileTools } = await import("./tools.ts");
  const { fileActions } = await import("../craft-kit/menu.ts");
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  const calls = [];
  const tools = new FileTools(
    { recall: async () => [] },
    host,
    true,
    () => [],
    {
      access: () => {},
      command: (id) => calls.push(id),
      exportCopy: (format) => calls.push(format),
    },
  );
  try {
    tools.allowEditing(true);
    tools.enabled("edit.undo");
    const undo = fileActions().find((item) => item.label === "Undo");
    const png = fileActions().find((item) => item.id === "export-png");
    assert.equal(undo.disabled, false);
    const toolbar = fileActions().filter(
      (item) => item.placement === "toolbar",
    );
    assert.deepEqual(
      toolbar.map((item) => item.icon),
      ["undo", "redo", "imagePlus"],
    );
    assert.deepEqual(
      toolbar.map((item) => !!item.separator),
      [false, false, true],
    );
    const exports = fileActions().filter((item) => item.group === "export");
    assert.ok(exports.length >= 2);
    assert.ok(exports.every((item) => item.icon === undefined));
    assert.equal(
      new Set(fileActions().map((item) => item.id)).size,
      fileActions().length,
    );
    undo.run();
    tools.child(true);
    await png.run();
    assert.equal(
      fileActions().find((item) => item.id === "place-image").disabled,
      true,
    );
    tools.child(false);
    tools.allowEditing(false);
    undo.run();
    assert.equal(
      fileActions().some((item) => item.placement === "toolbar"),
      false,
    );
    tools.dispose();
    undo.run();
    await png.run();
    assert.deepEqual(calls, ["edit.undo"]);
    assert.equal(fileActions().length, 0);
  } finally {
    tools.dispose();
    if (previousWindow) globalThis.window = previousWindow;
    else delete globalThis.window;
    if (previousDocument) globalThis.document = previousDocument;
    else delete globalThis.document;
  }
});
