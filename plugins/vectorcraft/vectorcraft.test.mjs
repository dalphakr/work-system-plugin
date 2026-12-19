import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import manifest from "./plugin.json" with { type: "json" };
import { vectorcraft as app, formats } from "./vectorcraft.ts";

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
  assert.equal(manifest.version, "0.1.0");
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

test("AI and EPS require a restored payload, clean input and a single safe output", async () => {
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
  const browser = new EventTarget();
  const canvas = new EventTarget();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  globalThis.document = Object.assign(canvas, { getElementById: () => canvas });
  globalThis.window = Object.assign(browser, {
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
  assert.deepEqual(writes, []);
  assert.deepEqual(flags, [true]);
  await app.save(page);
  assert.deepEqual(flags, [true, false]);
  assert.equal(writes.length, 1);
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
