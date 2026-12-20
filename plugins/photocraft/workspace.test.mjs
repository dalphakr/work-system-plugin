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
