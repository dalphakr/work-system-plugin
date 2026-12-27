import assert from "node:assert/strict";
import test from "node:test";
import { adapterRequestAllowed, documentResource } from "./file-resource.ts";
import { sourceSave } from "./source-save.ts";

const page = {};
const name = "source.dat";
const app = Uint8Array.of(1);

test("both capture modes transform the actual source candidate exactly once", async () => {
  const calls = [];
  const adapter = {
    async encode(p, format) {
      assert.equal(p, page);
      assert.equal(format, "native");
      return "Ag==";
    },
    async transformSave(p, filename, bytes) {
      assert.equal(p, page);
      assert.equal(filename, name);
      calls.push(...bytes);
      return Uint8Array.of(0, 3, 4).subarray(1, 2);
    },
  };
  for (const mode of ["app", { encode: "native" }]) {
    assert.equal(await sourceSave(adapter, page, name, mode, app), "Aw==");
    assert.equal(
      await sourceSave({ encode: adapter.encode }, page, name, mode, app),
      mode === "app" ? "AQ==" : "Ag==",
    );
  }
  assert.deepEqual(calls, [1, 2]);
});

test("a rejected or empty mapping cannot fall back to engine bytes", async () => {
  for (const transformSave of [
    async () => {
      throw Error("unsafe");
    },
    async () => new Uint8Array(),
    async () => undefined,
  ]) {
    const adapter = { encode: async () => "Ag==", transformSave };
    for (const mode of ["app", { encode: "native" }])
      await assert.rejects(sourceSave(adapter, page, name, mode, app));
  }
});

const uri = "ws-file://demo/Project.package";
test("companion transport is bound to the current project root and grant", () => {
  const observe = "work-system/files/companions";
  const write = "work-system/files/writeCompanion";
  const access = { resourceUri: uri, fileWorkspace: true, writable: true };
  assert.equal(adapterRequestAllowed(observe, { uri }, access), true);
  assert.equal(adapterRequestAllowed(write, { uri }, access), true);
  assert.equal(
    adapterRequestAllowed(write, { uri }, { ...access, writable: false }),
    false,
  );
  for (const method of [observe, write]) {
    for (const override of [
      { ref: "main" },
      { attachment: true },
      { resourceUri: undefined },
      { fileWorkspace: false },
    ])
      assert.equal(
        adapterRequestAllowed(method, { uri }, { ...access, ...override }),
        false,
      );
    assert.equal(
      adapterRequestAllowed(method, { uri: `${uri}.other` }, access),
      false,
    );
    assert.equal(adapterRequestAllowed(method, {}, access), false);
    const remote = "https://example.invalid/a";
    assert.equal(
      adapterRequestAllowed(
        method,
        { uri: remote },
        { ...access, resourceUri: remote },
      ),
      false,
    );
  }
  assert.equal(adapterRequestAllowed("resources/read", { uri }, access), true);
  assert.equal(
    adapterRequestAllowed(
      "work-system/command",
      { name: "customFile.list" },
      access,
    ),
    true,
  );
  assert.equal(
    adapterRequestAllowed(
      "work-system/command",
      { name: "customFile.create" },
      access,
    ),
    false,
  );
  assert.equal(
    adapterRequestAllowed("openai/resources/write", { uri }, access),
    false,
  );
});

test("folder writes use only the exact declared member and keep legacy single files", async () => {
  const path = "document.native";
  const child = `${uri}/${path}`;
  const entry = { path, uri: child };
  for (const entries of [
    null,
    [entry],
    [entry, entry],
    [{ ...entry, uri }],
    [],
  ]) {
    const host = {
      async request(method, params) {
        if (method === "resources/read") {
          const target = params.uri;
          if (target === uri && entries)
            return {
              contents: [
                {
                  uri,
                  mimeType: "application/json",
                  text: JSON.stringify(entries),
                },
              ],
            };
          return {
            contents: [
              { uri: target, blob: "AQ==", _meta: { etag: "e1", revision: 1 } },
            ],
          };
        }
        assert.equal(method, "openai/resources/write");
        assert.equal(params.uri, entries ? child : uri);
        assert.equal(params.ifMatch, "e1");
        return { etag: "e2", revision: params.revision };
      },
    };
    const resource = documentResource(host, uri, path);
    if (entries && (entries.length !== 1 || entries[0].uri !== child)) {
      await assert.rejects(resource.read());
      continue;
    }
    assert.equal((await resource.read()).blob, "AQ==");
    assert.equal(resource.matches(child), !!entries);
    await resource.write({ blob: "Ag==", ifMatch: "e1", revision: 2 });
  }
});
