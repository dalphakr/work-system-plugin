import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { documentResource } from "../craft-kit/file-resource.ts";
import { loadFiles } from "../craft-kit/global-resource.ts";
import { HostError } from "../craft-kit/host.ts";
import { pickerFixture } from "../craft-kit/picker-fixture.mjs";
import { figcraft, formats, isSourceSave } from "./figcraft.ts";

const manifest = JSON.parse(
  readFileSync(new URL("plugin.json", import.meta.url), "utf8"),
);
const archive = readFileSync(new URL("assets/Blank.figcraft", import.meta.url));
const name = "Untitled.figcraft";
const source = { id: 8, index: 0, active: true };
const layer = {
  id: 7,
  name: "Title",
  type: "TEXT",
  guid: "17e194b3518e20dfab73ac141d11ade0",
  characters: "Overview",
  width: 72,
  height: 24,
};
const save = {
  name,
  saveAs: false,
  id: "save-1",
  bytes: Uint8Array.from(archive).buffer,
};

test("only native files have a save target, and both screens match the manifest", () => {
  assert.equal(manifest.name, figcraft.id);
  assert.equal(manifest.version, "0.5.0");
  const ws = manifest.extensions["work-system"];
  assert.deepEqual(
    ws.fileTypes
      .filter((t) => t.kind === "file")
      .map((t) => t.extension)
      .sort(),
    Object.keys(formats).sort(),
  );
  const folders = ws.fileTypes.filter((t) => t.kind === "folder");
  assert.equal(folders.length, 1);
  const [folder] = folders;
  assert.equal(folder.extension, "figcraft");
  assert.equal(folder.template, "template");
  assert.deepEqual(
    ws.fileTypes.filter((t) => t.preferred).map((t) => [t.kind, t.extension]),
    [
      ["folder", "figcraft"],
      ["file", "figcraft"],
    ],
  );
  assert.equal(
    JSON.parse(readFileSync(new URL("package.json", import.meta.url))).version,
    manifest.version,
  );
  assert.deepEqual(
    JSON.parse(readFileSync(new URL("directory.json", import.meta.url)))
      .editable,
    ["figcraft"],
  );
  assert.deepEqual(folder.required, [formats.figcraft.folderMember]);
  assert.deepEqual(
    readFileSync(
      new URL(`${folder.template}/${folder.required[0]}`, import.meta.url),
    ),
    archive,
  );
  for (const row of ws.fileTypes) assert.match(row.icon, /\.svg$/);
  for (const entry of ["file", "preview"])
    assert.deepEqual(
      ws.screens.find((s) => s.type === entry).extensions.sort(),
      Object.keys(formats).sort(),
    );
  assert.deepEqual(
    ws.screens.find((s) => s.type === "global"),
    { type: "global", resource: "global.html" },
  );
  assert.deepEqual(
    Object.keys(formats).filter((k) => formats[k].save),
    ["figcraft"],
  );
  assert.ok(archive.includes("document.json"));
});

test("control and managed page saves are enabled, author stays a single value", () => {
  const author = "A + B &host=parent";
  const params = new URLSearchParams(
    figcraft.query({ author, preview: false }),
  );
  assert.equal(params.get("save"), "managed");
  assert.ok(params.has("control"));
  assert.equal(params.get("author"), author);
  assert.equal(params.has("host"), false);
});

test("copies, exports, wrong names and non-native bytes cannot acknowledge a document write", () => {
  assert.ok(isSourceSave(save, name));
  for (const change of [
    { saveAs: true },
    { name: "Other.figcraft" },
    { name: "Untitled.fig" },
    { id: undefined },
    { bytes: new ArrayBuffer(16) },
  ])
    assert.equal(isSourceSave({ ...save, ...change }, name), false);
  assert.equal(
    isSourceSave({ ...save, name: "Source.fig" }, "Source.fig"),
    false,
  );
});

async function engine(
  t,
  { preview = false, repair = [], foreign = false } = {},
) {
  const canvas = new EventTarget();
  const before = globalThis.document;
  globalThis.document = {
    getElementById: (key) => (key === "figcraft_canvas" ? canvas : null),
  };
  t.after(() => {
    if (before) globalThis.document = before;
    else delete globalThis.document;
  });
  const calls = [];
  const state = {
    list: [],
    pending: 0,
    nodes: new Map([[layer.id, layer]]),
    selection: [layer.id],
    currentPage: 1,
    history: { undo: ["Create layer"], redo: 0 },
    busy: false,
  };
  canvas.addEventListener("figcraft:open", (e) => {
    assert.equal(e.detail.name, name);
    assert.deepEqual(new Uint8Array(e.detail.bytes), new Uint8Array(archive));
    state.pending = 1;
  });
  const page = {
    async commands() {
      return ["file.save", "file.new", "edit.undo", "file.saveVersion"].map(
        (id, i) => ({
          id,
          shortcut: ["Cmd+S", "Cmd+N", "Cmd+Z", "Alt+Cmd+S"][i],
        }),
      );
    },
    async execute(command, args) {
      calls.push([command, args]);
      if (command === "file.open")
        return foreign
          ? { index: 0, warnings: [] }
          : { index: 0, repairs: repair };
      if (command === "doc.list") return state.list.slice();
      if (command === "file.save") {
        canvas.dispatchEvent(
          new CustomEvent("figcraft:save", { detail: save }),
        );
        return { name, pending: true, saved: false, bytes: archive.length };
      }
    },
    async uiInspect() {
      const pendingOpens = state.pending;
      if (state.pending) {
        state.pending = 0;
        state.list = [
          { ...source, id: (state.list.at(-1)?.id ?? source.id - 1) + 1 },
        ];
      }
      return {
        pendingOpens,
        tool: { busy: state.busy },
        comments: { draft: null, editing: null },
        status: { undo: state.history.undo.length, redo: 0 },
      };
    },
    async docInspect() {
      return {
        id: 8,
        dirty: false,
        kind: "design",
        name: "Untitled",
        pages: [
          { id: 1, name: "Art" },
          { id: 2, name: "Other" },
        ],
        currentPage: state.currentPage,
        images: 0,
        variables: 0,
        selection: state.selection,
        history: state.history,
        textEdit: null,
      };
    },
    async request(method, { id, document, command }) {
      if (method === "engine.execute") {
        assert.equal(document, source.id);
        assert.equal(command, "branch.list");
        return [{ index: 1 }];
      }
      assert.equal(method, "node.get");
      return state.nodes.get(id) ?? null;
    },
  };
  await figcraft.ready(page, { preview });
  const open = () => figcraft.open(page, name, archive.toString("base64"));
  return { page, open, calls, state };
}

test("page transport waits for open, saves by the bound UID and rejects a replacement tab", async (t) => {
  const { page, open, calls, state } = await engine(t);
  await open();
  assert.equal(figcraft.canSaveOpened(name), true);
  await figcraft.save(page);
  assert.deepEqual(
    calls.filter(([c]) => c === "file.save"),
    [["file.save", {}]],
  );
  state.list = [{ ...source, id: 12 }];
  await assert.rejects(figcraft.save(page), /linked design/);

  assert.deepEqual(await figcraft.fileShortcuts(page), ["Cmd+S", "Cmd+N"]);
  state.busy = true;
  assert.equal((await figcraft.inspect(page)).busy, true);
});

test("native repairs and mislabeled imports stop before any save", async (t) => {
  for (const opts of [{ repair: ["image skipped"] }, { foreign: true }]) {
    const { page, open, calls } = await engine(t, opts);
    if (opts.foreign) await assert.rejects(open(), /archive is an import/);
    else await open();
    assert.equal(figcraft.canSaveOpened(name), false);
    await assert.rejects(figcraft.save(page), /read-only/);
    assert.ok(calls.some(([c]) => c === "file.close"));
    assert.ok(!calls.some(([c]) => c === "file.save"));
  }
});

test("preview hides chrome, fits the canvas and cannot write", async (t) => {
  const { page, open, calls } = await engine(t, { preview: true });
  await open();
  assert.deepEqual(calls.slice(-2), [
    ["view.toggleUi", { on: true }],
    ["view.zoomFit", {}],
  ]);
  await assert.rejects(figcraft.save(page), /read-only/);
  assert.equal(figcraft.editsOnKey({ key: "ArrowLeft" }), true);
  assert.equal(figcraft.editsOnKey({ key: "c", metaKey: true }), false);
  assert.equal(figcraft.editsOnKey({ key: "g", ctrlKey: true }), true);
});

test("comments survive page switches and renames, but flag removed or replaced layers", async (t) => {
  const { page, open, calls, state } = await engine(t);
  await open();
  const { label, data } = await figcraft.selection(page);
  assert.equal(label, "Art / Title");
  state.currentPage = 2;
  state.nodes.set(7, { ...layer, name: "Heading" });
  await figcraft.reveal(page, data);
  assert.deepEqual(calls.slice(-3), [
    ["page.select", { id: 1 }],
    ["select.set", { ids: [7] }],
    ["view.zoomSelection", {}],
  ]);
  assert.deepEqual(
    await figcraft.missing(page, [data, null, { ...data, page: 5 }]),
    [false, true, true],
  );
  state.nodes.set(7, { ...layer, guid: "1".repeat(32) });
  assert.deepEqual(await figcraft.missing(page, [data]), [true]);
  state.nodes.clear();
  assert.deepEqual(await figcraft.missing(page, [data]), [true]);
});

test("large selections have bounded context and anchors", async (t) => {
  const { page, open, state } = await engine(t);
  await open();
  state.selection = Array.from({ length: 110 }, (_, i) => i + 2);
  for (const id of state.selection)
    state.nodes.set(id, {
      ...layer,
      id,
      characters: "x".repeat(5000),
      name: "🧑".repeat(400),
    });
  const place = await figcraft.selection(page);
  assert.ok(Buffer.byteLength(JSON.stringify(place.data)) <= 4096);
  assert.ok(place.label.length <= 200);
  const { structured } = await figcraft.context(page, name);
  assert.equal(structured.selectedCount, 110);
  assert.equal(structured.selection.length, 10);
  assert.equal(structured.selection[0].text.length, 240);
});

test("only a branch of the linked document can share its native archive", async (t) => {
  const { page, open, calls, state } = await engine(t);
  await open();
  state.list = [
    { ...source, active: false },
    { id: 9, index: 1, active: true },
  ];
  await figcraft.save(page);
  state.list.push({ id: 10, index: 2, active: false });
  await assert.rejects(figcraft.save(page), /linked design/);
  assert.equal(calls.filter(([key]) => key === "file.save").length, 1);
});

test("an asynchronous preservation check cannot cross a reload or write revocation", async (t) => {
  const { page, open } = await engine(t);
  await open();
  const capture = () =>
    figcraft.transformSave(page, name, new Uint8Array(archive));
  assert.deepEqual(Buffer.from(await capture()), archive);
  await assert.rejects(
    figcraft.transformSave(page, "another.figcraft", archive),
    /changed/,
  );
  const pending = capture();
  figcraft.readOnly(true);
  t.after(() => figcraft.readOnly(false));
  await assert.rejects(pending, /changed/);
  figcraft.readOnly(false);
  const second = capture();
  const reload = open();
  await assert.rejects(second, /changed/);
  await reload;
  assert.deepEqual(Buffer.from(await capture()), archive);
});

test("a revoked write grant blocks the save event and prevents new saves", async (t) => {
  const { page, open, calls } = await engine(t);
  await open();
  let observed = 0;
  document
    .getElementById("figcraft_canvas")
    .addEventListener("figcraft:save", () => observed++);
  figcraft.readOnly(true);
  t.after(() => figcraft.readOnly(false));
  await assert.rejects(figcraft.save(page), /read-only/);
  assert.equal(calls.filter(([key]) => key === "file.save").length, 0);
  await page.execute("file.save", {});
  assert.equal(observed, 0);
  figcraft.readOnly(false);
  await figcraft.save(page);
  assert.equal(observed, 1);
});

test("export routes use the selected document, keep the source independent and refuse partial data", async () => {
  const { exportDesign, outputName, exportCommand } = await import(
    "./output.ts"
  );
  const writes = [];
  let response = { data: archive.toString("base64"), bytes: archive.length };
  const page = {
    async request(method, payload) {
      assert.equal(method, "engine.execute");
      assert.deepEqual(payload, {
        document: 8,
        command: "file.saveAs",
        params: { data: true },
      });
      return response;
    },
  };
  const io = {
    async exportFile(name, bytes) {
      writes.push([name, Buffer.from(bytes)]);
      return false;
    },
  };
  const run = (current = true) =>
    exportDesign(page, io, name, 8, "figcraft", 1, () => current);
  assert.equal(await run(), false);
  assert.deepEqual(writes, [["Untitled-copy.figcraft", archive]]);
  await assert.rejects(run(false), /changed/);
  response = { ...response, bytes: 1 };
  await assert.rejects(run(), /requested file/);
  assert.equal(writes.length, 1);
  assert.equal(outputName("../../sample.png", "Sample.PNG"), "sample-copy.png");
  assert.throws(() => outputName("bad\u0000file.pdf", name));
  assert.deepEqual(exportCommand("jpg", 3), {
    command: "file.export",
    params: { format: "jpg", scale: 3 },
  });
  assert.throws(() => exportCommand("png", 9));
  assert.throws(() => exportCommand("bogus", 1));
});

test("idless native copies leave the managed save channel untouched", async () => {
  const { handoffOutput } = await import("./output.ts");
  const events = [];
  const io = {
    async exportFile(name, bytes) {
      events.push([name, bytes.byteLength]);
      return true;
    },
  };
  assert.equal(handoffOutput(io, save, name), false);
  assert.equal(
    handoffOutput(
      io,
      { ...save, bytes: new ArrayBuffer(0), id: undefined },
      name,
    ),
    false,
  );
  assert.equal(
    handoffOutput(
      io,
      { ...save, name: "../Untitled.pdf", id: undefined },
      name,
    ),
    true,
  );
  assert.deepEqual(events, [["Untitled.pdf", archive.length]]);
});

async function imageFixture() {
  const { ProjectAssets } = await import("./assets.ts");
  const item = { name: "tile.png", resourceUri: "ws-file://test/tile.png" };
  const initial = {
    uri: item.resourceUri,
    id: 3,
    guid: "a".repeat(32),
    image: "b".repeat(64),
  };
  const state = {
    current: true,
    missing: false,
    failWrite: false,
    stored: { images: [], fonts: [] },
    ops: [],
    generation: initial.guid,
    fill: initial.image,
  };
  const workspace = {
    resourceUri: "ws-file://test/art.figcraft",
    async recall() {
      return structuredClone(state.stored);
    },
    async remember(key, next) {
      assert.equal(key, "figcraft.links.v1");
      if (state.failWrite) throw new Error("Storage full");
      state.stored = structuredClone(next);
    },
    async projectFile(uri) {
      assert.equal(uri, item.resourceUri);
      if (state.missing) throw new Error("No access");
      return new File(["new"], item.name);
    },
  };
  const page = {
    async request(method, payload) {
      assert.equal(payload.document, 8);
      if (method === "node.get")
        return {
          id: 3,
          guid: state.generation,
          fills: [{ image: state.fill }],
        };
      state.ops.push(payload.command);
      if (payload.command === "image.data") return { data: btoa("old") };
      if (payload.command === "image.place") {
        assert.equal(payload.params.name, "tile");
        return { id: 3, image: initial.image };
      }
      if (payload.command === "image.replace") {
        assert.deepEqual(payload.params, {
          data: btoa("new"),
          ids: [3],
          index: 0,
        });
        return { changed: 1, image: "c".repeat(64) };
      }
      throw new Error("Unexpected command");
    },
  };
  const links = new ProjectAssets(page, workspace, () => state.current);
  await links.restore();
  links.setWritable(true);
  return { links, item, state, initial, workspace };
}

test("project links store only IDs and hashes, protect local changes and recheck access", async () => {
  const { links, item, state, initial } = await imageFixture();
  await links.place(8, item, true);
  assert.deepEqual(state.stored, { images: [initial], fonts: [] });
  state.generation = "e".repeat(32);
  assert.deepEqual(await links.refresh(8), { updated: 0, skipped: 1 });
  state.generation = initial.guid;
  state.fill = "d".repeat(64);
  assert.deepEqual(await links.refresh(8), { updated: 0, skipped: 1 });
  state.fill = initial.image;
  state.missing = true;
  assert.deepEqual(await links.refresh(8), { updated: 0, skipped: 1 });
  assert.deepEqual(state.ops, ["image.place"]);
  state.missing = false;
  assert.deepEqual(await links.refresh(8), { updated: 1, skipped: 0 });
  assert.deepEqual(state.ops, ["image.place", "image.data", "image.replace"]);
  assert.equal(state.stored.images[0].image, "c".repeat(64));
  await links.unlink();
  assert.equal(links.count, 0);
});

test("storage failure preserves a placed copy and late asset requests cannot edit another file", async () => {
  const { links, item, state, workspace } = await imageFixture();
  state.failWrite = true;
  assert.match(await links.place(8, item, true), /Placed a copy/);
  assert.equal(links.count, 0);
  state.failWrite = false;
  const pending = links.place(8, item, true);
  workspace.resourceUri = "ws-file://test/other.figcraft";
  await assert.rejects(pending, /changed/);
  assert.deepEqual(state.ops, ["image.place"]);
});

test("a forgotten link cannot return during a project read", async () => {
  const { links, item, state, workspace } = await imageFixture();
  await links.place(8, item, true);
  let finish;
  workspace.projectFile = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const pending = links.refresh(8);
  await links.unlink();
  finish(new File(["changed"], item.name));
  assert.deepEqual(await pending, { updated: 0, skipped: 1 });
  assert.deepEqual(state.ops, ["image.place"]);
  assert.deepEqual(state.stored, { images: [], fonts: [] });
});

test("assets and restored references use only a live same-project path", async () => {
  const { projectAsset } = await import("./assets.ts");
  const owner = "ws-file://test/Art.figcraft";
  assert.equal(
    projectAsset(owner, "ws-file://test/Images/One%20two.png"),
    true,
  );
  for (const uri of [
    owner,
    `${owner}/document.figcraft`,
    "ws-file://other/p.png",
    "ws-file://test/../p.png",
    "ws-file://test/x%2Fy.png",
    "ws-file://test/x.png?ref=a",
    "ws-file://test/x.png#h",
    "ws-file://u@test/a.png",
    "https://test/a.png",
  ]) {
    assert.equal(projectAsset(owner, uri), false, uri);
  }
});
test("a stale image selection cannot be relinked over a newer layer", async () => {
  const { links, item, state } = await imageFixture();
  const target = await links.target(8, [3]);
  state.fill = "f".repeat(64);
  await assert.rejects(links.place(8, item, true, target), /changed/);
  assert.deepEqual(state.ops, []);
  assert.equal(links.count, 0);
});

test("REST resolution only considers named local placeholders", async () => {
  const { restSlots } = await import("./rest.ts");
  const tree = {
    id: 1,
    children: [
      {
        id: 2,
        fills: [
          {},
          { image: "photo1" },
          { image: "../photo2" },
          { image: "rest-image-missing" },
          { image: "a".repeat(64) },
        ],
      },
      { id: 3, strokes: [{ image: "photo1" }] },
    ],
  };
  assert.deepEqual(
    [...restSlots(tree)],
    [
      [
        "photo1",
        [
          { id: 3, target: "stroke", index: 0 },
          { id: 2, target: "fill", index: 1 },
        ],
      ],
    ],
  );
});

test("the workspace keeps one design command surface and preserves board-specific tools", async () => {
  const { editorActions } = await import("./actions.ts");
  const calls = [];
  const run = async (...args) => calls.push(args);
  const wide = editorActions(false, true, false, run, "ellipse");
  const narrow = editorActions(false, true, true, run);
  const board = editorActions(true, true, true, run);
  const readOnly = editorActions(false, false, false, run);
  const toolbar = (items) => [
    ...new Set(
      items
        .filter((item) => item.placement)
        .map((item) => item.menu?.toLowerCase() ?? item.id),
    ),
  ];
  assert.deepEqual(toolbar(wide), [
    "move",
    "frame",
    "rectangle",
    "pen",
    "text",
    "present",
  ]);
  const centered = wide.filter((a) => a.placement === "center");
  assert.equal(centered.length, 16);
  assert.deepEqual(
    centered
      .filter((a) => a.menuIcon || !a.menu)
      .map((a) => a.menuIcon ?? a.icon),
    ["cursor", "frame", "rectangleHorizontal", "path", "type"],
  );
  assert.deepEqual(
    centered.filter((a) => a.checked).map((a) => a.id),
    ["ellipse"],
  );
  const row = (id) => wide.find((item) => item.id === id);
  assert.equal(row("prototype").icon, "workflow");
  assert.equal(row("commands").icon, "command");
  assert.equal(row("minimize").icon, "panelRight");
  assert.equal(row("comment").icon, "messageSquareText");
  assert.equal(row("annotation").icon, "penLine");
  assert.equal(row("design").menuIcon, "appWindow");
  assert.deepEqual(toolbar(narrow), ["present"]);
  assert.deepEqual(toolbar(readOnly), ["present"]);
  assert.ok(board.some((item) => item.id === "timer"));
  assert.ok(
    !board.some((item) => item.id === "present" || item.menu === "Mode"),
  );
  for (const menu of [wide, narrow, board, readOnly]) {
    assert.equal(new Set(menu.map((item) => item.id)).size, menu.length);
    assert.ok(
      menu.every(
        (item) =>
          !/new tab|split|open in|share|install|^save$/i.test(item.label),
      ),
    );
  }
  for (const action of wide.filter(
    (a) => (a.menu && a.menu !== "Mode") || a.id === "text",
  ))
    await action.run();
  assert.deepEqual(
    calls.map(([id]) => id),
    [
      "move",
      "hand",
      "scale",
      "frame",
      "section",
      "slice",
      "rectangle",
      "line",
      "arrow",
      "ellipse",
      "polygon",
      "star",
      "pen",
      "pencil",
      "shapeBuilder",
      "text",
      "textOnPath",
      "document",
      "comment",
      "annotation",
    ],
  );
  assert.ok(calls.every(([, needsEdit]) => needsEdit));
  calls.length = 0;
  for (const action of readOnly) await action.run();
  assert.ok(calls.every(([, needsEdit]) => !needsEdit));
});

test("the shape menu uses the real six tools, registered glyphs and only current shortcut hints", async () => {
  const { editorActions } = await import("./actions.ts");
  const { describeFileAction } = await import("../craft-kit/menu.ts");
  const invoked = [];
  const commands = editorActions(
    false,
    true,
    false,
    async (id) => invoked.push(id),
    "arrow",
    {
      rectangle: "R",
      line: "L",
      arrow: "⇧L",
      ellipse: "O",
      polygon: "invalid",
    },
  );
  const shape = commands.filter((row) => row.menu === "Rectangle");
  assert.deepEqual(
    shape.map((row) => row.id),
    ["rectangle", "line", "arrow", "ellipse", "polygon", "star"],
  );
  const items = shape.map((row) => describeFileAction(row));
  assert.deepEqual(
    items.map((row) => row.icon),
    [
      "rectangleHorizontal",
      "slash",
      "moveUpRight",
      "circle",
      "triangle",
      "star",
    ],
  );
  assert.equal(items[0].menuIcon, "rectangleHorizontal");
  assert.deepEqual(
    items.filter((row) => row.checked).map((row) => row.id),
    ["arrow"],
  );
  assert.deepEqual(
    items.map((row) => row.shortcut),
    ["R", "L", "⇧L", "O", undefined, undefined],
  );
  assert.equal(items[4].shortcut, undefined);
  assert.equal(items[5].shortcut, undefined);
  for (const row of shape) await row.run();
  assert.deepEqual(
    invoked,
    shape.map((row) => row.id),
  );
  for (const row of shape) {
    const legacy = describeFileAction(row, true);
    assert.ok(["pen", "rectangle"].includes(legacy.icon));
    assert.equal(legacy.placement, "toolbar");
    for (const key of ["shortcut", "menuIcon", "checked", "run"])
      assert.equal(key in legacy, false);
  }
});

test("stale, revoked and disposed header commands cannot dispatch to a new document", async (t) => {
  const { attachTools } = await import("./controls.ts");
  const { fileActions } = await import("../craft-kit/menu.ts");
  const win = globalThis.window;
  const doc = globalThis.document;
  globalThis.window = Object.assign(new EventTarget(), { innerWidth: 1118 });
  globalThis.document = Object.assign(new EventTarget(), {
    getElementById: () => null,
  });
  t.after(() => {
    if (win) globalThis.window = win;
    else delete globalThis.window;
    if (doc) globalThis.document = doc;
    else delete globalThis.document;
  });
  let live = true;
  const requests = [];
  const page = {
    docInspect: async () => ({ id: source.id, kind: "design", selection: [] }),
    request: async (method, payload) => requests.push([method, payload]),
  };
  const tools = attachTools(
    page,
    {},
    {},
    { id: source.id, name },
    { setWritable() {} },
    () => live,
  );
  t.after(() => tools.dispose());
  tools.protect(false);
  const actions = fileActions();
  assert.equal(actions.find((a) => a.id === "add-asset").placement, "toolbar");
  assert.equal(actions.find((a) => a.id === "add-asset").icon, "imagePlus");
  const checked = () =>
    fileActions()
      .filter((a) => a.checked)
      .map((a) => a.id);
  tools.updateTool("move");
  assert.deepEqual(checked(), ["move"]);
  tools.updateTool("star");
  assert.deepEqual(checked(), ["star"]);
  window.innerWidth = 721;
  window.dispatchEvent(new Event("resize"));
  assert.deepEqual(checked(), ["star"]);
  window.innerWidth = 720;
  window.dispatchEvent(new Event("resize"));
  assert.deepEqual(checked(), []);
  window.innerWidth = 1118;
  window.dispatchEvent(new Event("resize"));
  const pen = actions.find((a) => a.id === "pen");
  const history = actions.find((a) => a.id === "history");
  await pen.run();
  assert.deepEqual(requests.at(-1), [
    "ui.set",
    { workSystem: { source: source.id, action: "pen" } },
  ]);
  window.innerWidth = 480;
  window.dispatchEvent(new Event("resize"));
  assert.equal(
    fileActions().some((a) => a.id === "pen"),
    false,
  );
  tools.protect(true);
  const after = requests.length;
  await pen.run();
  live = false;
  await history.run();
  tools.dispose();
  live = true;
  await history.run();
  assert.equal(requests.length, after);
  assert.equal(fileActions().length, 0);
});

test("frame previews use real portrait and landscape roots without losing other content", async () => {
  const { detailFrame, frameOverview } = await import("./preview.ts");
  const frame = (id, width, height) => ({
    id,
    type: "FRAME",
    name: "Repeated",
    width,
    height,
  });
  const wide = frame(1, 1280, 720);
  const small = frame(2, 320, 480);
  const tall = frame(3, 420, 880);
  const roots = [small, wide, tall];
  const detail = detailFrame(roots);
  assert.equal(detail, wide);
  assert.deepEqual(frameOverview(roots, detail), {
    frames: [wide, small, tall],
    mobile: tall,
  });
  assert.equal(
    frameOverview([...roots, frame(4, 300, 300)], detail),
    undefined,
  );
  assert.equal(frameOverview([wide, small, layer], wide), undefined);
  assert.equal(frameOverview([tall, small], tall).mobile, undefined);
});

test("a board preview renders all visible content without any editing action or file write", async () => {
  const { detailFrame, previewDesign } = await import("./preview.ts");
  const rows = [
    { id: 1, type: "FRAME", name: "Mobile", width: 320, height: 680 },
    { id: 2, type: "FRAME", name: "Desktop", width: 1600, height: 900 },
    {
      id: 3,
      type: "FRAME",
      visible: false,
      name: "Secret",
      width: 6000,
      height: 6000,
    },
    { id: 4, type: "TEXT", name: "Caption" },
  ];
  assert.equal(detailFrame(rows), rows[1]);
  assert.equal(detailFrame(rows.slice(1)), undefined);
  const calls = [];
  const page = {
    request: async (...args) => {
      calls.push(args);
      return { format: "png", data: "iVBORw0KGgo=" };
    },
  };
  const signal = new AbortController();
  const render = () =>
    previewDesign(page, 8, "Board", rows, true, signal.signal);
  assert.equal((await render()).length, 8);
  assert.deepEqual(calls, [
    ["ui.render", { document: 8, ids: [1, 2, 4], scale: 1 }],
  ]);
  signal.abort();
  await assert.rejects(render(), { name: "AbortError" });
  assert.equal(calls.length, 1);
});

const root = "ws-file://club/Designs/Current%20version.figcraft";
const member = formats.figcraft.folderMember;
const child = `${root}/${member}`;
const entry = { path: member, uri: child, etag: "listing-stamp" };
const data = archive.toString("base64");
function listing(rows = [entry], uri = root) {
  return {
    contents: [
      { uri, mimeType: "application/json", text: JSON.stringify(rows) },
    ],
  };
}

test("a folder binds one member for recovery, conditional writes, updates and copies", async () => {
  const calls = [];
  const host = {
    async request(method, params) {
      calls.push([method, params]);
      if (params.uri === root)
        return listing([
          entry,
          { path: "assets/a.png", uri: `${root}/assets/a.png` },
        ]);
      assert.equal(params.uri, child);
      switch (method) {
        case "resources/read":
          return {
            contents: [
              {
                uri: child,
                blob: data,
                _meta: { etag: "member-stamp", editVersion: 5 },
              },
            ],
          };
        case "work-system/resources/readDraft":
          return {
            draft: { ifMatch: "member-stamp", revision: 6, text: data },
          };
        case "work-system/resources/keepDraft":
          return { kept: true, revision: params.revision };
        case "work-system/resources/discardDraft":
          return { discarded: true };
        case "openai/resources/write":
          return { etag: "next-stamp", revision: params.revision };
        default:
          assert.fail(method);
      }
    },
  };
  const resource = documentResource(host, root, member);
  const draft = await resource.readDraft();
  const original = await resource.read();
  assert.deepEqual(original, { blob: data, etag: "member-stamp", revision: 5 });
  assert.deepEqual(draft, { blob: data, ifMatch: original.etag, revision: 6 });
  assert.ok(resource.matches(root) && resource.matches(child));
  assert.equal(resource.matches(`${root}/assets/a.png`), false);
  await resource.keepDraft(draft);
  const result = await resource.write(draft);
  assert.deepEqual(result, { etag: "next-stamp", revision: 6 });
  await resource.discardDraft(draft);
  await resource.read();
  assert.deepEqual(calls, [
    ["resources/read", { uri: root }],
    ["work-system/resources/readDraft", { uri: child }],
    ["resources/read", { uri: child }],
    [
      "work-system/resources/keepDraft",
      { uri: child, text: data, ifMatch: original.etag, revision: 6 },
    ],
    ["openai/resources/write", { uri: child, ...draft }],
    [
      "work-system/resources/discardDraft",
      { uri: child, ifMatch: original.etag, revision: 6 },
    ],
    ["resources/read", { uri: child }],
  ]);
});

test("a legacy native document reads once and stays on the same URI", async () => {
  const calls = [];
  const resource = documentResource(
    {
      async request(method, params) {
        assert.equal(params.uri, root);
        calls.push(method);
        if (method === "work-system/resources/readDraft")
          return { draft: null };
        if (method === "openai/resources/write")
          return { etag: "new", revision: 1 };
        return {
          contents: [
            { uri: root, blob: data, _meta: { etag: "old", revision: 0 } },
          ],
        };
      },
    },
    root,
    member,
  );
  assert.equal(await resource.readDraft(), null);
  const original = await resource.read();
  assert.equal(original.blob, data);
  assert.equal(resource.matches(child), false);
  await resource.write({ blob: data, ifMatch: original.etag, revision: 1 });
  assert.deepEqual(calls, [
    "resources/read",
    "work-system/resources/readDraft",
    "openai/resources/write",
  ]);
});

test("folder previews pin the child to the same ref and never request drafts", async () => {
  const query = `?ref=${"b".repeat(40)}`;
  const seen = [];
  const resource = documentResource(
    {
      async request(method, { uri }) {
        assert.equal(method, "resources/read");
        seen.push(uri);
        if (uri === root + query)
          return listing([{ ...entry, uri: child + query }], uri);
        return { contents: [{ uri, blob: data }] };
      },
    },
    root + query,
    member,
  );
  assert.equal((await resource.read()).blob, data);
  assert.deepEqual(seen, [root + query, child + query]);
});

test("a missing, duplicate or redirected member never falls back to a blank design", async () => {
  for (const rows of [
    [],
    [entry, entry],
    [{ ...entry, path: `assets/${member}` }],
    [{ ...entry, uri: `ws-file://elsewhere/${member}` }],
    [{ ...entry, uri: `${child}?ref=${"a".repeat(40)}` }],
  ]) {
    const calls = [];
    const resource = documentResource(
      {
        async request(method, { uri }) {
          calls.push([method, uri]);
          return listing(rows);
        },
      },
      root,
      member,
    );
    await assert.rejects(resource.readDraft(), /expected document/);
    assert.throws(
      () => resource.write({ blob: data, ifMatch: "old", revision: 1 }),
      /No document/,
    );
    assert.deepEqual(calls, [["resources/read", root]]);
  }
});

test("Global shows a folder once, preserves its root location and keeps standalone files", async () => {
  function row(kind, path) {
    const location = { type: "file", projectId: "club", source: "local", path };
    return {
      ...location,
      location,
      projectName: "Club",
      projectIdentifier: "club",
      name: path.split("/").at(-1),
      kind,
      resourceUri: `ws-file://club/${path}`,
      modifiedAt: "2026-12-27T00:00:00Z",
    };
  }
  const folder = row("folder", "Draft.figcraft");
  const legacy = row("file", "Archive.FIGCRAFT");
  const payload = row("file", `${folder.path}/${member}`);
  const host = {
    async request(method, { name, input }) {
      assert.equal(method, "work-system/command");
      assert.equal(name, "customFile.list");
      return { items: input.kind === "folder" ? [folder] : [legacy, payload] };
    },
  };
  const visible = await loadFiles(
    host,
    "figcraft",
    new AbortController().signal,
    true,
  );
  assert.deepEqual(
    visible.map((row) => row.location),
    [folder.location, legacy.location],
  );
  assert.ok(visible.every((row) => row.kind === "file"));
});

test("versioned JSON inside a mislabeled single file is never a directory grant", async () => {
  const resource = documentResource(
    {
      async request(method, { uri }) {
        assert.equal(method, "resources/read");
        assert.equal(uri, root);
        const result = listing();
        result.contents[0]._meta = { etag: "single", revision: 0 };
        return result;
      },
    },
    root,
    member,
  );
  assert.equal((await resource.read()).etag, "single");
  assert.equal(resource.matches(child), false);
});

test("an existing draft for a deleted legacy file remains recoverable at the root", async () => {
  const resource = documentResource(
    {
      async request(method, { uri }) {
        assert.equal(uri, root);
        if (method === "resources/read")
          throw new HostError({
            code: 404,
            data: { code: "not_found" },
            message: "Deleted",
          });
        if (method === "work-system/resources/readDraft")
          return { draft: { text: data, ifMatch: "previous", revision: 6 } };
        assert.equal(method, "openai/resources/write");
        return { etag: "recreated", revision: 7 };
      },
    },
    root,
    member,
  );
  assert.equal((await resource.readDraft()).blob, data);
  await assert.rejects(resource.read(), /Deleted/);
  assert.equal(
    (await resource.write({ blob: data, ifMatch: null, revision: 7 })).etag,
    "recreated",
  );
});

test("Add asset marks the source files and refreshes their exact URIs on format changes", async (t) => {
  const { attachTools } = await import("./controls.ts");
  const { host, open } = pickerFixture(t);
  const tools = attachTools(
    {
      docInspect: async () => ({
        id: source.id,
        kind: "design",
        selection: [],
      }),
      request: async () => {},
    },
    { resourceUri: "ws-file://demo/Art.figcraft", notice: assert.fail },
    host,
    { id: source.id, name },
    { setWritable() {}, target: async () => undefined },
    () => true,
  );
  t.after(() => tools.dispose());
  tools.protect(false);
  const { type, file } = await open("add-asset", "Add asset");
  type.value = "ttf";
  await type.onchange();
  assert.equal(file.options[1].text, "2/A B.ttf · local");
  assert.equal(
    file.options[1].dataset.workSystemUri,
    "ws-file://demo/2/A%20B.ttf",
  );
});
