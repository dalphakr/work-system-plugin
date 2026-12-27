import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { describeFileAction, fileActions } from "../craft-kit/menu.ts";
import { pdfActions } from "./actions.ts";
import { OutputQueue } from "./output.ts";
import {
  anchor,
  checkedSave,
  linked,
  pdfcraft,
  targetFor,
} from "./pdfcraft.ts";
import { PdfPreferences } from "./preferences.ts";
import { groupThreads, initials, threadLayout } from "./threads.ts";

const file = {
  doc: 7,
  name: "Report.pdf",
  active: true,
  pages: 3,
  dirty: false,
};
const active = { doc: 7, page: 2, selected_pages: [], selected_comment: null };
const state = { documents: [file], active };

test("the package associates only PDFs with the File and Preview entry", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("plugin.json", import.meta.url)),
  );
  assert.equal(manifest.name, pdfcraft.id);
  assert.equal(manifest.version, "0.5.0");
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

test("a project PDF starts with one blank page and leaves the default reader alone", async () => {
  const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
  const manifest = JSON.parse(await read("plugin.json"));
  assert.equal(
    manifest.version,
    JSON.parse(await read("package.json")).version,
  );
  const [type] = manifest.extensions["work-system"].fileTypes;
  assert.equal(type.name, "PDF document");
  assert.equal(type.kind, "file");
  assert.equal(type.template, "templates/Blank.pdf");
  assert.equal(type.preferred, undefined);
  const pdf = await readFile(new URL(type.template, import.meta.url), "latin1");
  assert.match(pdf, /^%PDF-1\.4\n/);
  assert.equal(pdf.match(/\/Type \/Page\b/g)?.length, 1);
  assert.match(pdf, /\/Kids \[3 0 R\] \/Count 1/);
  assert.match(pdf, /\/MediaBox \[0 0 595 842\]/);
  const stream =
    /\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n(.*?)\nendstream/s.exec(
      pdf,
    );
  assert.ok(stream);
  assert.equal(stream[2].length, Number(stream[1]));
  assert.equal(
    inflateSync(Buffer.from(stream[2], "latin1")).toString(),
    "q\nQ\n",
  );
  assert.doesNotMatch(
    pdf,
    /\/(?:Info|Metadata|Author|Annots|Names|OpenAction|AA|JS|AcroForm|Encrypt)\b/,
  );
  const offset = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1]);
  const rows = pdf.slice(offset).split(/\r?\n/);
  assert.deepEqual(rows.slice(0, 3), ["xref", "0 5", "0000000000 65535 f"]);
  for (let n = 1; n <= 4; n++) {
    assert.match(rows[n + 2], /^\d{10} 00000 n$/);
    assert.equal(Number(rows[n + 2].slice(0, 10)), pdf.indexOf(`${n} 0 obj\n`));
  }
  assert.match(pdf, /trailer\n<< \/Size 5 \/Root 1 0 R >>/);
  const directory = JSON.parse(await read("directory.json"));
  assert.deepEqual(directory.conditional, ["pdf"]);
  assert.match(await read("build.mjs"), /"templates"/);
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
  canvas.clientWidth = options.width ?? 1118;
  globalThis.HTMLCanvasElement = Canvas;
  globalThis.document = {
    getElementById: (id) => (id === "pdfcraft_canvas" ? canvas : null),
  };
  t.after(() => {
    delete globalThis.HTMLCanvasElement;
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.__pdfcraftSettings;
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
      if (method === "ui.workspace" && params.id === "check-target")
        return options.inspectTarget?.(params);
      if (method === "ui.workspace" && params.id === "bind")
        return options.binding
          ? options.binding()
          : { ran: "bind", doc: params.doc, protection: null };
    },
    docInspect: async () => doc,
    execute: async (command) => {
      commands.push([command]);
      if (command === "file.close_all") doc = { ...base };
      if (command === "file.save" || command === "file.save_as") {
        const detail = {
          bytes: data.buffer,
          name: doc.documents.find((d) => d.active)?.name ?? file.name,
          saveAs: command === "file.save_as",
          ...options.save,
        };
        emit("save", detail);
        if (options.double) emit("save", detail);
        if (options.switch) doc.active.doc++;
        emit("dirty", { dirty: false });
      }
    },
  };
  const outputs = [];
  const notices = [];
  globalThis.window = {
    workSystemCraft: {
      resourceUri: "ws-file://test/Report.pdf",
      projectFile: async (uri) => {
        assert.equal(uri, "ws-file://test/Report.pdf");
        return new Blob([options.target ?? data]);
      },
      exportFile: async (name, bytes) => {
        outputs.push({ name, bytes });
        return options.io(name, bytes);
      },
      notice: (msg) => notices.push(msg),
    },
  };
  const load = () =>
    pdfcraft.open(page, file.name, Buffer.from(data).toString("base64"));
  await pdfcraft.ready(page, { preview: !!options.preview });
  canvas.addEventListener("pdfcraft:save", (e) => writes.push(e.detail));
  await load();
  return {
    page,
    canvas,
    commands,
    writes,
    load,
    emit,
    data,
    doc,
    outputs,
    notices,
  };
}

test("the engine protects this document, even after a permission update, until a healthy reload", async (t) => {
  let protection = null;
  const { page, commands, writes, load, emit, data } = await session(t, {
    binding: () => ({ ran: "bind", doc: file.doc, protection }),
  });
  assert.equal(pdfcraft.canSaveOpened(file.name), true);
  assert.equal(pdfcraft.canSaveOpened("Other.pdf"), false);
  for (protection of ["signed", "repaired", "unreadable"]) {
    await load();
    assert.equal(pdfcraft.canSaveOpened(file.name), false);
    pdfcraft.readOnly(true);
    pdfcraft.readOnly(false);
    assert.equal(
      (await pdfcraft.context(page, file.name)).structured.protection,
      protection,
    );
    await assert.rejects(pdfcraft.save(page));
    emit("save", { name: file.name, bytes: data.buffer, saveAs: false });
    assert.equal(writes.length, 0);
    assert.ok(!commands.some(([cmd]) => cmd === "file.save"));
    assert.equal(
      commands.filter(([, p]) => p?.id === "permission").at(-1)[1].writable,
      false,
    );
  }
  protection = null;
  await load();
  assert.equal(pdfcraft.canSaveOpened(file.name), true);
  await pdfcraft.save(page);
  assert.equal(writes.length, 1);
});

for (const [label, result] of Object.entries({
  missing: { ran: "bind", doc: 7 },
  unknown: { ran: "bind", doc: 7, protection: "maybe" },
  unrelated: { ran: "bind", doc: 8, protection: null },
})) {
  test(`a ${label} eligibility response cannot authorize the PDF`, async (t) => {
    await assert.rejects(
      session(t, { binding: () => result }),
      /verify the linked PDF/,
    );
    assert.equal(pdfcraft.canSaveOpened(file.name), false);
  });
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
      assert.deepEqual(fileActions(), []);
      assert.ok(!commands.some(([cmd]) => cmd === "ui.workspace"));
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

test("an unseen protected target cannot be overwritten with a healthy draft", async (t) => {
  const target = "%PDF-1.4\nchanged\n%%EOF\n";
  let replace = false;
  const { page, writes, commands } = await session(t, {
    target,
    inspectTarget: ({ blob, doc }) => {
      assert.equal(Buffer.from(blob, "base64").toString(), target);
      return { doc, replace };
    },
  });
  await assert.rejects(pdfcraft.save(page), /protected/);
  assert.equal(writes.length, 0);
  assert.ok(!commands.some(([cmd]) => cmd === "file.save"));
  replace = true;
  await pdfcraft.save(page);
  assert.equal(writes.length, 1);
  globalThis.window.workSystemCraft.resourceUri = "ws-file://test/Other.pdf";
  await assert.rejects(pdfcraft.save(page), /changed/);
  assert.equal(writes.length, 1);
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

const settle = () => new Promise((resolve) => setImmediate(resolve));
test("same-basename new tab, double Save and the original use distinct routes", async (t) => {
  const { page, commands, doc, writes, outputs } = await session(t, {
    io: () => true,
  });
  doc.documents[0].active = false;
  doc.documents.push({ ...file, doc: 9 });
  doc.active.doc = 9;
  assert.equal((await pdfcraft.inspect(page)).busy, true);
  assert.equal(await pdfcraft.context(page, file.name), null);
  assert.equal(outputs.length, 0);
  await assert.rejects(pdfcraft.save(page));
  assert.deepEqual(
    await Promise.all([
      pdfcraft.saveSeparate(page),
      pdfcraft.saveSeparate(page),
    ]),
    [true, true],
  );
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].name, file.name);
  assert.equal(writes.length, 0);
  assert.equal(commands.filter(([cmd]) => cmd === "file.save_as").length, 1);
  doc.documents.pop();
  doc.documents[0].active = true;
  doc.active.doc = file.doc;
  assert.equal(await pdfcraft.saveSeparate(page), undefined);
  await pdfcraft.save(page);
  assert.equal(outputs.length, 1);
  assert.equal(writes.length, 1);
});

test("cancel and retry Save As on a linked tab never acknowledge a source write", async (t) => {
  let accepted = false;
  const { page, writes, outputs, notices } = await session(t, {
    io: () => accepted,
  });
  await page.execute("file.save_as");
  await settle();
  assert.equal(outputs.length, 1);
  assert.ok(notices.length > 0);
  await assert.rejects(pdfcraft.save(page));
  accepted = true;
  assert.equal(await pdfcraft.saveSeparate(page), true);
  await assert.rejects(pdfcraft.save(page));
  assert.equal(outputs.length, 2);
  assert.equal(writes.length, 0);
  assert.equal(await pdfcraft.selection(page), null);
  assert.equal(await pdfcraft.context(page, file.name), null);
});

test("page exports are serialized and cancellation ends only this burst", async (t) => {
  const { emit, outputs, writes } = await session(t, {
    io: (name) => name !== "2.png",
  });
  const image = (n) =>
    emit("save", {
      name: `${n}.png`,
      bytes: Uint8Array.of(n).buffer,
      saveAs: true,
    });
  image(1);
  image(2);
  image(3);
  await settle();
  assert.deepEqual(
    outputs.map((o) => o.name),
    ["1.png", "2.png"],
  );
  image(4);
  await settle();
  assert.deepEqual(
    outputs.map((o) => o.name),
    ["1.png", "2.png", "4.png"],
  );
  assert.equal(writes.length, 0);
});

test("one queued failure cannot authorize the next file after revocation", async (t) => {
  const { outputs } = await session(t, { io: () => true });
  let granted = true;
  const queue = new OutputQueue(() => granted);
  const sent = queue.deliver({ name: "page.png", bytes: new ArrayBuffer(15) });
  granted = false;
  assert.equal(await sent, false);
  assert.equal(outputs.length, 0);
});

for (const preview of [true, false])
  test(`blocked output in ${preview ? "Preview" : "protected File"}`, async (t) => {
    const { page, outputs, emit, data, writes } = await session(t, {
      io: () => true,
      preview,
    });
    pdfcraft.readOnly(true);
    emit("save", { name: "copy.pdf", saveAs: true, bytes: data.buffer });
    emit("save", {
      name: "image.png",
      saveAs: true,
      bytes: new ArrayBuffer(10),
    });
    assert.equal(await pdfcraft.saveSeparate(page), undefined);
    await settle();
    assert.equal(outputs.length, 0);
    assert.equal(writes.length, 0);
  });

test("settings keep annotation style and explicit identity while stripping sensitive fields", () => {
  const values = new Map();
  const storage = {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
  const prefs = new PdfPreferences(storage, "Team member");
  prefs.setItem("egui_memory_ron", "PRIVATE");
  assert.equal(values.size, 0);
  prefs.setItem(
    "pdfcraft/config.toml",
    `schema_version = 1
[signature]
trusted = ["PRIVATE"]
digital_ids = ["PRIVATE"]
custom_stamps = '["PRIVATE"]'
[signature.signatures]
initials = "PRIVATE"
[layout]
scroll_speed = "fast"
pinned_folders = '["PRIVATE"]'
last_views = '["PRIVATE"]'
[view]
author = "Team member"
comment_tool_pinned = true
[comment]
comment_styles = '[{"tool":"comment.square","width":3.0,"opacity":0.9,"secret":"PRIVATE"}]'
comment_font_sizes = '[{"tool":"comment.freetext","font_size":14}]'
[behavior]
ocr = '{"auto_rotate":false,"binarize":false,"denoise":true,"deskew":false,"engine":"ocrs","force_ocr":false,"language":"en","output_folder":"PRIVATE","output_mode":"searchable","skip_text_files":true,"skip_text_pages":true,"strategy":"primary"}'
[session]
last_session = "PRIVATE"
`,
  );
  assert.equal(values.size, 1);
  const stored = new PdfPreferences(storage).getItem("pdfcraft/config.toml");
  assert.doesNotMatch(stored, /PRIVATE|signature|author|egui_memory/);
  assert.match(stored, /comment.square/);
  assert.match(stored, /comment.freetext/);
  assert.match(stored, /comment_tool_pinned = true/);
  assert.match(stored, /"output_folder":null/);
  prefs.setItem("pdfcraft/config.toml", '[view]\nauthor = "Alice"');
  prefs.observed({ rulers: true, default_mode: "read" });
  assert.match(
    new PdfPreferences(storage).getItem("pdfcraft/config.toml"),
    /author = "Alice"/,
  );
  prefs.removeItem("pdfcraft/config.toml");
  assert.equal(values.size, 0);
});

test("printing rejects changed or restricted PDFs before sending any pages", async (t) => {
  const { printPdf } = await import("./print.ts");
  const bytes = new TextEncoder().encode("%PDF-1.7\n%%EOF");
  const io = {
    resourceUri: "ws-file://test/a.pdf",
    projectFile: async () => new Blob([bytes]),
  };
  globalThis.window = { workSystemCraft: io };
  t.after(() => {
    delete globalThis.window;
  });
  const page = {
    commands: async () => ({
      commands: [{ id: "print.dialog", enabled: true }],
    }),
  };
  assert.deepEqual(await printPdf(page, bytes), bytes);
  await assert.rejects(printPdf(page, bytes.subarray(1)), /changed/);
  io.projectFile = assert.fail;
  await assert.rejects(
    printPdf({ commands: async () => ({ commands: [] }) }, bytes),
    /not available/,
  );
});

test("attachment Preview returns the actual PDF without requesting the editor", async () => {
  const bytes = new TextEncoder().encode("%PDF-1.7\npage content\n%%EOF");
  const output = await pdfcraft.preview({
    name: "campaign.pdf",
    bytes,
    signal: new AbortController().signal,
    engine: () => assert.fail("preview must not start the editor"),
  });
  assert.equal(output, bytes);
});

test("the typed PDF menu preserves page actions, has no placement commands and keeps exports separate", async () => {
  const invoked = [];
  const options = {
    page: 1,
    pages: 3,
    zoom: 88.2,
    tool: "highlight",
    mode: "AllTools",
    writable: true,
    disabled: new Set(["edit.undo", "export.image"]),
    invoke: async (command) => {
      invoked.push(command);
    },
  };
  for (const width of [410, 474, 600, 601, 704, 1118, 1424]) {
    const actions = pdfActions({ ...options, width });
    assert.equal(new Set(actions.map((a) => a.id)).size, actions.length);
    assert.ok(actions.filter((a) => a.menu).every((a) => a.menu.length <= 32));
    assert.ok(
      actions.every(
        (a) =>
          a.label.length <= 80 &&
          !/^(?:Print|Open in|Save now|Save a copy|Split view|New tab|Open comments)/i.test(
            a.label,
          ),
      ),
    );
    const header = actions.filter((a) => a.placement === "toolbar");
    const middle = actions.filter((a) => a.placement === "center");
    const counter = middle.find((a) => a.counter);
    assert.deepEqual(
      counter?.counter,
      width > 600 ? { current: 1, total: 3 } : undefined,
    );
    assert.equal(
      middle.find((a) => a.menu === "Zoom options")?.menuValue,
      width > 600 ? "88%" : undefined,
    );
    assert.deepEqual(
      middle.filter((a) => !a.menu && !a.counter).map((a) => a.icon),
      width > 1000 ? ["zoomOut", "zoomIn"] : [],
    );
    if (width > 600) assert.equal(middle[1].separator, true);
    assert.equal(
      header.some((a) => a.icon === "undo"),
      width >= 900,
    );
    assert.equal(header.find((a) => a.icon === "find").separator, true);
    assert.equal(
      header.find((a) => a.menu === "Annotate").menuIcon,
      "highlighter",
    );
    assert.equal(
      header.find((a) => a.menu === "Fill & Sign").menuIcon,
      "signature",
    );
    assert.deepEqual(
      header.filter((a) => a.menuCaption).map((a) => a.menu),
      ["Annotate", "Fill & Sign"],
    );
    assert.deepEqual(
      header.filter((a) => a.checked).map((a) => a.label),
      ["Highlight"],
    );
    assert.equal(actions.find((a) => a.label === "Draw").icon, "pen");
    assert.equal(actions.find((a) => a.label === "Rotate page").icon, "rotate");
    assert.ok(header.some((a) => a.label === "Find in PDF"));
    assert.ok(header.some((a) => a.menu === "Annotate"));
    assert.ok(header.some((a) => a.menu === "Fill & Sign"));
    assert.ok(actions.find((a) => a.label === "Undo").disabled);
    assert.equal(
      actions.filter((a) => a.group === "export" && a.disabled).length,
      3,
    );
    assert.ok(actions.every((a) => a.group !== "export" || !a.placement));
    if (width === 1118) for (const a of actions) if (!a.disabled) await a.run();
  }
  for (const id of [
    "edit.find",
    "comment.highlight",
    "sign.fill.signature",
    "page.rotate",
    "page.insert",
    "protect.password",
    "form.prepare",
    "ocr.recognize",
    "file.properties",
    "view.palette",
    "file.save_as",
    "optimize.reduce",
    "export.text",
    "export.all_images",
  ]) {
    assert.ok(invoked.includes(id), id);
  }
});

test("page values, selected annotations and fill tools follow the current native document", async () => {
  const calls = [];
  const options = {
    width: 1118,
    page: 4,
    pages: 7,
    zoom: 90,
    tool: "select",
    mode: "Read",
    writable: true,
    disabled: new Set(),
    invoke: async (...args) => {
      calls.push(args);
    },
  };
  const actions = pdfActions({ ...options, selectedAnnotation: "StrikeOut" });
  const counter = actions.find((a) => a.counter);
  for (const n of [0, -1, 1.5, 8, Infinity, NaN, "4"]) await counter.run(n);
  await actions.find((a) => a.label === "Rotate page").run(3);
  assert.deepEqual(calls, []);
  await counter.run(7);
  await counter.run();
  assert.deepEqual(calls, [
    ["page-and-zoom", 7],
    ["page-and-zoom", undefined],
  ]);
  assert.deepEqual(
    actions.filter((a) => a.checked).map((a) => a.label),
    ["Strikethrough"],
  );
  const filling = pdfActions({
    ...options,
    mode: "Sign",
    tool: "fill-signature",
  });
  assert.deepEqual(
    filling.filter((a) => a.checked).map((a) => a.label),
    ["Add signature"],
  );
  const protectedActions = pdfActions({ ...options, writable: false });
  assert.ok(protectedActions.some((a) => a.counter));
  assert.ok(
    protectedActions.every(
      (a) =>
        a.group !== "export" &&
        a.menu !== "Fill & Sign" &&
        a.menu !== "Annotate" &&
        a.menu !== "Protect",
    ),
  );
});

test("the host counter reaches the bound document once and ignores a stale registration", async (t) => {
  const { doc, commands, load, writes } = await session(t);
  const counter = () => fileActions().find((a) => a.counter);
  const action = counter();
  const target = () =>
    commands
      .filter(
        ([name, p]) => name === "ui.workspace" && p.id === "page-and-zoom",
      )
      .map(([, p]) => p);
  assert.deepEqual(describeFileAction(action).counter, {
    current: 2,
    total: 3,
  });
  assert.equal(describeFileAction(action, true).counter, undefined);
  const first = fileActions().find((a) => a.menu === "Annotate");
  assert.equal(describeFileAction(first).menuCaption, "Saved in this PDF");
  assert.equal(describeFileAction(first, true).menuCaption, undefined);
  await action.run(3);
  assert.deepEqual(target(), [{ id: "page-and-zoom", doc: 7, page: 3 }]);
  doc.active.page = 3;
  doc.active.zoom_percent = 177;
  doc.quick_tool = "ink";
  await action.run(1);
  assert.equal(counter().counter.current, 3);
  assert.equal(
    fileActions().find((a) => a.menu === "Zoom options").menuValue,
    "177%",
  );
  assert.equal(fileActions().find((a) => a.checked).label, "Draw");
  await load();
  await action.run(2);
  assert.equal(target().length, 1);
  assert.equal(writes.length, 0);
});

test("annotation presets use the real menu path and keep a guarded custom picker fallback", async (t) => {
  const { doc, commands, writes } = await session(t);
  const colorRows = () =>
    fileActions().filter((a) => a.menuPath?.[0]?.label === "Color");
  const legacy = () => fileActions(true);
  assert.deepEqual(
    colorRows().map((a) => [a.label, describeFileAction(a).swatch]),
    [
      ["Yellow", "#fde047"],
      ["Green", "#86efac"],
      ["Blue", "#93c5fd"],
      ["Pink", "#f9a8d4"],
      ["Red", "#fca5a5"],
    ],
  );
  assert.ok(
    colorRows().every(
      (a) =>
        !a.icon &&
        a.menu === "Annotate" &&
        a.menuPath[0].icon === "palette" &&
        a.menuPath[0].separator,
    ),
  );
  assert.ok(legacy().some((a) => a.label === "Color" && a.menu === "Annotate"));
  assert.ok(!legacy().some((a) => a.menuPath));
  assert.deepEqual(
    legacy()
      .filter((a) => a.group === "export")
      .map((a) => a.id),
    fileActions()
      .filter((a) => a.group === "export")
      .map((a) => a.id),
  );
  const sent = () =>
    commands
      .filter(
        ([name, p]) => name === "ui.workspace" && p.id?.startsWith("color"),
      )
      .map(([, p]) => p.id);
  await colorRows()[2].run(1);
  assert.deepEqual(sent(), []);
  doc.annotation_color = "blue";
  await fileActions()
    .find((a) => a.label === "Find in PDF")
    .run();
  assert.deepEqual(
    colorRows().map((a) => a.checked),
    [false, false, true, false, false],
  );
  await colorRows()[3].run();
  assert.deepEqual(sent(), ["color-pink"]);
  doc.active.selected_comments = [{ page: 1, index: 1 }];
  await colorRows()[0].run();
  doc.disabled_commands = ["comment.highlight"];
  await colorRows()[0].run();
  assert.ok(colorRows().every((a) => a.disabled));
  pdfcraft.readOnly(true);
  await settle();
  assert.equal(colorRows().length, 0);
  assert.ok(!legacy().some((a) => a.label === "Color"));
  assert.deepEqual(sent(), ["color-pink"]);
  assert.equal(writes.length, 0);
});

test("Fill & Sign keeps the nine original commands and groups them with the two approved separators", async (t) => {
  const { doc } = await session(t);
  const rows = fileActions().filter((a) => a.menu === "Fill & Sign");
  assert.deepEqual(
    rows.map((a) => a.label),
    [
      "Add text",
      "Add signature",
      "Add initials",
      "Checkmark",
      "Cross",
      "Dot",
      "Line",
      "Date",
      "Manage signatures…",
    ],
  );
  assert.deepEqual(
    rows.filter((a) => a.separator).map((a) => a.label),
    ["Checkmark", "Manage signatures…"],
  );
  assert.deepEqual(
    rows.map((row) => describeFileAction(row).icon),
    [
      "type",
      "signature",
      "caseUpper",
      "check",
      "cancel",
      "dot",
      "minus",
      "calendarDays",
      "squarePen",
    ],
  );
  assert.deepEqual(
    rows.map((row) => describeFileAction(row, true).icon),
    ["type", "pencil", "file", "pen", "cancel", "pen", "pen", "file", "pencil"],
  );
  assert.equal(
    fileActions().find((a) => a.label === "PDF annotations").icon,
    "messageSquareText",
  );
  doc.active.find_open = true;
  await fileActions()
    .find((a) => a.label === "Find in PDF")
    .run();
  assert.ok(fileActions().find((a) => a.label === "Find in PDF").checked);
});

test("Find returns to the canvas after a signature or initials draft is cancelled", async (t) => {
  const { canvas, commands, doc, writes, outputs } = await session(t);
  const run = (label) =>
    fileActions()
      .find((a) => a.label === label)
      .run();
  const sent = () =>
    commands.filter(([m]) => m === "ui.workspace").map(([, p]) => p.id);
  const focuses = [];
  canvas.focus = (options) =>
    focuses.push([sent().length, options.preventScroll]);

  await run("Find in PDF");
  await run("Highlight");
  for (const label of ["Add signature", "Add initials"]) {
    await run(label);
    // The control double exposes the same stack key as ui.state while
    // the pad is open. A stale header click must leave its focus alone.
    doc.dialog = "signature-pad";
    const before = sent();
    await run("Find in PDF");
    assert.deepEqual(sent(), before);
    doc.dialog = null;
    await run("Find in PDF");
  }
  assert.deepEqual(sent(), [
    "bind",
    "edit.find",
    "comment.highlight",
    "sign.fill.signature",
    "edit.find",
    "sign.fill.initials",
    "edit.find",
  ]);
  assert.deepEqual(
    focuses,
    [1, 2, 3, 4, 5, 6].map((n) => [n, true]),
  );
  assert.deepEqual(writes, []);
  assert.deepEqual(outputs, []);
});

test("a bound command rechecks its document, modal state, permission and native enablement", async (t) => {
  const { doc, commands, load } = await session(t);
  const action = (label) => fileActions().find((a) => a.label === label);
  const sent = () =>
    commands.filter(([m]) => m === "ui.workspace").map(([, p]) => p);
  assert.deepEqual(sent(), [{ id: "bind", doc: 7, writable: true }]);
  const annotate = action("Highlight");
  await annotate.run();
  assert.deepEqual(sent().at(-1), { id: "comment.highlight", doc: 7 });
  doc.dialog = "properties";
  await annotate.run();
  doc.dialog = null;
  doc.disabled_commands = ["comment.highlight"];
  await annotate.run();
  assert.ok(action("Highlight").disabled);
  doc.disabled_commands = [];
  const before = action("Rotate page");
  doc.active.doc = 9;
  await before.run();
  doc.active.doc = 7;
  await load();
  await before.run();
  const fresh = action("Rotate page");
  pdfcraft.readOnly(true);
  await fresh.run();
  await settle();
  assert.ok(!action("Rotate page"));
  assert.ok(!fileActions().some((a) => a.group === "export"));
  assert.equal(sent().length, 4);
  assert.deepEqual(sent().at(-1), {
    id: "permission",
    doc: 7,
    writable: false,
  });
  await action("Find in PDF").run();
  assert.equal(sent().at(-1).id, "edit.find");
});

test("compression and split PDF delivery cannot become Save As or source writes", async (t) => {
  const { page, emit, data, outputs, writes, commands } = await session(t, {
    io: (name) => name !== "cancel.pdf",
  });
  const send = (id, name) =>
    emit("save", { id, name, saveAs: true, bytes: data.buffer });
  send("pdf-output", file.name);
  send("pdf-extract-7-1", "first.pdf");
  send("pdf-extract-7-1", "cancel.pdf");
  send("pdf-extract-7-1", "skipped.pdf");
  await settle();
  assert.deepEqual(
    outputs.map((o) => o.name),
    [file.name, "first.pdf", "cancel.pdf"],
  );
  assert.deepEqual(
    commands
      .filter(([m, p]) => m === "ui.workspace" && p.extraction)
      .map(([, p]) => p.saved),
    [true, false, false],
  );
  assert.equal(writes.length, 0);
  assert.equal(await pdfcraft.saveSeparate(page), undefined);
  await pdfcraft.save(page);
  assert.equal(writes.length, 1);
});

test("a page action cannot silently follow a changed page selection", async (t) => {
  const { doc, commands } = await session(t);
  const previous = fileActions().find((a) => a.label === "Delete page…");
  doc.active.selected_pages = [1, 2];
  await previous.run();
  assert.equal(
    commands.filter(([m, p]) => m === "ui.workspace" && p.id === "page.delete")
      .length,
    0,
  );
  await fileActions()
    .find((a) => a.label === "Delete page…")
    .run();
  assert.equal(
    commands.filter(([m, p]) => m === "ui.workspace" && p.id === "page.delete")
      .length,
    1,
  );
});

test("no extraction confirmation is sent after the host withdraws edit access", async (t) => {
  let finish;
  const { commands, emit, data } = await session(t, {
    io: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  emit("save", {
    id: "pdf-extract-7-2",
    name: "page.pdf",
    saveAs: true,
    bytes: data.buffer,
  });
  await settle();
  pdfcraft.readOnly(true);
  finish(true);
  await settle();
  assert.ok(!commands.some(([m, p]) => m === "ui.workspace" && p.extraction));
});

test("page and annotation anchors use projected paper edges, CSS scale and visible bounds", () => {
  const groups = groupThreads([
    { page: 1, annotation: 1, id: "one", author: "Mina Kim" },
    { page: 1, annotation: 1, id: "two", author: "June Lee" },
    { page: 1, annotation: 1, id: "one", author: "Mina Kim" },
    { page: 2, pages: [2, 4], id: "three", author: "한글" },
    { page: 1, annotation: 2, id: "missing", author: "" },
  ]);
  assert.equal(initials("Mina Kim"), "MK");
  assert.equal(initials("한글"), "한");
  assert.deepEqual(
    groups.map((g) => g.target),
    [
      [1, 1, 1],
      [2, null, 4],
    ],
  );
  assert.deepEqual(groups[0].ids, ["one", "two"]);
  const frame = {
    revision: 1,
    width: 559,
    height: 400,
    positions: [
      [0, 490, 152, 84, 0, 559, 400],
      [1, 490, 290, 84, 0, 559, 400],
    ],
  };
  assert.deepEqual(
    threadLayout(groups, frame, 1118, 800).map((r) => [r.x, r.y]),
    [
      [992, 290],
      [992, 580],
    ],
  );
  const narrow = {
    ...frame,
    width: 410,
    positions: [[0, 394, 152, 0, 0, 410, 400]],
  };
  assert.equal(threadLayout(groups, narrow, 410, 400)[0].x, 364);
  for (const row of [
    [0, 490, -5, 84, 0, 559, 400],
    [0, 490, 396, 84, 0, 559, 400],
    [1, 490, -1, 84, 0, 559, 400],
    [0, 549, 55, 0, 0, 500, 400],
    [4, 490, 100, 0, 0, 559, 400],
  ]) {
    assert.deepEqual(
      threadLayout(groups, { ...frame, positions: [row] }, 1118, 800),
      [],
    );
  }
});

test("only matching visible PDF anchors open the current Work System threads synchronously", async (t) => {
  const { page, canvas, commands, emit, load } = await session(t);
  const nodes = [];
  class Element {
    style = {};
    children = [];
    events = {};
    isConnected = true;
    append(...items) {
      this.children.push(...items);
    }
    replaceChildren(...items) {
      for (const c of this.children) c.remove();
      this.children = items;
    }
    remove() {
      this.isConnected = false;
      for (const c of this.children) c.remove();
    }
    addEventListener(type, fn) {
      this.events[type] = fn;
    }
    setAttribute() {}
    getBoundingClientRect() {
      return { left: 992, right: 1036, top: 337, bottom: 365 };
    }
  }
  globalThis.document.createElement = () => new Element();
  canvas.parentElement = { append: (layer) => nodes.push(layer) };
  canvas.isConnected = true;
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 47,
    width: 1118,
    height: 800,
  });
  const calls = [];
  const open = async (...args) => {
    calls.push(args);
  };
  const places = [
    { id: "ws-a", author: "Mina Kim", data: { page: 1, annotation: 1 } },
    { id: "ws-b", author: "Jo Lee", data: { page: 1, annotation: 1 } },
    { id: "wrong", author: "Wrong place", data: { page: 1, slide: 3 } },
    { id: "bad", author: "Wrong annotation", data: { page: 1, annotation: 0 } },
  ];
  pdfcraft.comments(page, places, open);
  const last = () => commands.filter(([, p]) => p?.id === "markers").at(-1)[1];
  assert.deepEqual(last().targets, [[1, 1, 1]]);
  assert.ok(!JSON.stringify(last()).includes("Mina"));
  const revision = last().revision;
  const send = (positions) =>
    emit(
      "positions",
      JSON.stringify({ revision, width: 1118, height: 800, positions }),
    );
  send([]);
  assert.equal(nodes.length, 0);
  const visible = [[0, 980, 304, 168, 0, 1118, 800]];
  send(visible);
  const button = nodes.at(-1).children[0];
  assert.deepEqual(
    button.children.map((c) => c.textContent),
    ["MK", "JL"],
  );
  const event = { isTrusted: true, detail: 1, clientX: 1004, clientY: 351 };
  button.events.click({ ...event, isTrusted: false });
  button.events.click({ ...event, clientY: 100 });
  assert.equal(calls.length, 0);
  button.events.click(event);
  button.events.click(event);
  assert.deepEqual(calls, [[["ws-a", "ws-b"], 1004, 351]]);
  await settle();
  send([]);
  assert.equal(button.isConnected, false);
  send(visible);
  const second = nodes.at(-1).children[0];
  pdfcraft.comments(page, [], open);
  assert.deepEqual(last().targets, []);
  send(visible);
  second.events.click(event);
  assert.equal(calls.length, 1);
  assert.ok(!nodes.at(-1).isConnected);
  pdfcraft.comments(page, places, open);
  send(visible);
  assert.ok(!nodes.at(-1).isConnected);
  await load();
  assert.deepEqual(last().targets, []);
  pdfcraft.readOnly(true);
  pdfcraft.comments(page, places, open);
  assert.deepEqual(last().targets, []);
});

test("Preview never registers positions and protected files never export XFDF", async (t) => {
  const { page, emit, commands, outputs } = await session(t, {
    io: () => true,
    preview: true,
  });
  pdfcraft.comments(
    page,
    [{ id: "ws", author: "Member", data: { page: 1 } }],
    async () => assert.fail(),
  );
  assert.ok(!commands.some(([, p]) => p?.id === "markers"));
  emit("save", {
    id: "pdf-xfdf",
    saveAs: true,
    name: "test.xfdf",
    bytes: new ArrayBuffer(24),
  });
  await settle();
  assert.deepEqual(outputs, []);
});

test("annotation XFDF uses the separate download path and cancellation leaves conditional PDF save intact", async (t) => {
  let accept = false;
  const { page, commands, writes, outputs, emit, data, doc } = await session(
    t,
    { io: () => accept },
  );
  const action = () =>
    fileActions().find((a) => a.label === "PDF annotations (.xfdf)");
  doc.disabled_commands = ["comment.export"];
  await action().run();
  assert.equal(action().disabled, true);
  assert.ok(!commands.some(([, p]) => p.id === "comment.export"));
  doc.disabled_commands = [];
  await pdfcraft.reveal(page, { page: 1 });
  assert.equal(action().disabled, false);
  await action().run();
  assert.ok(commands.some(([, p]) => p.id === "comment.export" && p.doc === 7));
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/"><annots><text page="0" rect="1,2,3,4"><contents>주석</contents></text></annots><f href="Report.pdf"/></xfdf>';
  const out = {
    id: "pdf-xfdf",
    name: "Report.xfdf",
    saveAs: true,
    bytes: new TextEncoder().encode(xml).buffer,
  };
  emit("save", out);
  await settle();
  assert.equal(await pdfcraft.saveSeparate(page), undefined);
  assert.equal(writes.length, 0);
  accept = true;
  emit("save", out);
  await settle();
  assert.equal(outputs.length, 2);
  assert.equal(outputs[1].bytes.type, "application/vnd.adobe.xfdf");
  assert.equal(await outputs[1].bytes.text(), xml);
  emit("save", { ...out, name: "Report.pdf" });
  pdfcraft.readOnly(true);
  emit("save", out);
  await settle();
  assert.equal(outputs.length, 2);
  pdfcraft.readOnly(false);
  await pdfcraft.save(page);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].bytes, data.buffer);
});
