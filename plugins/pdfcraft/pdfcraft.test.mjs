import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  anchor,
  checkedSave,
  linked,
  pdfcraft,
  targetFor,
} from "./pdfcraft.ts";

const file = {
  doc: 7,
  name: "Report.pdf",
  active: true,
  pages: 3,
  dirty: false,
};
const active = { doc: 7, page: 2, selected_pages: [], selected_comment: null };
const state = { documents: [file], active };

test("the package opens only PDFs with the same engine in File and Preview", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("plugin.json", import.meta.url)),
  );
  assert.equal(manifest.name, pdfcraft.id);
  assert.equal(manifest.version, "0.1.0");
  const ext = manifest.extensions["work-system"];
  assert.deepEqual(
    ext.fileTypes.map((f) => f.extension),
    Object.keys(pdfcraft.formats),
  );
  assert.deepEqual(pdfcraft.formats, { pdf: { save: "app" } });
  assert.deepEqual(
    ext.screens.map(({ type, resource }) => [type, resource]),
    [
      ["file", "file.html"],
      ["preview", "file.html"],
      ["global", "global.html"],
    ],
  );
  assert.ok(
    ext.screens
      .filter((s) => s.extensions)
      .every((s) => s.extensions.join(",") === "pdf"),
  );
  for (const name of [manifest.interface.composerIcon, ext.fileTypes[0].icon]) {
    assert.match(
      await readFile(new URL(name, import.meta.url), "utf8"),
      /<svg /,
    );
  }
});

test("control is enabled without letting author supply other query options", () => {
  const q = new URLSearchParams(
    pdfcraft.query({ author: "A &file=foreign.pdf", preview: false }),
  );
  assert.equal(q.get("author"), "A &file=foreign.pdf");
  assert.equal(q.get("control"), "1");
  assert.deepEqual([...q.keys()], ["control", "author"]);
});

test("only views of the bound document qualify, including two views of one document", () => {
  assert.equal(linked(state, file).view.page, 2);
  assert.equal(linked(state), null);
  assert.equal(linked({ ...state, active: null }, file), null);
  assert.equal(linked(state, { ...file, doc: 8 }), null);
  assert.equal(linked(state, { ...file, name: "Other.pdf" }), null);
  const two = { ...state, documents: [file, { ...file, active: false }] };
  assert.ok(linked(two, file));
  two.documents[1].doc = 8;
  assert.equal(linked(two, file), null);
});

test("page anchors use physical pages and reject malformed or deleted targets", () => {
  assert.deepEqual(anchor(active, 3), { data: { page: 2 }, label: "Page 2" });
  const multi = anchor({ ...active, selected_pages: [1, 3] }, 3);
  assert.deepEqual(targetFor(multi.data, 3), { page: 1, pages: [1, 3] });
  assert.equal(targetFor(multi.data, 2), null);
  for (const p of [
    null,
    {},
    { page: -1 },
    { page: 1.5 },
    { page: 1, extra: 1 },
    { page: 1, pages: [2, 3] },
    { page: 4 },
  ])
    assert.equal(targetFor(p, 3), null);
  const huge = anchor(
    {
      ...active,
      selected_pages: Array.from({ length: 1200 }, (_, i) => i + 1),
    },
    1400,
  );
  assert.ok(JSON.stringify(huge.data).length < 4000);
  assert.ok(huge.label.length <= 200);
});

test("save rejects copied, exported, renamed, non-PDF and truncated payloads", () => {
  const bytes = new TextEncoder().encode(
    "%PDF-1.7\nheader check fixture\n%%EOF\n",
  ).buffer;
  const msg = { bytes, name: file.name, saveAs: false };
  assert.equal(checkedSave(msg, file.name).bytes, bytes);
  for (const delta of [
    { saveAs: true },
    { export: true },
    { name: "Other.pdf" },
    { bytes: bytes.slice(0, 9) },
    { bytes: bytes.slice(8) },
    { bytes: "text" },
  ])
    assert.throws(() => checkedSave({ ...msg, ...delta }, file.name));
});

test("theme and shortcuts use the PdfCraft control protocol", async () => {
  const page = {
    request: async (method, opts) =>
      assert.deepEqual(
        [method, opts],
        ["ui.set", { key: "theme", value: "dark" }],
      ),
    commands: async () => ({
      commands: [
        { id: "file.close", shortcut: "Ctrl+W" },
        { id: "print.dialog", shortcut: "Ctrl+P" },
        { id: "edit.undo", shortcut: "Ctrl+Z" },
        { id: "ui.panel" },
      ],
    }),
  };
  await pdfcraft.theme(page, "dark");
  assert.deepEqual(await pdfcraft.fileShortcuts(page), ["Ctrl+W", "Ctrl+P"]);
  await assert.rejects(pdfcraft.encode(page, "anything"), /in-place/);
});

test("an annotation keeps its page and one-based annotation number", () => {
  assert.deepEqual(
    anchor({ ...active, selected_comment: { page: 1, index: 4 } }, 3),
    {
      data: { page: 1, annotation: 4 },
      label: "Page 1, annotation 4",
    },
  );
  assert.equal(targetFor({ page: 1, pages: [1], annotation: 2 }, 3), null);
  assert.equal(targetFor({ page: 1, annotation: 0 }, 3), null);
});

// Exercise the browser-facing adapter with a control double. The actual
// release uses synchronous canvas events while resolving command promises.
async function session(t, options = {}) {
  class Canvas extends EventTarget {}
  const canvas = new Canvas();
  globalThis.HTMLCanvasElement = Canvas;
  globalThis.document = {
    getElementById: (id) => (id === "pdfcraft_canvas" ? canvas : null),
  };
  t.after(() => {
    delete globalThis.HTMLCanvasElement;
    delete globalThis.document;
  });
  const base = {
    mode: "AllTools",
    quick_tool: "select",
    dialog: null,
    progress: null,
    password_prompt: false,
    close_prompt: false,
    palette_open: false,
    documents: [],
    active: null,
  };
  const view = {
    ...active,
    fit: "Width",
    zoom_percent: 120,
    layout: "Single",
    continuous: true,
    organize: false,
    find_open: false,
    comment_composer_open: false,
    pages_on_screen: [{ page: 2 }],
  };
  let doc = { ...base };
  const commands = [];
  const writes = [];
  const emit = (name, detail) =>
    canvas.dispatchEvent(new CustomEvent(`pdfcraft:${name}`, { detail }));
  const data = new TextEncoder().encode("%PDF-1.5\ncontrol double\n%%EOF\n");
  canvas.addEventListener("pdfcraft:open", (e) => {
    assert.equal(e.detail.name, file.name);
    assert.deepEqual(new Uint8Array(e.detail.bytes), data);
    doc = { ...base, documents: [{ ...file }], active: { ...view } };
  });
  const page = {
    request: async (method, params) => {
      commands.push([method, params]);
    },
    docInspect: async () => doc,
    execute: async (command) => {
      commands.push([command]);
      if (command === "file.close_all") doc = { ...base };
      if (command === "file.save") {
        const detail = {
          bytes: data.buffer,
          name: file.name,
          saveAs: false,
          ...options.save,
        };
        emit("save", detail);
        if (options.double) emit("save", detail);
        if (options.switch) doc.active.doc++;
        emit("dirty", { dirty: false });
      }
    },
  };
  const load = () =>
    pdfcraft.open(page, file.name, Buffer.from(data).toString("base64"));
  await pdfcraft.ready(page, { preview: !!options.preview });
  canvas.addEventListener("pdfcraft:save", (e) => writes.push(e.detail));
  await load();
  return { page, commands, writes, load, emit, data, doc };
}

test("the host receives only a verified in-place save and can reload one tab", async (t) => {
  const { page, commands, writes, load, emit, data } = await session(t);
  emit("save", {
    name: "export.png",
    export: true,
    bytes: new ArrayBuffer(20),
  });
  assert.equal(writes.length, 0);
  await pdfcraft.save(page);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].bytes, data.buffer);
  await load();
  assert.equal(commands.filter(([m]) => m === "file.close_all").length, 1);
  assert.deepEqual(
    await pdfcraft.missing(page, [
      { page: 1 },
      { page: 4 },
      { page: 2, annotation: 1 },
    ]),
    [false, true, false],
  );
  await pdfcraft.reveal(page, { page: 2, annotation: 3 });
  assert.deepEqual(commands.slice(-2), [
    ["ui.set", { key: "page", value: 2 }],
    ["ui.set", { key: "comment", value: "2:3" }],
  ]);
});

for (const [label, options] of Object.entries({
  "same-name copy": { save: { saveAs: true } },
  "foreign document switching during Save": { switch: true },
  "duplicate save": { double: true },
  "PDF export": { save: { export: true } },
  Preview: { preview: true },
}))
  test(`${label} cannot replace the linked PDF`, async (t) => {
    const { page, writes, commands } = await session(t, options);
    await assert.rejects(pdfcraft.save(page));
    assert.equal(writes.length, 0);
    if (options.preview) {
      assert.ok(commands.some(([cmd]) => cmd === "view.fit_one_page"));
      assert.ok(!commands.some(([cmd]) => cmd === "file.save"));
    }
  });

test("a separate output is never promoted by retrying Save", async (t) => {
  const { page, emit, data, commands } = await session(t);
  emit("save", {
    name: "Report_Redacted.pdf",
    saveAs: true,
    bytes: data.buffer,
  });
  await assert.rejects(pdfcraft.save(page));
  assert.ok(!commands.some(([cmd]) => cmd === "file.save"));
});

test("context is bounded and absent for an unrelated document", async (t) => {
  const { page, doc } = await session(t);
  doc.active.selected_pages = Array.from({ length: 500 }, (_, i) => i + 1);
  doc.documents[0].pages = 500;
  doc.active.pages_on_screen = doc.active.selected_pages.map((page) => ({
    page,
  }));
  doc.active.selected_comment = { page: 2, index: 1 };
  const context = await pdfcraft.context(page, file.name);
  assert.equal(context.structured.selectedPages.length, 64);
  assert.equal(context.structured.visiblePages.length, 32);
  assert.equal(context.structured.selectedCount, 500);
  assert.equal(context.structured.selectedComment.index, 1);
  assert.ok(JSON.stringify(context).length < 4096);
  doc.active.doc++;
  assert.equal(await pdfcraft.context(page, file.name), null);
  assert.equal(await pdfcraft.selection(page), null);
  await assert.rejects(pdfcraft.save(page));
});

test("read-only host state also prevents requesting a save from the engine", async (t) => {
  const { page, commands, writes } = await session(t);
  pdfcraft.readOnly(true);
  await assert.rejects(pdfcraft.save(page));
  assert.equal(writes.length, 0);
  assert.equal(
    commands.some(([cmd]) => cmd === "file.save"),
    false,
  );
  pdfcraft.readOnly(false);
  await pdfcraft.save(page);
  assert.equal(writes.length, 1);
});
