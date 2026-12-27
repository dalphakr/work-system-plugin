import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { describeFileAction, fileActions } from "../craft-kit/menu.ts";
import { artboardLayout } from "./artboard-preview.ts";
import { harmless } from "./artwork.ts";
import { displayDiagnostic } from "./artwork-container.ts";
import {
  boardActions,
  editorMenu,
  matchesMenu,
  sections,
} from "./editor-menu.ts";
import { captureSettings, restoreSettings } from "./editor-settings.ts";
import { outputName, outputQueue } from "./outputs.ts";
import manifest from "./plugin.json" with { type: "json" };
import { listImages, ProjectImages } from "./project-images.ts";
import { vectorcraft as app, formats, vectorPreview } from "./vectorcraft.ts";

// The shape of command replies was checked in vectorcraft-web 0.26.0.
function fixture() {
  const docs = [];
  const commands = [];
  let serial = 0;
  const page = {
    async docInspect({ ids } = {}) {
      const doc = docs.at(-1);
      if (ids?.some((i) => i !== 2 && i !== 3))
        throw Error("no such object id");
      return {
        ...doc,
        nodes: ids?.map((id) => ({
          id,
          kind: "Rectangle",
          name: "A",
          fill: "#ff0000",
        })),
      };
    },
    async uiInspect() {
      return {
        activeDocument: docs.length ? docs.length - 1 : null,
        documents: docs,
        dialogs: [],
        fileDialog: null,
        opening: [],
        placing: [],
        view: { artboard: 0, zoom: 1 },
      };
    },
    async execute(command, params) {
      commands.push({ command, params });
      switch (command) {
        case "document.open": {
          if (params.dataBase64 === "bad") throw Error("unreadable");
          const index = docs.length;
          docs.push({
            uid: ++serial,
            editToken: `${serial}:0:0:0:0:0`,
            revision: 1,
            dirty: false,
            history: [],
            redo: [],
            selection: [2],
            selectionBounds: { x: 1, y: 2, width: 20, height: 10 },
            objects: 3,
            artboards: [{ x: 0, y: 0, name: "A", width: 20, height: 40 }],
            currentLayer: 1,
            tool: "selection",
            colorMode: "Rgb",
            units: "Pixels",
          });
          return {
            index,
            format: "vectorcraft",
            ...page.opened,
            warnings: page.opened?.warnings ?? [],
            missingLinks: page.opened?.missingLinks ?? [],
            modifiedLinks: [],
          };
        }
        case "document.setSaved":
          docs[params.index ?? docs.length - 1].dirty = false;
          break;
        case "file.close":
          docs.splice(params.index, 1);
          break;
        case "document.export":
        case "document.save":
          return page.output;
        case "select.set":
          docs.at(-1).selection = params.ids;
          break;
      }
    },
    output: {
      format: "vectorcraft",
      bytes: 3,
      dataBase64: "YWJj",
      warnings: [],
    },
    async request() {},
    async commands() {
      return [
        { id: "file.newDialog", shortcut: "Cmd+N" },
        { id: "file.save", shortcut: "Cmd+S" },
        { id: "file.saveAs", shortcut: "Cmd+Shift+S" },
        { id: "file.exportAs", shortcut: "Cmd+Shift+E" },
        { id: "file.place", shortcut: "Cmd+Shift+P" },
        { id: "edit.undo", shortcut: "Cmd+Z" },
      ];
    },
  };
  return { page, docs, commands };
}
test("File and Preview match the registered formats and icons", async () => {
  const ext = manifest.extensions["work-system"];
  assert.equal(manifest.name, app.id);
  assert.equal(manifest.version, "0.5.0");
  for (const entry of ext.screens.filter((e) => e.type !== "global"))
    assert.deepEqual(entry.extensions, Object.keys(formats));
  assert.equal(
    ext.screens.find((e) => e.type === "global").resource,
    "global.html",
  );
  for (const file of new Set([
    manifest.interface.composerIcon,
    ...ext.fileTypes.map((f) => f.icon),
  ]))
    assert.ok((await readFile(file)).length);
  for (const name of [
    "svg",
    "svgz",
    "pdf",
    "png",
    "psd",
    "vctemplate",
    "afdesign",
    "ait",
    "dxf",
  ])
    assert.equal(formats[name].save, undefined);
});
test("refused save undo follows the exact edit, even after branching at the same Move label", async () => {
  const { page, docs, commands } = fixture();
  await app.open(page, "A.vectorcraft", "YQ==");
  const doc = docs[0];
  // Captured with object.move, edit.undo, object.move and select.none.
  Object.assign(doc, {
    revision: 4,
    history: ["Move"],
    editToken: "1:0:0:0:14:0",
  });
  const a = await app.inspect(page);
  Object.assign(doc, { revision: 7, editToken: "1:0:0:0:15:0" });
  const b = await app.inspect(page);
  assert.notEqual(a.token, b.token);
  Object.assign(doc, { revision: 8, selection: [], selectionBounds: null });
  assert.equal((await app.inspect(page)).token, b.token);
  let requests = 0;
  page.request = async (method, params) => {
    assert.equal(method, "ui.workSystem.undo");
    assert.deepEqual(params, { token: b.token });
    requests++;
    if (requests === 1) throw Error("Drawing changed during dispatch.");
  };
  await assert.rejects(app.undo(page, a.token), /changed/);
  assert.equal(requests, 0);
  await assert.rejects(app.undo(page, b.token), /during dispatch/);
  assert.equal(commands.filter((c) => c.command === "edit.undo").length, 0);
  await app.undo(page, b.token);
  assert.equal(requests, 2);
  await app.undo(page);
  assert.equal(commands.at(-1).command, "edit.undo");
});

test("a failed open preserves the live document, a successful reload replaces it", async () => {
  const { page, docs, commands } = fixture();
  await app.open(page, "A.vectorcraft", "YQ==");
  assert.equal((await app.inspect(page)).busy, false);
  await assert.rejects(app.open(page, "A.vectorcraft", "bad"), /unreadable/);
  assert.equal(docs[0].uid, 1);
  await app.open(page, "A.vectorcraft", "H4sI");
  assert.deepEqual(
    docs.map((d) => d.uid),
    [2],
  );
  assert.equal(await app.encode(page, "vectorcraft"), "YWJj");
  assert.equal(commands.at(-1).params.options.compress, true);
});
test("wrong tab, export, extra files, truncated responses and lossy saves never reach the host", async () => {
  const { page, docs } = fixture();
  await app.open(page, "A.drawcraft", "YQ==");
  const valid = page.output;
  for (const change of [
    { format: "svg" },
    { files: [{}] },
    { linked: [{}] },
    { bytes: 4 },
    { warnings: ["lost data"] },
  ]) {
    page.output = { ...valid, ...change };
    await assert.rejects(
      app.save(page),
      /different format|Incomplete|lost data/,
    );
  }
  docs[0].uid++;
  await assert.rejects(app.save(page), /Return to/);
});
test("select and center an anchor, flag deleted ids, bound the model context", async () => {
  const { page, docs, commands } = fixture();
  await app.open(page, "A.vectorcraft", "YQ==");
  const target = await app.selection(page);
  assert.deepEqual(target.data, { ids: [2] });
  assert.deepEqual(
    await app.missing(page, [target.data, { ids: [17] }, null]),
    [false, true, true],
  );
  await app.reveal(page, target.data);
  assert.deepEqual(commands.at(-1), {
    command: "view.setZoom",
    params: { zoom: 100, center: [11, 7] },
  });
  docs[0].selection = Array(300).fill(3);
  const context = await app.context(page, "A.vectorcraft");
  assert.equal(context.structured.selected.length, 12);
  assert.equal(context.structured.selectionCount, 300);
  assert.ok(JSON.stringify((await app.selection(page)).data).length < 4096);
  assert.deepEqual(await app.fileShortcuts(page), ["Cmd+N", "Cmd+S"]);
});

test("the brush warning uses Vector in the UI but the import guard requires the original diagnostic", async () => {
  const raw =
    "brushes VectorCraft can't read yet were left out of the Brushes panel (3)";
  const shown =
    "brushes Vector can't read yet were left out of the Brushes panel (3)";
  const warnings = Object.freeze([raw]);
  assert.equal(harmless(warnings), true);
  assert.equal(harmless([shown]), false);
  assert.equal(
    harmless([
      raw,
      "a blend VectorCraft couldn't read as a live blend comes in as its drawn steps",
    ]),
    false,
  );
  const { page } = fixture();
  page.opened = { format: "eps", warnings };
  const notices = [];
  page.request = async (method, params) => notices.push([method, params]);
  await app.open(page, "Drawing.eps", "JSFQ");
  assert.deepEqual(notices, [["ui.set", { status: shown }]]);
  assert.equal(warnings[0], raw);
  assert.equal(app.canSaveOpened("Drawing.eps"), false);
});

test("status text distinguishes application diagnostics from names and file formats", () => {
  assert.equal(
    displayDiagnostic(
      "a blend VectorCraft couldn't read as a live blend comes in as its drawn steps",
    ),
    "a blend Vector couldn't read as a live blend comes in as its drawn steps",
  );
  assert.equal(
    displayDiagnostic(
      "it uses `VectorCraft`, which VectorCraft's PostScript reader doesn't know",
    ),
    "it uses `VectorCraft`, which Vector's PostScript reader doesn't know",
  );
  for (const raw of [
    "VectorCraft (.vectorcraft)",
    "VectorCraft Template",
    "VectorCraft Defaults",
    "VectorCraft, editing data for Illustrator",
    "“VectorCraft reads.ai”",
    "Copyright VectorCraft",
    "VectorCraft files and templates",
  ]) {
    assert.equal(displayDiagnostic(raw), raw);
  }
});

test("older embedded AI and EPS require clean input and a single safe output", async () => {
  for (const [extension, format, header] of [
    ["ai", "ai", "JVBERi0="],
    ["eps", "eps", "JSFQ"],
    ["epsf", "eps", "JSFQ"],
  ]) {
    const name = `Artwork.${extension}`;
    for (const [restored, warnings, expected] of [
      [true, [], true],
      [false, [], false],
      [true, ["flattened"], false],
    ]) {
      const { page, commands } = fixture();
      page.opened = { format, restored };
      page.output = { ...page.output, format, warnings };
      await app.open(page, name, header);
      assert.equal(app.canSaveOpened(name), expected);
      assert.equal(app.canSaveOpened("other.ai"), false);
      if (expected) {
        assert.equal(await app.encode(page, format), page.output.dataBase64);
        assert.equal(commands.at(-1).params.format, format);
        page.output.warnings = ["unsupported transparency"];
        await assert.rejects(app.save(page), /unsupported transparency/);
      } else await assert.rejects(app.save(page), /read-only/);
    }
  }
});

test("losses, missing links, disguised files and PostScript AI are read-only", async () => {
  for (const [ext, reply] of [
    ["vectorcraft", { warnings: ["partial import"] }],
    ["drawcraft", { missingLinks: [1] }],
    ["vectorcraft", { format: "svg" }],
    ["ai", { format: "ai", restored: true }],
  ]) {
    const { page } = fixture();
    page.opened = reply;
    const name = `Art.${ext}`;
    await app.open(page, name, "JSFQ");
    assert.equal(app.canSaveOpened(name), false);
    await assert.rejects(app.save(page), /read-only/);
  }
});

test("a concurrent edit or another open tab cannot be acknowledged as this save", async () => {
  const { page, docs, commands } = fixture();
  await app.open(page, "Plan.vectorcraft", "WA==");
  const original = page.execute.bind(page);
  page.execute = async (command, params) => {
    const reply = await original(command, params);
    if (command === "document.save") docs[0].revision += 1;
    return reply;
  };
  await assert.rejects(app.save(page), /changed while saving/);
  assert.equal(
    commands.some((c) => c.command === "document.setSaved"),
    false,
  );
  docs.push({ ...docs[0], uid: 2 });
  await assert.rejects(
    app.open(page, "Another.vectorcraft", "WA=="),
    /additional drawings/,
  );
  assert.equal(docs.length, 2);
});

test("in-flight input and dialogs defer autosave, read-only keys keep navigation available", async () => {
  const { page } = fixture();
  await app.open(page, "Art.vectorcraft", "QQ==");
  const inspect = page.uiInspect.bind(page);
  for (const key of ["placing", "opening", "dialogs"]) {
    page.uiInspect = async () => ({ ...(await inspect()), [key]: [{}] });
    assert.equal((await app.inspect(page)).busy, true);
    await assert.rejects(app.save(page), /Finish the active/);
  }
  for (const key of ["h", "v", "z", " "])
    assert.equal(app.editsOnKey({ key }), false);
  for (const key of ["ArrowDown", "Delete", "m", "Backspace"])
    assert.equal(app.editsOnKey({ key }), true);
  assert.equal(app.editsOnKey({ key: "z", metaKey: true }), true);
  assert.equal(app.editsOnKey({ key: "c", ctrlKey: true }), false);
});

test("only a guarded capture can settle a pending draft, even after a same-name export", async (t) => {
  const outputs = [];
  const browser = new EventTarget();
  const canvas = new EventTarget();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  globalThis.document = Object.assign(canvas, { getElementById: () => canvas });
  globalThis.window = Object.assign(browser, {
    workSystemCraft: {
      exportFile: async (name, data) => {
        outputs.push([name, data.byteLength]);
        return false;
      },
    },
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  });
  const { page, docs } = fixture();
  await app.ready(page, { preview: false });
  await app.open(page, "Logo.vectorcraft", "YWJj");
  const writes = [],
    flags = [];
  canvas.addEventListener("vectorcraft:save", (event) =>
    writes.push(event.detail),
  );
  canvas.addEventListener("vectorcraft:dirty", (event) =>
    flags.push(event.detail.dirty),
  );
  const emit = (type, detail) =>
    canvas.dispatchEvent(new CustomEvent(`vectorcraft:${type}`, { detail }));
  docs[0].dirty = true;
  emit("dirty", { dirty: true });
  emit("save", {
    name: "Logo.vectorcraft",
    saveAs: false,
    bytes: new ArrayBuffer(1),
  });
  emit("dirty", { dirty: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(outputs, [["Logo copy.vectorcraft", 1]]);
  assert.deepEqual(writes, []);
  assert.deepEqual(flags, [true]);
  await app.save(page);
  assert.deepEqual(flags, [true, false]);
  assert.equal(writes.length, 1);
  assert.equal(outputs.length, 1);
  assert.equal(writes[0].name, "Logo.vectorcraft");
  assert.equal(Buffer.from(writes[0].bytes).toString(), "abc");
  assert.equal(docs[0].dirty, false);
  emit("dirty", { dirty: true });
  emit("dirty", { dirty: false });
  assert.deepEqual(flags, [true, false, true, false]);
});

test("an outdated anchor clears only its own engine diagnostic", async () => {
  const { page } = fixture();
  let status = "Existing drawing notice";
  const inspect = page.uiInspect.bind(page);
  const read = page.docInspect.bind(page);
  page.uiInspect = async () => ({ ...(await inspect()), ui: { status } });
  page.request = async (_, params) => {
    status = params.status;
  };
  page.docInspect = async (params) => {
    try {
      return await read(params);
    } catch (error) {
      status = error.message;
      throw error;
    }
  };
  await app.open(page, "Source.vectorcraft", "YWJj");
  assert.deepEqual(await app.missing(page, [{ ids: [7] }]), [true]);
  assert.equal(status, "Existing drawing notice");
});

test("Save As cannot retarget subsequent drawing captures or override the loss guard", async () => {
  const { page, docs, commands } = fixture();
  await app.open(page, "House.drawcraft", "H4sI");
  docs[0].path = "Outline.eps";
  await app.encode(page, "vectorcraft");
  assert.deepEqual(commands.at(-1), {
    command: "document.export",
    params: { format: "vectorcraft", compress: true },
  });
  page.output.warnings = ["Unsupported operation"];
  await assert.rejects(app.save(page), /Unsupported/);
});

test("a separate output uses a leaf name, survives cancellation and drops stale work", async () => {
  assert.equal(outputName("logo.AI", "Logo.ai"), "logo copy.AI");
  assert.throws(() => outputName("../logo.ai", "Logo.ai"));
  const calls = [];
  const workspace = {
    async exportFile(name) {
      calls.push(name);
      if (name === "A.pdf") throw Error("unavailable");
      return false;
    },
    notice: () => calls.push("notice"),
  };
  const queue = outputQueue(
    { request: async (_, params) => calls.push(params.status) },
    workspace,
  );
  const data = { name: "A.pdf", bytes: new Uint8Array([10]) };
  await Promise.all([
    queue("A.ai", data, () => true),
    queue("A.ai", { ...data, name: "B.svg" }, () => true),
    queue("A.ai", data, () => false),
  ]);
  assert.deepEqual(calls, ["A.pdf", "notice", "B.svg", "Export canceled."]);
});

test("editor preferences are allowlisted in both directions", async () => {
  const calls = [];
  const prefs = {
    animatedZoom: false,
    anchorSize: 5,
    secret: "x",
    recoveryPath: "/example",
    autoSave: true,
  };
  const page = {
    uiInspect: async () => ({
      ui: {
        control_bar: false,
        view: {
          smart_guides: true,
          grid: false,
          rulers: true,
          bounding_box: false,
        },
      },
    }),
    execute: async (cmd, params) =>
      cmd === "prefs.get" ? { prefs } : calls.push([cmd, params]),
    request: async (cmd, params) => calls.push([cmd, params]),
  };
  const settings = await captureSettings(page);
  assert.deepEqual(settings.values, { animatedZoom: false, anchorSize: 5 });
  await restoreSettings(page, {
    preferences: {
      getItem: () => JSON.stringify({ ...settings, values: prefs }),
    },
  });
  assert.deepEqual(calls, [
    ["prefs.set", { values: settings.values, documentUnits: false }],
    ["ui.set", settings.view],
  ]);
});

function linkFixture() {
  const root = "ws-file://TEST/Plan.vectorcraft";
  const item = {
    resourceUri: "ws-file://TEST/media/logo.png",
    kind: "file",
    projectName: "Project",
    source: "local",
    path: "media/logo.png",
    name: "logo.png",
  };
  const state = {
    permitted: true,
    writable: true,
    dirty: false,
    reads: 0,
    revision: 1,
    edits: 0,
    key: "first",
    bytes: 1,
  };
  const host = {
    request: async () => ({
      items: state.permitted
        ? [item, { ...item, resourceUri: "ws-file://OTHER/a.png" }]
        : [],
    }),
  };
  const workspace = {
    resourceUri: root,
    recall: async () => state.stored,
    remember: async (_, data) => {
      state.stored = structuredClone(data);
    },
    projectFile: async (uri) => {
      assert.equal(uri, item.resourceUri);
      state.reads++;
      state.onRead?.();
      return new File([Uint8Array.of(state.bytes)], "logo.png");
    },
  };
  const page = {
    docInspect: async () => ({
      uid: 1,
      revision: state.revision,
      dirty: state.dirty,
      selection: [9],
    }),
    uiInspect: async () => ({
      documents: [{}],
      fileDialog: null,
      placing: [],
      opening: [],
      dialogs: [],
    }),
    execute: async (cmd, params) => {
      if (cmd === "links.list")
        return { links: [{ id: 9, linked: false, status: "embedded" }] };
      if (cmd === "document.node")
        return { id: 9, kind: { type: "image", key: state.key } };
      if (cmd === "file.place.info")
        return { format: "png", pixelWidth: 12, pixelHeight: 6, warnings: [] };
      if (cmd === "file.place") {
        assert.equal(params.link, false);
        state.revision++;
        return { ids: [9], linked: false };
      }
      assert.equal(cmd, "links.replaceEmbedded");
      assert.deepEqual(params.ids, [9]);
      state.edits++;
      state.revision++;
      state.key = "changed";
      return { replaced: [9] };
    },
  };
  const reopen = () =>
    new ProjectImages(page, host, workspace, 1, () => state.writable);
  return { item, state, reopen, host, root };
}

test("reopen and update only the linked raster, with metadata scoped to its project", async () => {
  const { item, state, reopen, host, root } = linkFixture();
  assert.deepEqual(await listImages(host, "png", root), [item]);
  await reopen().link(item, false);
  assert.deepEqual(Object.keys(state.stored[0]).sort(), [
    "digest",
    "id",
    "key",
    "source",
    "type",
    "uri",
  ]);
  const images = reopen();
  assert.equal(await images.refresh(), 0);
  state.bytes = 2;
  assert.equal(await images.refresh(), 1);
  assert.equal(state.edits, 1);
  await images.unlink(9);
  state.bytes = 3;
  assert.equal(await reopen().refresh(), 0);
  assert.equal(state.edits, 1);
});

test("permission loss, manual replacement, dirty and concurrent changes cannot overwrite a project image", async () => {
  for (const reason of ["removed", "edited", "dirty", "revision", "revoked"]) {
    const { item, state, reopen } = linkFixture();
    await reopen().link(item, false);
    state.bytes = 2;
    if (reason === "removed") state.permitted = false;
    if (reason === "edited") state.key = "manual";
    if (reason === "dirty") state.dirty = true;
    if (reason === "revision") state.onRead = () => state.revision++;
    if (reason === "revoked")
      state.onRead = () => {
        state.writable = false;
      };
    await assert.rejects(reopen().refresh());
    if (["removed", "edited", "dirty"].includes(reason))
      assert.equal(state.reads, 1);
    assert.equal(state.edits, 0);
  }
});

test("all nine editor roots have a complete command list without host window commands", () => {
  const { page } = fixture();
  const menu = editorMenu(page, { notice: assert.fail }, 1, () => true);
  const ids = new Set(menu.commands.map((row) => row.id));
  assert.equal(ids.size, menu.commands.length);
  assert.deepEqual(sections.map((row) => row.root).sort(), [
    "Edit",
    "Effect",
    "File",
    "Help",
    "Object",
    "Select",
    "Type",
    "View",
    "Window",
  ]);
  for (const { root, menu: label } of sections) {
    assert.equal(
      menu.commands.find((row) => row.id === `vc-${root.toLowerCase()}-all`)
        .menu,
      label,
    );
    assert.equal(
      matchesMenu(
        { path: [root, "Nested", "Another level"], command: "dynamic" },
        root,
      ),
      true,
    );
  }
  for (const action of menu.commands) {
    assert.match(action.id, /^[a-zA-Z0-9][-a-zA-Z0-9_.:]{0,79}$/);
    assert.doesNotMatch(
      action.label,
      /^(Print|Open in|Save now|Save a copy|Open comments|New tab|Split view)(…)?$/i,
    );
  }
  const glyph = sections
    .find((g) => g.root === "Type")
    .items.find((t) => t.title === "Glyphs");
  assert.equal(
    matchesMenu(
      {
        path: ["Type"],
        command: "window.panel",
        params: { panel: "glyphs", toggle: true },
      },
      "Type",
      glyph,
    ),
    true,
  );
  assert.equal(
    matchesMenu(
      { path: ["Type"], command: "window.panel", params: { panel: "layers" } },
      "Type",
      glyph,
    ),
    false,
  );
  const blur = sections
    .find((g) => g.root === "Effect")
    .items.find((t) => t.title === "Blur");
  assert.equal(
    matchesMenu(
      { path: ["Effect", "Blur"], command: "effect.dialog" },
      "Effect",
      blur,
    ),
    true,
  );
});

test("menu choices recheck selection, access and source identity, then use the native command row", async (t) => {
  const { page, docs } = fixture();
  await app.open(page, "Badge.vectorcraft", "QQ==");
  const notices = [],
    calls = [];
  const row = {
    path: ["Effect", "Stylize"],
    command: "effect.dialog",
    params: { effect: "stylize.dropShadow" },
    label: "Drop Shadow…",
    enabled: true,
    shortcut: "",
  };
  let permitted = true;
  const menu = editorMenu(
    page,
    { notice: (m) => notices.push(m) },
    docs[0].uid,
    () => permitted,
  );
  const shadow = menu.commands.find((c) => c.label === "Drop shadow…");
  const saved = globalThis.document;
  t.after(() => {
    if (saved) globalThis.document = saved;
    else delete globalThis.document;
  });
  globalThis.document = { getElementById: () => null };
  page.request = async (method, input) => {
    if (method === "ui.menu.list") return [row];
    calls.push([method, input]);
  };
  await shadow.run();
  assert.deepEqual(calls, [
    ["ui.workSystem.choose", { ...row, uid: 1, revision: 1 }],
  ]);
  row.enabled = false;
  await shadow.run();
  assert.match(notices[0], /selection/);
  row.enabled = true;
  docs[0].uid++;
  await shadow.run();
  assert.match(notices[1], /linked drawing/);
  docs[0].uid--;
  permitted = false;
  await shadow.run();
  assert.equal(calls.length, 1);
  assert.equal(menu.busy(), false);
});

test("artboard navigation is bounded and strips control characters from host labels", async () => {
  const visited = [];
  const actions = boardActions(
    { names: [`A\n\u202e${"🌱".repeat(80)}`, "B", "B"], current: 0 },
    async (index) => visited.push(index),
    () => {},
  );
  assert.equal(actions.length, 5);
  assert.deepEqual(
    actions.slice(1, 4).map((a) => a.checked),
    [true, false, false],
  );
  assert.equal(actions[2].label, "2 B");
  assert.equal(actions[3].label, "3 B");
  const last = boardActions(
    { names: ["A", "B", "B"], current: 2 },
    async () => {},
    () => {},
  );
  assert.deepEqual(
    last.slice(1, 4).map((a) => a.checked),
    [false, false, true],
  );
  assert.equal(last[0].disabled, false);
  assert.equal(last.at(-1).disabled, true);
  const described = describeFileAction(last[3]);
  assert.equal(described.icon, undefined);
  assert.equal(described.checked, true);
  assert.equal(described.placement, "center");
  assert.deepEqual(described.counter, { current: 3, total: 3 });
  const legacy = describeFileAction(last[3], true);
  assert.equal(legacy.placement, "toolbar");
  assert.equal(legacy.checked, undefined);
  assert.equal(legacy.menu, "B 3/3");
  assert.equal(legacy.label, "3 B");
  assert.equal(actions[0].disabled, true);
  assert.equal(new Set(actions.map((c) => c.id)).size, 5);
  for (const a of actions) {
    assert.equal(a.placement, "toolbar");
    assert.ok(a.menu.length <= 32 && a.label.length <= 80);
    assert.doesNotMatch(a.menu + a.label, /[\p{Cc}\p{Cf}\p{Cs}]/u);
  }
  await actions[2].run();
  await actions.at(-1).run();
  assert.deepEqual(visited, [1, "next"]);
  const large = boardActions(
    { names: Array(400).fill("Main"), current: 399 },
    async () => {},
    () => {},
  );
  assert.equal(large.length, 3);
  assert.equal(large[2].disabled, true);
  assert.equal(large[1].label, "Choose artboard…");
});

test("Preview returns content only and print targets all artboards with no source write", async () => {
  const pdf = new TextEncoder().encode("%PDF-1.7\n%%EOF");
  const signal = new AbortController().signal;
  const source = await app.preview({
    name: "Proof.pdf",
    bytes: pdf,
    signal,
    engine: () => assert.fail("PDF preview should use original bytes"),
  });
  assert.deepEqual(source, pdf);
  const { page, commands } = fixture();
  await app.ready(page, { preview: true });
  await app.open(page, "Badge.vectorcraft", "QQ==");
  page.output = {
    ...page.output,
    dataBase64: Buffer.from(pdf).toString("base64"),
    bytes: pdf.length,
    format: "pdf",
  };
  assert.deepEqual(
    await app.preview({
      name: "Badge.vectorcraft",
      bytes: new Uint8Array([0]),
      signal,
      engine: async () => page,
    }),
    pdf,
  );
  assert.deepEqual(commands.at(-1), {
    command: "document.export",
    params: { format: "pdf", useArtboards: true, preserveEditing: false },
  });
  await assert.rejects(app.save(page), /read-only/);
  assert.deepEqual(await app.print(page, "Badge.vectorcraft"), pdf);
  assert.equal(
    commands.some(
      (c) => c.command === "document.save" || c.command === "document.setSaved",
    ),
    false,
  );
});

test("Attachment overview fits the translated artboard union and keeps page order", () => {
  const boards = [
    { x: -512, y: -64, width: 512, height: 512 },
    { x: 40, y: -64, width: 128, height: 128 },
    { x: 40, y: 120, width: 128, height: 128 },
  ];
  const layout = artboardLayout(boards);
  assert.equal(layout.aspect, 680 / 512);
  assert.deepEqual(
    layout.slots.map((s) => [s.top, s.height]),
    [
      ["0%", "100%"],
      ["0%", "25%"],
      ["35.9375%", "25%"],
    ],
  );
  assert.equal(Number.parseFloat(layout.slots[1].left), (552 / 680) * 100);
  assert.deepEqual(
    artboardLayout(
      boards.map(({ x, y, width, height }) => ({
        rect: { x0: x, y0: y, x1: x + width, y1: y + height },
      })),
    ),
    layout,
  );
  assert.equal(artboardLayout([boards[0]]), undefined);
  assert.equal(artboardLayout([boards[0], boards[0]]), undefined);
  assert.equal(artboardLayout([boards[0], {}]), undefined);
  assert.equal(
    artboardLayout([boards[0], { ...boards[1], width: 0 }]),
    undefined,
  );
  assert.equal(
    artboardLayout(
      Array.from({ length: 13 }, (_, i) => ({ ...boards[0], x: 512 * i })),
    ),
    undefined,
  );
});

test("Illustrator, EPS and legacy previews reuse the read-only renderer and preserve every page", async (t) => {
  const pdf = new TextEncoder().encode("%PDF-1.7\n%%EOF");
  const data = Buffer.from(pdf).toString("base64");
  const signal = new AbortController().signal;
  const boards = [0, 100].map((x) => ({
    name: "Board",
    x,
    y: 0,
    width: 80,
    height: 60,
  }));
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "div");
      return {
        querySelector(selector) {
          assert.equal(selector, ":scope > .craft-pages");
          return this.stack;
        },
      };
    },
  };
  let pageCount = 2;
  const renderer = async (root, blob, active) => {
    active.throwIfAborted();
    assert.equal(blob.type, "application/pdf");
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), pdf);
    root.stack = {
      children: Array.from({ length: pageCount }, (_, i) => ({
        dataset: { page: String(i + 1) },
        style: {},
      })),
      querySelectorAll(selector) {
        assert.equal(selector, ":scope > [data-page]");
        return this.children;
      },
      style: {
        setProperty(name, value) {
          this[name] = value;
        },
      },
      classList: new Set(),
    };
  };
  const preview = vectorPreview(renderer);
  for (const ext of ["ai", "eps", "epsf", "vectorcraft", "drawcraft"]) {
    const { page, docs, commands } = fixture();
    const name = `Drawing.${ext}`;
    page.opened = {
      format:
        ext === "ai" ? "ai" : ext.startsWith("eps") ? "eps" : "vectorcraft",
    };
    await app.ready(page, { preview: true });
    await app.open(page, name, "QQ==");
    page.output = {
      bytes: pdf.length,
      format: "pdf",
      dataBase64: data,
      warnings: [],
    };
    const request = {
      name,
      signal,
      bytes: new Uint8Array(),
      engine: async () => page,
    };
    assert.deepEqual(await preview(request), pdf);
    docs[0].artboards = boards;
    const root = await preview(request);
    assert.equal(root.className, "vc-artboards");
    assert.ok(root.stack.classList.has("vc-overview"));
    assert.equal(root.stack.style["--vc-aspect"], "3");
    assert.deepEqual(
      root.stack.children.map((c) => c.style),
      artboardLayout(boards).slots,
    );
    assert.deepEqual(await app.print(page, name), pdf);
    assert.ok(
      commands.every((c) =>
        ["document.open", "document.export"].includes(c.command),
      ),
    );
  }
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      format: "vectorcraft",
      version: 5,
      pdfCompatible: true,
      document: {
        artboards: boards.map(({ x, y, width, height }) => ({
          rect: { x0: x, y0: y, x1: x + width, y1: y + height },
        })),
      },
      pdf: { mime: "application/pdf", data },
    }),
  );
  const embedded = {
    name: "Drawing.vectorcraft",
    bytes,
    signal,
    engine: () => assert.fail("Embedded PDF should skip engine startup"),
  };
  assert.ok((await preview(embedded)).stack.classList.has("vc-overview"));
  pageCount = 3;
  const fallback = await preview(embedded);
  assert.equal(fallback.stack.children.length, 3);
  assert.equal(fallback.stack.classList.size, 0);
  const abort = new AbortController();
  const interrupted = vectorPreview(async (...args) => {
    await renderer(...args);
    abort.abort();
  });
  await assert.rejects(interrupted({ ...embedded, signal: abort.signal }), {
    name: "AbortError",
  });
});

test("the actual File registry separates encoding, image placement and host-only commands", async (t) => {
  class Control extends EventTarget {
    open = false;
    add() {}
    append() {}
    setAttribute() {}
    close() {
      this.open = false;
    }
    remove() {}
  }
  const outputs = [],
    notices = [];
  const workspace = {
    resourceUri: "ws-file://Q/Art.vectorcraft",
    notice: (message) => notices.push(message),
    exportFile: async (name, data) => {
      outputs.push([name, Buffer.from(data).toString()]);
      return true;
    },
  };
  const media = Object.assign(new EventTarget(), { matches: false });
  globalThis.document = Object.assign(new EventTarget(), {
    body: new Control(),
    createElement: () => new Control(),
    getElementById: () => null,
  });
  globalThis.window = Object.assign(new EventTarget(), {
    workSystemCraft: workspace,
    matchMedia: () => media,
  });
  globalThis.Option = Control;
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.Option;
  });
  app.bindHost({ request: async () => ({ items: [] }) });
  const { page, commands } = fixture();
  await app.open(page, "Art.vectorcraft", "QQ==");
  app.readOnly(false);
  const action = (id) => fileActions().find((x) => x.id === id);
  assert.equal(action("project-images").placement, "toolbar");
  assert.equal(action("vc-board-0").menu, "A 1/1");
  const byId = fileActions().map((a) => a.id);
  assert.equal(new Set(byId).size, byId.length);
  assert.ok(byId.length <= 256);
  assert.deepEqual(
    fileActions()
      .filter((a) => a.id.startsWith("export-") && a.id !== "export-options")
      .map((a) => a.id.slice(7)),
    [
      "vectorcraft",
      "drawcraft",
      "ai",
      "eps",
      "svg",
      "pdf",
      "png",
      "jpg",
      "webp",
    ],
  );
  for (const { label } of fileActions())
    assert.doesNotMatch(
      label,
      /^(?:open in|print|save now|save a copy|open comments|new tab|split right)(?:…)?$/i,
    );
  await action("export-drawcraft").run();
  assert.deepEqual(commands.at(-1), {
    command: "document.export",
    params: { format: "vectorcraft" },
  });
  assert.deepEqual(outputs, [["Art.drawcraft", "abc"]]);
  const prior = action("export-svg");
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  assert.equal(action("vc-board-0"), undefined);
  assert.ok(action("project-images"));
  app.readOnly(true);
  assert.equal(action("project-images"), undefined);
  assert.equal(action("vc-setup"), undefined);
  assert.ok(action("export-svg"));
  workspace.resourceUri = "ws-file://Q/Art.svg";
  page.opened = { format: "svg" };
  await app.open(page, "Art.svg", "PHN2Zy8+");
  await prior.run();
  assert.equal(outputs.length, 1);
  assert.equal(app.canSaveOpened("Art.svg"), false);
  await action("export-vectorcraft").run();
  assert.deepEqual(outputs.at(-1), ["Art.vectorcraft", "abc"]);
  assert.equal(outputs.length, 2);
  assert.equal(
    commands.some((c) => c.command === "document.save"),
    false,
  );
  assert.deepEqual(notices, []);
  const raw =
    "brushes VectorCraft can't read yet were left out of the Brushes panel (1)";
  workspace.resourceUri = "ws-file://Q/Drawing.eps";
  page.opened = { format: "eps", warnings: [raw] };
  await app.open(page, "Drawing.eps", "JSFQ");
  assert.deepEqual(notices, [
    "brushes Vector can't read yet were left out of the Brushes panel (1)",
  ]);
  assert.equal(page.opened.warnings[0], raw);
  workspace.resourceUri = "ws-file://Q/Art.svg";
  page.opened = { format: "svg" };
  await app.open(page, "Art.svg", "PHN2Zy8+");
  assert.equal(notices.at(-1), "");
  await assert.rejects(app.open(page, "Art.svg", "bad"));
  assert.equal(fileActions().length, 0);
});
