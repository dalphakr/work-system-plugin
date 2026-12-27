import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Exercise the shipped controller, its RPC receiver, DocumentSync and resource
// transport. Only the WebAssembly entry and the peer window are test doubles.
async function controller() {
  const entry = fileURLToPath(new URL("./file-screen.tsx", import.meta.url));
  const built = await build({
    configFile: false,
    logLevel: "error",
    publicDir: false,
    build: { write: false, minify: false, lib: { entry, formats: ["es"] } },
    plugins: [
      {
        name: "controller-test",
        enforce: "pre",
        async load(id) {
          if (id === entry)
            return `${await readFile(id, "utf8")}\nexport { CraftFileScreen }; export { setFileActions } from "./menu.ts";`;
          if (id.endsWith("/craft-engine.ts"))
            return "export async function startCraftEngine(id,query,events){return {events}}";
        },
      },
    ],
  });
  const { output } = Array.isArray(built) ? built[0] : built;
  const source = output.find(
    (item) => item.type === "chunk" && item.isEntry,
  ).code;
  return import(
    `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
  );
}
const { CraftFileScreen: Screen, setFileActions } = await controller();
const file = (name) => ({
  name,
  resourceUri: `ws-file://p/${name}`,
  writable: true,
});
const first = file("first.test");
const second = file("second.test");
async function frame(t, menuError) {
  const calls = [],
    opens = [],
    replies = new Map();
  const loaded = Promise.withResolvers();
  const write = Promise.withResolvers();
  let refuse = false;
  let editor,
    requestId = 0;
  const peer = {
    postMessage(message) {
      const { method, id, params } = message;
      if (!method) {
        replies.get(id)?.(message);
        return;
      }
      calls.push([method, params]);
      if (id === undefined) return;
      let result = {};
      if (method === "ui/initialize")
        result = {
          hostContext: {
            "work-system/context": {
              file: first,
              writable: true,
              fileMenu: !!menuError,
            },
          },
        };
      if (
        method === "work-system/files/menu" &&
        params.items.some((item) => item.menuPath)
      ) {
        const code = menuError();
        if (code) {
          send({
            id,
            error: { code: -32602, message: "Rejected", data: { code } },
          });
          return;
        }
      }
      if (method === "work-system/resources/readDraft")
        result = { draft: null };
      if (method === "resources/read")
        result = {
          contents: [
            {
              uri: params.uri,
              text: "initial",
              _meta: { etag: "base", revision: 1 },
            },
          ],
        };
      if (method === "openai/resources/write") {
        write.id = id;
        write.resolve(params);
        return;
      }
      send({ id, result });
    },
  };
  globalThis.window = Object.assign(new EventTarget(), { parent: peer });
  globalThis.document = new EventTarget();
  function send(data) {
    queueMicrotask(() =>
      window.dispatchEvent(
        Object.assign(new Event("message"), {
          source: peer,
          origin: "https://host.invalid",
          data: { jsonrpc: "2.0", ...data },
        }),
      ),
    );
  }
  function request(method, params = {}) {
    const id = `peer-${++requestId}`;
    return new Promise((resolve) => {
      replies.set(id, resolve);
      send({ id, method, params });
    });
  }
  const screen = new Screen({
    id: "fixture",
    title: "Fixture",
    formats: { test: { save: "app" } },
    query: () => "",
    ready: async () => {},
    fileShortcuts: async () => [],
    inspect: async () => ({ token: "edited", busy: false, undo: 1 }),
    async open(page, name) {
      editor = page;
      opens.push(name);
    },
    async save(page) {
      if (refuse)
        throw Object.assign(Error("Keep the source."), {
          name: "UnsafeOverwriteError",
        });
      page.events.saved(new TextEncoder().encode("edited"), first.name);
    },
    missing: async () => [],
  });
  screen.subscribe(() => {
    if (screen.snapshot().doc?.shown) loaded.resolve();
  });
  t.after(async () => {
    await request("ui/resource-teardown");
    delete globalThis.window;
    delete globalThis.document;
  });
  await loaded.promise;
  editor.events.dirty(true);
  return {
    screen,
    opens,
    calls,
    request,
    write,
    send,
    setRefusal(value) {
      refuse = value;
    },
    switchFile: () =>
      request("ui/notifications/tool-input", { arguments: { file: second } }),
  };
}
test("File retains the original URI, scope and dirty edit on refusal, including after Dismiss", {
  timeout: 5000,
}, async (t) => {
  const f = await frame(t);
  f.setRefusal(true);
  assert.equal((await f.request("work-system/save")).result.saved, false);
  const original = f.screen.sync;
  const resource = f.screen.resource;
  const scope = f.screen.scope;
  const refusal = f.screen.snapshot().doc.refusal;
  assert.equal(refusal.message, "Keep the source.");
  f.screen.dismissNotice(refusal);
  assert.equal(f.screen.snapshot().doc.refusal, undefined);
  const blocked = await f.request("ui/notifications/host-context-changed", {
    "work-system/context": { file: second, writable: false },
  });
  assert.ok(blocked.error);
  assert.equal(f.screen.scope, scope);
  assert.equal(f.screen.sync, original);
  assert.equal(f.screen.resource, resource);
  assert.equal(f.screen.snapshot().file.resourceUri, first.resourceUri);
  assert.equal(window.workSystemCraft.resourceUri, first.resourceUri);
  assert.equal(f.screen.snapshot().doc.dirty, true);
  assert.equal(f.screen.snapshot().doc.refusal.message, "Keep the source.");
  assert.ok((await f.switchFile()).error);
  assert.deepEqual(f.opens, [first.name]);
  assert.equal(
    f.calls.filter(
      ([method]) =>
        method === "resources/unsubscribe" ||
        method === "openai/resources/write",
    ).length,
    0,
  );
  f.setRefusal(false);
  const switching = f.switchFile();
  const { uri, revision, ifMatch } = await f.write.promise;
  assert.equal(uri, first.resourceUri);
  assert.equal(ifMatch, "base");
  assert.equal(f.screen.sync, original);
  assert.equal(window.workSystemCraft.resourceUri, first.resourceUri);
  assert.deepEqual(f.opens, [first.name]);
  f.send({ id: f.write.id, result: { etag: "saved", revision } });
  assert.deepEqual((await switching).result, {});
  assert.deepEqual(f.opens, [first.name, second.name]);
  assert.notEqual(f.screen.sync, original);
  assert.equal(f.screen.snapshot().doc.dirty, false);
  assert.equal(f.screen.snapshot().doc.refusal, undefined);
  assert.equal(window.workSystemCraft.resourceUri, second.resourceUri);
  assert.deepEqual(
    f.calls.filter(([method]) => method === "resources/unsubscribe"),
    [["resources/unsubscribe", { uri: first.resourceUri }]],
  );
});
test("File does not commit a replacement after a rejected host write", {
  timeout: 5000,
}, async (t) => {
  const f = await frame(t);
  const switching = f.switchFile();
  await f.write.promise;
  f.send({
    id: f.write.id,
    error: { code: 409, message: "Changed", data: { code: "conflict" } },
  });
  assert.ok((await switching).error);
  assert.deepEqual(f.opens, [first.name]);
  assert.equal(f.screen.snapshot().doc.dirty, true);
  assert.equal(f.screen.snapshot().doc.problem, "conflict");
  assert.equal(window.workSystemCraft.resourceUri, first.resourceUri);
});

test("refusal Undo carries the captured token into adapter dispatch and never retries unguarded", {
  timeout: 5000,
}, async (t) => {
  const f = await frame(t);
  const token = "1:0:0:0:14:0";
  f.screen.adapter.inspect = async () => ({ token, busy: false, undo: 1 });
  f.setRefusal(true);
  assert.equal((await f.request("work-system/save")).result.saved, false);
  const refusal = f.screen.snapshot().doc.refusal;
  const dispatch = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const calls = [];
  let mutations = 0;
  f.screen.adapter.undo = async (page, expected) => {
    calls.push([page, expected]);
    entered.resolve();
    const current = await dispatch.promise;
    if (expected !== undefined && current !== expected)
      throw Error("Changed during dispatch.");
    mutations++;
  };
  const pending = f.screen.undoRefusal(refusal);
  await entered.promise;
  dispatch.resolve("1:0:0:0:15:0");
  await pending;
  assert.deepEqual(calls, [[f.screen.page, token]]);
  assert.equal(mutations, 0);
  assert.equal(f.screen.snapshot().doc.dirty, true);
  assert.equal(f.screen.snapshot().doc.refusal, refusal);
  assert.ok(!f.calls.some(([method]) => method === "openai/resources/write"));
});

for (const legacy of [false, true]) {
  test(`delayed ${legacy ? "legacy" : "current"} actions cannot follow a private selection change`, async (t) => {
    const f = await frame(t, () => (legacy ? "invalid_input" : undefined));
    const calls = [];
    const bind = (target) => () => calls.push(target);
    const row = {
      id: "sort-asc",
      label: "Sort A to Z",
      menu: "Data",
      run: bind("D5:D9"),
    };
    const register = () =>
      setFileActions(
        "sheet",
        [{ ...row, menuPath: [{ label: "Sort", icon: "arrowUpDown" }] }],
        [row],
      );
    const menus = () =>
      f.calls
        .filter(
          ([method, data]) =>
            method === "work-system/files/menu" && data.items.length,
        )
        .map(([, data]) => data);
    const dispatch = async (menu) =>
      (
        await f.request("work-system/files/action", {
          id: row.id,
          revision: menu.revision,
        })
      ).result.accepted;

    const remove = register();
    t.after(remove);
    await new Promise((resolve) => setImmediate(resolve));
    const before = menus().at(-1);
    const status = Promise.withResolvers();
    const delayed = status.promise.then(() => dispatch(before));
    // The public rows are identical, including when a flat fallback reuses a row.
    row.run = bind("H15:H19");
    const clear = register();
    t.after(clear);
    remove();
    const after = menus().at(-1);
    status.resolve();
    assert.equal(await delayed, false);
    assert.deepEqual(calls, []);
    assert.equal(after.revision, before.revision + 1);
    assert.deepEqual(after.items, before.items);
    assert.doesNotMatch(JSON.stringify(menus()), /D5:D9|H15:H19/);
    assert.doesNotThrow(() => structuredClone(after));

    // Notifications and new row objects with the same binding must settle.
    const count = menus().length;
    for (let i = 0; i < 3; ++i) {
      t.after(register());
      f.screen.dismissNotice();
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(menus().length, count);
    assert.equal(await dispatch(after), true);
    assert.deepEqual(calls, ["H15:H19"]);
  });

  test(`file actions use only the current ${legacy ? "legacy" : "nested"} callback list and revision`, {
    timeout: 5000,
  }, async (t) => {
    const f = await frame(t, () => (legacy ? "invalid_input" : undefined));
    const calls = [];
    const item = {
      id: "red",
      menu: "Colors",
      label: "Red",
      menuPath: [{ label: "Background", icon: "paintBucket" }],
      swatch: "#ff0000",
      swatchGroup: "Theme",
      run: (...args) => calls.push(["red", ...args]),
    };
    const chooser = {
      id: "chooser",
      label: "Colors…",
      run: (...args) => calls.push(["chooser", ...args]),
    };
    const menus = () =>
      f.calls
        .filter(
          ([method, data]) =>
            method === "work-system/files/menu" && data.items.length,
        )
        .map(([, data]) => data);
    const action = async (id, revision, value) =>
      (await f.request("work-system/files/action", { id, revision, value }))
        .result.accepted;
    const clear = setFileActions("palette", [item], [chooser]);
    t.after(clear);
    await new Promise((resolve) => setImmediate(resolve));
    const sent = menus();
    assert.equal(sent.length, legacy ? 2 : 1);
    const { revision, items } = sent.at(-1);
    const { id } = legacy ? chooser : item;
    assert.equal(items.length, 1);
    assert.equal(items[0].id, id);
    if (legacy) {
      assert.ok(revision > sent[0].revision);
      assert.equal(await action(item.id, sent[0].revision), false);
    }
    assert.equal(await action(legacy ? item.id : chooser.id, revision), false);
    assert.equal(await action(id, revision, 1), false);
    assert.equal(await action(id, revision), true);
    const dispose = setFileActions(
      "palette",
      [{ ...item, disabled: true }],
      [{ ...chooser, disabled: true }],
    );
    t.after(dispose);
    const disabled = menus().at(-1);
    assert.ok(disabled.revision > revision);
    assert.equal(await action(id, revision), false);
    assert.equal(await action(id, disabled.revision), false);
    dispose();
    assert.equal(await action(id, disabled.revision), false);
    assert.deepEqual(calls, [[id]]);
  });
}
