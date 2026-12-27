import assert from "node:assert/strict";
import test from "node:test";
import { attachWorkspace, outputName, preferenceStore } from "./workspace.ts";

test("settings survive hydration, merge single-key writes, remove and clear", () => {
  const calls = [];
  const store = preferenceStore({ palette: "dark" }, (...params) =>
    calls.push(params),
  );
  assert.equal(store.getItem("palette"), "dark");
  store.setItem("palette", "dark");
  store.setItem("units", "mm");
  assert.equal(store.length, 2);
  assert.equal(store.key(1), "units");
  store.removeItem("palette");
  store.clear();
  assert.deepEqual(calls, [
    ["units", "mm"],
    ["palette", null],
    [null, null],
  ]);
  assert.equal(store.getItem("units"), null);
});
test("output names retain formats without paths", () => {
  assert.equal(outputName("C:\\Exports\\page 1.pdf"), "page 1.pdf");
  assert.equal(outputName("folder/scene.mp4"), "scene.mp4");
  for (const name of ["../..", "folder/", "a\u0000b"])
    assert.throws(() => outputName(name));
});
test("file outputs are serialized and reference reads stay in the project", async (t) => {
  const lifetime = new AbortController();
  globalThis.window = {};
  globalThis.document = new EventTarget();
  t.after(() => {
    lifetime.abort();
    delete globalThis.window;
    delete globalThis.document;
  });
  const calls = [];
  const uri = "ws-file://PRJ/linked.png";
  const host = {
    async request(method, params) {
      calls.push(method);
      if (method === "work-system/storage/read")
        return { values: { grid: "1" } };
      if (method === "work-system/files/export")
        return { accepted: params.file.name === "scene.mp4" };
      if (method === "resources/read")
        return { contents: [{ uri, blob: "AQID" }] };
      return { accepted: true };
    },
  };
  const options = {
    print: true,
    background: true,
    uri: () => "ws-file://PRJ/main.fcproj",
    preview: false,
    project: true,
    notice: () => {},
    flush: async () => false,
    signal: lifetime.signal,
  };
  const api = await attachWorkspace(host, options);
  assert.equal(api.preferences.getItem("grid"), "1");
  assert.equal(await api.flush(), false);
  assert.equal(await api.printPdf("proof.pdf", new Blob(["%PDF-"])), true);
  assert.equal(await api.background("final.mp4", "render", {}), true);
  assert.deepEqual(
    await Promise.all([
      api.exportFile("a.png", new Blob(["data"])),
      api.exportFile("scene.mp4", new Uint8Array([4, 5])),
    ]),
    [false, true],
  );
  assert.deepEqual(
    [...new Uint8Array(await (await api.projectFile(uri)).arrayBuffer())],
    [1, 2, 3],
  );
  await assert.rejects(api.projectFile("ws-file://OTHER/image.png"));
  const preview = await attachWorkspace(host, { ...options, preview: true });
  assert.equal(
    await preview.exportFile("scene.mp4", new Blob(["data"])),
    false,
  );
  assert.equal(await preview.background("ignored.mp4", "proxy", {}), false);
  assert.equal(await preview.printPdf("skip.pdf", new Uint8Array()), false);
  assert.deepEqual(calls, [
    "work-system/storage/read",
    "work-system/files/print",
    "work-system/jobs/start",
    "work-system/files/export",
    "work-system/files/export",
    "resources/read",
  ]);
});
