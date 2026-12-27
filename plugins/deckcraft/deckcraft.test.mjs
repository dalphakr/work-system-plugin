import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { describeFileAction, fileActions } from "../craft-kit/menu.ts";
import { deckcraft, formats } from "./deckcraft.ts";
import { withDocumentFonts } from "./document-font.ts";
import { fileTools, removeTools, updateTools } from "./file-tools.ts";
import { checkPackage } from "./package-format.ts";

// Saved by the 0.20.0 web engine from a blank slide and one synthetic rounded rectangle.
const native = readFileSync(
  new URL("./fixtures/Shape.deckcraft", import.meta.url),
);
const office = readFileSync(new URL("./fixtures/Shape.pptx", import.meta.url));

function engine() {
  const calls = [];
  const doc = {
    dirty: false,
    path: "Shape.deckcraft",
    undo: null,
    redo: null,
    theme: "DeckCraft",
    slideSize: [960, 540],
    selection: {
      target: { kind: "slides" },
      slide: 0,
      slides: [],
      shapes: [260],
      text: null,
    },
    slides: [
      {
        index: 0,
        id: 257,
        title: "Introduction",
        layout: "Title Slide",
        notes: "Take questions",
        hidden: false,
        animations: 0,
        shapes: 3,
      },
    ],
  };
  const screen = {
    documents: [{ path: doc.path }],
    backstage: null,
    dialog: null,
    showing: null,
  };
  const detail = {
    id: 257,
    comments: 0,
    shapes: [
      {
        id: 260,
        name: "Rounded Rectangle",
        kind: "shape",
        text: "Test Shape",
        box: [100, 100, 240, 120],
      },
    ],
  };
  const page = {
    docInspect: async () => doc,
    uiInspect: async () => screen,
    commands: async () => [
      { id: "file.save", shortcut: "Cmd+S" },
      { id: "file.saveAs", shortcut: "Cmd+Shift+S" },
      { id: "app.backstage", shortcut: "Alt+F" },
      { id: "file.close", shortcut: "Cmd+W" },
      { id: "app.closePresentation", shortcut: "Cmd+W" },
      { id: "app.print", shortcut: "Cmd+P" },
      { id: "edit.undo", shortcut: "Cmd+Z" },
    ],
    async execute(command, params) {
      calls.push([command, params]);
      switch (command) {
        case "slide.inspect":
          return detail;
        case "file.save":
          return { path: screen.documents[0].path };
        case "file.close":
          screen.documents.pop();
          break;
        case "file.saveBytes":
          return {
            data:
              params.format === "pdf"
                ? btoa("%PDF-fixture")
                : native.toString("base64"),
          };
      }
    },
    async request(method, params) {
      calls.push([method, params]);
    },
  };
  return { page, doc, detail, screen, calls };
}

test("all screens agree on formats and only matching writers can edit", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("./plugin.json", import.meta.url)),
  );
  const host = manifest.extensions["work-system"];
  assert.equal(manifest.name, deckcraft.id);
  assert.equal(manifest.version, "0.5.0");
  assert.deepEqual(
    host.fileTypes.map((t) => t.extension),
    Object.keys(formats),
  );
  for (const view of host.screens) {
    if (view.type === "global") assert.equal(view.resource, "global.html");
    else assert.deepEqual(view.extensions, Object.keys(formats));
  }
  assert.deepEqual(
    Object.keys(formats).filter((k) => formats[k].save),
    ["pptx", "deckcraft", "potx", "ppsx"],
  );
});

test("real native and Office packages cannot be silently converted by renaming", async () => {
  await checkPackage(native, "deckcraft");
  await checkPackage(office, "pptx");
  for (const [data, type] of [
    [office, "deckcraft"],
    [office, "potx"],
    [office, "ppsx"],
    [native, "pptx"],
    [office.subarray(0, 100), "pptx"],
    [new Uint8Array(), "deckcraft"],
  ])
    await assert.rejects(checkPackage(data, type));
});

test("host opening replaces the start deck and refuses saves after switching or repairing", async (t) => {
  const { page, screen, calls } = engine();
  class Canvas extends EventTarget {}
  const canvas = new Canvas();
  globalThis.HTMLCanvasElement = Canvas;
  globalThis.document = {
    getElementById: (id) => (id === "deckcraft_canvas" ? canvas : null),
  };
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "HTMLCanvasElement");
  });
  let repaired = false;
  canvas.addEventListener("deckcraft:open", (event) => {
    assert.equal(screen.documents.length, 0);
    assert.deepEqual(Buffer.from(event.detail.bytes), native);
    screen.documents.push({ path: repaired ? null : event.detail.name });
  });
  await deckcraft.ready(page, { preview: false });
  const open = () =>
    deckcraft.open(page, "Shape.deckcraft", native.toString("base64"));
  await open();
  await deckcraft.save(page);
  assert.deepEqual(calls.at(-1), ["file.save", {}]);
  assert.equal(
    await deckcraft.encode(page, "deckcraft"),
    native.toString("base64"),
  );
  await assert.rejects(deckcraft.encode(page, "pdf"));
  const accepted = [];
  canvas.addEventListener("deckcraft:save", (e) =>
    accepted.push(e.detail.name),
  );
  function post(name, saveAs) {
    canvas.dispatchEvent(
      new CustomEvent("deckcraft:save", {
        detail: { name, saveAs, bytes: native.buffer },
      }),
    );
  }
  post("Export.pdf", false);
  post("Other.deckcraft", false);
  post("Shape.deckcraft", false);
  assert.deepEqual(accepted, ["Shape.deckcraft"]);
  post("Shape.deckcraft", true);
  assert.deepEqual(accepted, ["Shape.deckcraft", "Shape copy.deckcraft"]);
  await deckcraft.save(page);
  screen.documents[0].path = "Shape.pptx";
  post("Shape.pptx", true);
  await deckcraft.save(page);
  assert.equal(
    await deckcraft.encode(page, "deckcraft"),
    native.toString("base64"),
  );
  assert.deepEqual(calls.at(-1), ["file.saveBytes", { format: "deckcraft" }]);
  await assert.rejects(deckcraft.encode(page, "pptx"));
  post("Unrelated.deckcraft", true);
  await assert.rejects(deckcraft.save(page));
  await open();
  screen.documents.push({ path: "Unrelated.deckcraft" });
  assert.equal(await deckcraft.context(page, "Shape.deckcraft"), null);
  assert.equal(await deckcraft.selection(page), null);
  await assert.rejects(deckcraft.save(page));
  screen.documents.shift();
  await assert.rejects(deckcraft.save(page));
  repaired = true;
  await assert.rejects(open(), /overwritten/);
  await assert.rejects(deckcraft.save(page));
  assert.equal(calls.filter((c) => c[0] === "file.save").length, 3);
  repaired = false;
  await open();
  await assert.rejects(
    deckcraft.open(page, "Shape.deckcraft", office.toString("base64")),
  );
  await assert.rejects(deckcraft.save(page));
  const previewStart = calls.length;
  await deckcraft.ready(page, { preview: true });
  await open();
  const input = {
    engine: async () => page,
    signal: new AbortController().signal,
    name: "Shape.deckcraft",
  };
  assert.equal(
    new TextDecoder().decode(await deckcraft.preview(input)),
    "%PDF-fixture",
  );
  assert.deepEqual(calls.at(-1), ["file.saveBytes", { format: "pdf" }]);
  assert.equal(
    calls
      .slice(previewStart)
      .some(([id]) =>
        ["view.tab", "view.reading", "ui.set", "app.qat"].includes(id),
      ),
    false,
  );
  assert.equal(fileActions().length, 0);
  await assert.rejects(deckcraft.preview({ ...input, name: "Other.pptx" }));
  await assert.rejects(
    deckcraft.preview({ ...input, signal: AbortSignal.abort() }),
  );
  await assert.rejects(deckcraft.save(page));
});

test("shape anchors survive reordering and reject removed objects or slides", async () => {
  const { page, doc, detail, calls } = engine();
  const { data, label } = await deckcraft.selection(page);
  assert.deepEqual(data, { slideId: 257, shapeIds: [260] });
  assert.match(label, /Slide 1 .*Introduction/);
  doc.slides[0].index = 1;
  await deckcraft.reveal(page, data);
  assert.deepEqual(calls.slice(-2), [
    ["slide.go", { id: 257 }],
    ["edit.select", { ids: [260] }],
  ]);
  const places = [
    data,
    { ...data, shapeIds: [] },
    { ...data, shapeIds: [7] },
    null,
    { slideId: -1, shapeIds: [] },
  ];
  assert.deepEqual(await deckcraft.missing(page, places), [
    false,
    false,
    true,
    true,
    true,
  ]);
  detail.shapes = [];
  assert.deepEqual(await deckcraft.missing(page, [data]), [true]);
  doc.slides = [];
  assert.deepEqual(
    await deckcraft.missing(page, places),
    places.map(() => true),
  );
  assert.equal(await deckcraft.selection(page), null);
});

test("bounded context prioritizes a selected object, handles slide shows and avoids master anchors", async () => {
  const { page, doc, detail, screen } = engine();
  const text = "📎".repeat(12000);
  doc.slides[0].title = text;
  doc.slides[0].notes = text;
  for (let i = 1; i <= 24; i++)
    detail.shapes.unshift({ ...detail.shapes[0], text, id: i });
  const place = await deckcraft.selection(page);
  assert.ok(place.label.length <= 200);
  assert.ok(Buffer.byteLength(JSON.stringify(place.data)) < 4096);
  const result = await deckcraft.context(page, "Shape.deckcraft");
  assert.equal(result.structured.objects.length, 12);
  assert.match(result.text, /Selected shape #260 Test Shape/);
  assert.ok(result.text.length < 4200);
  doc.selection.target.kind = "master";
  assert.equal(await deckcraft.selection(page), null);
  screen.showing = { slide: 0, step: 2 };
  assert.deepEqual((await deckcraft.selection(page)).data.shapeIds, []);
  assert.equal(
    (await deckcraft.context(page, "Shape.deckcraft")).structured.presenting,
    true,
  );
});

test("shortcut and history boundaries use the web command schema", async () => {
  const { page, doc, screen } = engine();
  assert.deepEqual(await deckcraft.fileShortcuts(page), [
    "Cmd+S",
    "Cmd+W",
    "Cmd+P",
  ]);
  const author = "A & B+Q";
  assert.equal(
    new URLSearchParams(deckcraft.query({ author, preview: false })).get(
      "author",
    ),
    author,
  );
  const before = await deckcraft.inspect(page);
  assert.equal(before.busy, false);
  doc.undo = "Shapes";
  doc.selection.text = { shape: 260 };
  const after = await deckcraft.inspect(page);
  assert.equal(after.busy, true);
  assert.equal(after.undo, 1);
  assert.notEqual(before.token, after.token);
  doc.dirty = true;
  assert.equal((await deckcraft.inspect(page)).busy, false);
  doc.selection.text = null;
  screen.dialog = "format";
  assert.equal((await deckcraft.inspect(page)).busy, true);
});

test("a multi-slide anchor reselects by ID and reports a removed member", async () => {
  const { page, doc, calls } = engine();
  doc.slides.push({ ...doc.slides[0], index: 1, id: 380 });
  doc.selection.slides = [257, 380];
  doc.selection.slide = 1;
  doc.selection.shapes = [];
  const anchor = await deckcraft.selection(page);
  assert.deepEqual(anchor.data.slideIds, [257, 380]);
  await deckcraft.reveal(page, anchor.data);
  assert.deepEqual(calls.at(-1), ["slide.selectSlides", { ids: [257, 380] }]);
  doc.slides.shift();
  assert.deepEqual(await deckcraft.missing(page, [anchor.data]), [true]);
});

test("two edits with the same history label still update the capture token", async () => {
  const { page, doc, detail } = engine();
  doc.undo = "Type Text";
  const first = await deckcraft.inspect(page);
  detail.shapes[0].text = "Changed body text";
  assert.notEqual((await deckcraft.inspect(page)).token, first.token);
});

test("a read-only burst and ribbon Undo both return to the saved history position", async (t) => {
  const { page, doc } = engine();
  deckcraft.readOnly(true);
  t.after(() => deckcraft.readOnly(false));
  let position = 3;
  function update() {
    doc.dirty = position !== 1;
    doc.undo = position === 0 ? null : "Shapes";
    doc.redo = position === 3 ? null : "Shapes";
  }
  const run = page.execute;
  page.execute = async (command, params) => {
    if (command === "edit.undo") position--;
    else if (command === "edit.redo") position++;
    else return run(command, params);
    update();
  };
  for (const start of [3, 0]) {
    position = start;
    update();
    assert.equal((await deckcraft.inspect(page)).undo, 1);
    await deckcraft.undo(page);
    assert.equal(position, 1);
    assert.equal((await deckcraft.inspect(page)).undo, 0);
  }
});

test("File and Preview register the offline fonts before layout and reuse them on reopen", async () => {
  const data = ["Inter", "NanumGothic"].map((name) =>
    readFileSync(
      new URL(`./fonts/${name}-Regular.ttf`, import.meta.url),
    ).toString("base64"),
  );
  for (const preview of [false, true]) {
    const events = [];
    const page = {
      async execute(command, params) {
        assert.equal(params.data, data[events.length]);
        events.push(command);
        return { faces: 1 };
      },
    };
    const adapter = withDocumentFonts(
      {
        async ready(_, options) {
          assert.equal(options.preview, preview);
          events.push("ready");
        },
        async open() {
          events.push("open");
        },
      },
      {
        Inter: `data:font/ttf;base64,${data[0]}`,
        "Nanum Gothic": `data:font/ttf;base64,${data[1]}`,
      },
    );
    await adapter.ready(page, { preview });
    await adapter.open(page);
    await adapter.open(page);
    assert.deepEqual(events, ["font.add", "font.add", "ready", "open", "open"]);
  }
});

test("a missing or rejected font stops initialization", async () => {
  const page = { execute: async () => ({ faces: 0 }) };
  const adapter = { ready: () => assert.fail("unexpected layout") };
  for (const url of ["font.ttf", "data:font/ttf;base64,AA=="]) {
    await assert.rejects(
      withDocumentFonts(adapter, { "Nanum Gothic": url }).ready(page, {}),
      /Nanum Gothic/,
    );
  }
});

test("printing requires PDF bytes even if the engine falls back to a native deck", async () => {
  const { printSlides } = await import("./print.ts");
  const page = (content) => ({
    execute: async (command, params) => {
      assert.equal(command, "file.saveBytes");
      assert.deepEqual(params, { format: "pdf" });
      return { data: btoa(content) };
    },
  });
  assert.deepEqual(
    await printSlides(page("%PDF-1.7")),
    new TextEncoder().encode("%PDF-1.7"),
  );
  await assert.rejects(printSlides(page("PK...")), /render/);
});

test("the host header opens native tools, presentation and export presets on the current deck", async (t) => {
  const { page, calls, doc } = engine();
  let allowed = true,
    current = true;
  const status = {
    undo: false,
    redo: true,
    slides: true,
    master: false,
    selected: true,
    blocked: false,
  };
  const notices = [];
  const options = {
    page,
    io: { notice: (text) => notices.push(text) },
    host: {},
    name: "Shape.pptx",
    links: [],
    current: () => current,
    snapshot: async () => ({ ...status }),
    linked: async () => current,
    writable: async () => allowed,
    canInsert: () => allowed,
  };
  t.after(removeTools);
  await fileTools(options);
  const items = fileActions();
  assert.equal(new Set(items.map((a) => a.id)).size, items.length);
  assert.deepEqual(
    [
      ...new Set(
        items
          .filter((a) => a.placement === "toolbar")
          .map((a) => a.menu ?? a.label),
      ),
    ],
    ["Undo", "Redo", "New slide", "Insert", "Present"],
  );
  const get = (id) => fileActions().find((a) => a.id === id);
  assert.equal(get("undo").disabled, true);
  assert.equal(get("redo").disabled, false);
  assert.equal(get("reconnect-media").disabled, true);
  assert.equal(get("forget-media").disabled, true);
  assert.equal(get("new-slide").icon, "squarePlus");
  assert.equal(get("new-slide").separator, true);
  assert.equal(get("insert-tools").menuIcon, "shapes");
  assert.deepEqual(
    items.filter((a) => a.menu === "Insert").map((a) => [a.id, a.icon]),
    [
      ["insert-tools", "panelsTopLeft"],
      ["text-box", "type"],
      ["table", "table"],
      ["picture", "imagePlus"],
      ["diagram", "workflow"],
      ["link", "link"],
      ["draw", "penLine"],
    ],
  );
  assert.equal(get("text-box").separator, true);
  assert.equal(get("link").shortcut, "⌘K");
  assert.deepEqual(
    fileActions(true).map((a) => a.id),
    items.map((a) => a.id),
  );
  assert.equal(describeFileAction(get("diagram"), true).icon, "layout");
  assert.equal(describeFileAction(get("link"), true).shortcut, undefined);
  for (const id of ["home", "format", "show-tools", "review-tools"])
    assert.equal(get(id).icon, "panelsTopLeft");
  assert.equal(get("slide-master").icon, "layoutPanelTop");
  assert.equal(get("forget-media").icon, "unlinkChain");
  assert.equal(get("present").icon, "play");
  assert.equal(get("layout").menuIcon, "panelsTopLeft");
  assert.equal(get("transitions").menuIcon, "projector");
  assert.equal(get("insert-media").menuIcon, "images");
  assert.equal(get("comments").menuIcon, "messageSquareText");
  assert.equal(get("comments").menu, "Review");
  assert.equal(get("insert-media").menu, "Project media");
  assert.equal(get("export-handouts").group, "export");
  doc.selection.slide = 4;
  for (const [id, command, params] of [
    ["redo", "edit.redo", {}],
    ["new-slide", "slide.new", {}],
    ["insert-tools", "view.tab", { tab: "Insert" }],
    ["diagram", "app.dialog", { id: "smartart" }],
    ["link", "app.dialog", { id: "hyperlink" }],
    ["draw", "view.tab", { tab: "Draw" }],
    ["picture", "app.insertPictureDialog", {}],
    ["present", "show.start", { from: 4 }],
    ["layout", "view.tab", { tab: "Slide layout" }],
    ["format", "view.tab", { tab: "Selection" }],
    ["slide-master", "view.slideMaster", {}],
    ["show-settings", "app.dialog", { id: "setupShow" }],
    ["record", "view.tab", { tab: "Record" }],
    ["comments", "view.pane", { pane: "comments", toggle: true }],
    ["find-replace", "app.replace", {}],
    ["view", "view.tab", { tab: "View" }],
    ["properties", "app.backstage", { page: "info" }],
    ["starter", "app.backstage", { page: "new" }],
    ["print-options", "app.backstage", { page: "print" }],
    [
      "export-handouts",
      "ui.dialog.open",
      { id: "export", fields: { fmt: "pdf", pdfLayout: "h3" } },
    ],
    [
      "export-png-all",
      "ui.dialog.open",
      { id: "export", fields: { fmt: "pngAll" } },
    ],
    [
      "export-jpg-all",
      "ui.dialog.open",
      { id: "export", fields: { fmt: "jpegAll" } },
    ],
  ]) {
    await get(id).run();
    assert.deepEqual(calls.pop(), [command, params]);
  }
  const selectionCommand = get("format");
  status.selected = false;
  await selectionCommand.run();
  assert.equal(get("format").disabled, true);
  const stale = get("new-slide");
  allowed = false;
  updateTools();
  await stale.run();
  assert.equal(get("new-slide").disabled, true);
  assert.equal(get("export-pdf").disabled, false);
  assert.equal(get("present").disabled, false);
  await get("new-slide").run();
  allowed = true;
  status.blocked = true;
  await stale.run();
  assert.equal(get("present").disabled, true);
  status.blocked = false;
  current = false;
  removeTools();
  await stale.run();
  assert.deepEqual(fileActions(), []);
  assert.deepEqual(calls, []);
  assert.deepEqual(notices, []);
});
