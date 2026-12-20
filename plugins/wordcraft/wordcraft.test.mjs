import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copyFormat, copyName, exportFormats } from "./copies.ts";
import { withDocumentFonts } from "./document-fonts.ts";
import { lastExport, outputName, saveKind, watchEngine } from "./outputs.ts";
import { KEPT, keptConfig, NORMAL_LIMIT, WordStorage } from "./preferences.ts";
import {
  acceptedTypes,
  addedFontStem,
  asksForFonts,
  selectedFiles,
} from "./project-files.ts";
import {
  anchorPlace,
  clip,
  editsOnKey,
  formats,
  normalizeText,
  quoteFound,
  searchText,
  shortcutsOf,
  wordcraft,
} from "./wordcraft.ts";

const at = (path, off) => ({ story: "body", path, off });
const key = (key, mods = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...mods,
});

test("a comment anchors to the selected text and quotes it", () => {
  const place = anchorPlace(at([2], 267), at([2], 280), "shared  studio\n");
  assert.deepEqual(place, {
    data: {
      story: "body",
      anchor: at([2], 267),
      focus: at([2], 280),
      quote: "shared studio",
    },
    label: "“shared studio”",
  });
  assert.equal(anchorPlace(at([0], 0), at([0], 0), " \n\uFFFC "), null);
});

test("a long selection keeps a short quote within the anchor limits", () => {
  const text = "가나다라마바사 😀 ".repeat(400);
  const place = anchorPlace(at([1, 2, 3, 0], 0), at([9], 5), text);
  assert.ok(place);
  assert.ok(
    new TextEncoder().encode(JSON.stringify(place.data)).length <= 4096,
  );
  assert.ok(Array.from(place.label).length <= 200);
  assert.ok(place.label.endsWith("…”"));
  assert.equal(Array.from(place.data.quote).length, 400);
});

test("a quote is found again however its spacing was read", () => {
  assert.ok(quoteFound("A shared\tstudio,\nfor all", "shared studio"));
  assert.ok(
    quoteFound("one two three four", clip("one two three four five", 12)),
  );
  assert.ok(!quoteFound("A shared room", "shared studio"));
  assert.equal(searchText("x".repeat(300)).length, 255);
  assert.equal(searchText(clip("abc def ghi", 6)), "abc d");
  assert.equal(normalizeText(" a\u00A0 b\uFFFC\u200Bc "), "a bc");
});

test("WordCraft's file shortcuts read as the kit's", () => {
  assert.deepEqual(shortcutsOf("Mod+O / Mod+F12 / Mod+Alt+F2"), [
    "Cmd+O",
    "Cmd+F12",
    "Cmd+Alt+F2",
  ]);
  assert.deepEqual(shortcutsOf("F12 / Alt+F2"), ["F12", "Alt+F2"]);
  assert.deepEqual(shortcutsOf("None"), []);
});

test("a read-only document keeps the keys that would change it", () => {
  for (const edit of [
    key("a"),
    key(" "),
    key("Enter"),
    key("Tab"),
    key("Backspace"),
    key("b", { metaKey: true }),
    key("]", { metaKey: true }),
    key(" ", { ctrlKey: true }),
    key("ArrowUp", { altKey: true, shiftKey: true }),
    key("F9"),
    key("F3", { shiftKey: true }),
    key("x", { isComposing: true }),
  ])
    assert.equal(editsOnKey(edit), true, JSON.stringify(edit));
  for (const view of [
    key("ArrowLeft"),
    key("ArrowLeft", { shiftKey: true }),
    key("ArrowRight", { altKey: true }),
    key("End", { metaKey: true }),
    key("c", { metaKey: true }),
    key("A", { ctrlKey: true, shiftKey: true }),
    key("f", { metaKey: true }),
    key("Escape"),
    key("F5"),
    key("F8"),
    key("Shift"),
  ])
    assert.equal(editsOnKey(view), false, JSON.stringify(view));
});

test("WordCraft writes the types that keep the whole document", () => {
  const saved = Object.entries(formats)
    .filter(([, format]) => format.save)
    .map(([type]) => type);
  assert.deepEqual(saved, [
    "docx",
    "docm",
    "dotx",
    "dotm",
    "odt",
    "ott",
    "fodt",
    "rtf",
  ]);
  assert.ok(Object.values(formats).every((f) => !f.save || f.save === "app"));
  assert.deepEqual(
    Object.keys(formats).filter((type) => !formats[type].save),
    ["doc", "dot"],
  );
});

test("the manifest lists every type the adapter opens", () => {
  const plugin = JSON.parse(
    readFileSync(new URL("plugin.json", import.meta.url), "utf8"),
  );
  assert.equal(plugin.name, wordcraft.id);
  const types = Object.keys(formats);
  const work = plugin.extensions["work-system"];
  assert.deepEqual(
    work.fileTypes.map((t) => t.extension),
    types,
  );
  for (const screen of work.screens.filter((s) => s.type !== "global"))
    assert.deepEqual(screen.extensions, types);
  assert.equal(wordcraft.query({ preview: false }), "");
  assert.equal(
    wordcraft.query({ author: "Ann Lee & co", preview: false }),
    "?author=Ann+Lee+%26+co",
  );
});

/** Work System's preferences for the plugin, as workSystemCraft.preferences. */
function memoryStorage() {
  const values = new Map();
  const writes = [];
  return {
    values,
    writes,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      writes.push(key);
      values.set(key, String(value));
    },
    removeItem: (key) => values.delete(key),
  };
}

// The screen's host: separate files, notices and preferences.
const exported = [];
const notices = [];
const host = {
  answer: true,
  preferences: memoryStorage(),
  async exportFile(name) {
    exported.push(name);
    return host.answer;
  },
  notice: (message) => notices.push(message),
};
globalThis.window = { workSystemCraft: host };
// watchEngine checks the documents again after clicks and keys.
globalThis.addEventListener ??= () => {};

/** The canvas WordCraft posts its saves on, with the kit listening after the screen. */
const canvas = new EventTarget();
watchEngine(canvas);
const kitSaw = [];
canvas.addEventListener("wordcraft:save", (event) =>
  kitSaw.push([event.detail.name, event.detail.saveAs]),
);

/**
 * A page that answers like WordCraft's window.wordcraft and records the calls.
 * A file.save posts wordcraft:save as WordCraft's page host does: under the
 * document's path, or a new name with saveAs true.
 */
function fakePage(path, others = []) {
  const calls = [];
  const page = {
    path,
    calls,
    shown: 7,
    others,
    async execute(command, params) {
      calls.push([command, params]);
      if (command === "file.open") return { id: 7 };
      if (command === "view.switchWindows") page.shown = params.id;
      if (command === "file.closeDocument")
        page.others = page.others.filter((doc) => doc.id !== params.id);
      return {};
    },
    async request(method, params) {
      calls.push([method, params]);
      if (method === "engine.execute" && params.command === "file.save") {
        const doc =
          params.doc === 7
            ? { path: page.path }
            : page.others.find((item) => item.id === params.doc);
        const name = params.params.path ?? doc.path;
        canvas.dispatchEvent(
          new CustomEvent("wordcraft:save", {
            detail: {
              name,
              saveAs: name !== doc.path,
              bytes: new ArrayBuffer(4),
            },
          }),
        );
      }
      return {};
    },
    async uiInspect() {
      return {
        caret: null,
        dialogs: [],
        documents: [
          { id: 7, active: page.shown === 7, path: page.path },
          ...page.others.map((doc) => ({
            ...doc,
            active: page.shown === doc.id,
          })),
        ],
        ui: { backstage: false },
        view: { readMode: false },
      };
    },
    async commands() {
      return [];
    },
    async docInspect() {
      return {};
    },
  };
  return page;
}

const post = (name, saveAs) =>
  canvas.dispatchEvent(
    new CustomEvent("wordcraft:save", {
      detail: { name, saveAs, bytes: new ArrayBuffer(4) },
    }),
  );
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("each WordCraft save goes to the screen's file or a separate file", () => {
  const at = { opened: "Report.docx", other: false };
  assert.equal(saveKind({ name: "Report.docx", saveAs: false }, at), "own");
  assert.equal(saveKind({ name: "Report.docx", saveAs: true }, at), "saveAs");
  assert.equal(saveKind({ name: "Other.odt", saveAs: true }, at), "saveAs");
  assert.equal(saveKind({ name: "Report.pdf", saveAs: false }, at), "separate");
  assert.equal(
    saveKind(
      { name: "Report.docx", saveAs: true },
      { ...at, requested: "Report.docx" },
    ),
    "requested",
  );
  assert.equal(
    saveKind({ name: "Report.docx", saveAs: false }, { ...at, other: true }),
    "separate",
  );
  assert.equal(saveKind({ name: "A.docx" }, { other: false }), "own");
});

test("a separate file never takes the screen's file name", () => {
  assert.equal(outputName("Report.docx", "Report.docx"), "Report copy.docx");
  assert.equal(
    outputName("dir/report.DOCX", "Report.docx"),
    "report copy.DOCX",
  );
  assert.equal(outputName("C:\\out\\Report.pdf", "Report.docx"), "Report.pdf");
  assert.equal(outputName("Notes", "Notes"), "Notes copy");
  assert.equal(outputName(" ", "Report.docx"), "Document.docx");
});

test("Save a copy and Export name their files like WordCraft's File tab", () => {
  assert.equal(exportFormats.length, 13);
  assert.deepEqual(
    [...new Set(exportFormats.map((format) => format.extension))],
    [
      "pdf",
      "docx",
      "xml",
      "odt",
      "ott",
      "fodt",
      "rtf",
      "html",
      "md",
      "tex",
      "txt",
      "png",
    ],
  );
  assert.equal(exportFormats[0].command, "file.exportPdf");
  assert.equal(exportFormats.at(-1).command, "file.exportPng");
  assert.deepEqual(
    exportFormats
      .filter((format) => format.params)
      .map((format) => format.params.format),
    ["flatopc", "wordml2003"],
  );
  assert.equal(copyFormat("Report.docx"), "docx");
  assert.equal(copyFormat("Report.odt"), "odt");
  assert.equal(copyFormat("Old.doc"), "docx");
  assert.equal(copyFormat("Old.dot"), "dotx");
  assert.equal(copyName("Report.docx", "docx"), "Report copy.docx");
  assert.equal(copyName("Report.docx", "pdf"), "Report.pdf");
  assert.equal(copyName("Old.doc", "docx"), "Old.docx");
});

test("the screen's saves reach the kit and copies become separate files", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  kitSaw.length = 0;
  exported.length = 0;
  post("Report.docx", false);
  post("Report.docx", true);
  post("Other name.docx", true);
  post("Report.pdf", false);
  post("Report.md", false);
  assert.deepEqual(kitSaw, [
    ["Report.docx", false],
    ["Report copy.docx", true],
    ["Other name.docx", true],
  ]);
  assert.equal(await lastExport(), true);
  assert.deepEqual(exported, ["Report.pdf", "Report.md"]);
});

test("the screen's save goes back to the opened file after a Save As", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  page.calls.length = 0;
  kitSaw.length = 0;
  await wordcraft.save(page);
  page.path = "Other name.odt";
  await wordcraft.save(page);
  assert.deepEqual(page.calls, [
    ["engine.execute", { command: "file.save", params: {}, doc: 7 }],
    [
      "engine.execute",
      { command: "file.save", params: { path: "Report.docx" }, doc: 7 },
    ],
  ]);
  // WordCraft posts the second as a Save As: the kit gets the file's own save.
  assert.deepEqual(kitSaw, [
    ["Report.docx", false],
    ["Report.docx", false],
  ]);
});

test("the screen saves its file while the member is in another document", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  page.others = [{ id: 9, path: "Document1" }];
  page.shown = 9;
  page.calls.length = 0;
  kitSaw.length = 0;
  await wordcraft.save(page);
  assert.deepEqual(page.calls, [
    ["view.switchWindows", { id: 7 }],
    ["engine.execute", { command: "file.save", params: {}, doc: 7 }],
    ["view.switchWindows", { id: 9 }],
  ]);
  assert.deepEqual(kitSaw, [["Report.docx", false]]);
  assert.equal(page.shown, 9);
});

test("Save in a document made in WordCraft makes a separate file and closes it", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  assert.equal(await wordcraft.saveSeparate(page), undefined);

  page.others = [{ id: 9, path: "Meeting notes.docx" }];
  page.shown = 9;
  page.calls.length = 0;
  kitSaw.length = 0;
  exported.length = 0;
  notices.length = 0;
  host.answer = false;
  assert.equal(await wordcraft.saveSeparate(page), false);
  assert.deepEqual(exported, ["Meeting notes.docx"]);
  assert.equal(page.others.length, 1);

  host.answer = true;
  assert.equal(await wordcraft.saveSeparate(page), true);
  await settle();
  assert.deepEqual(kitSaw, []);
  assert.deepEqual(exported, ["Meeting notes.docx", "Meeting notes.docx"]);
  assert.deepEqual(page.others, []);
  assert.equal(page.shown, 7);
  assert.deepEqual(page.calls.slice(-2), [
    ["file.closeDocument", { id: 9, force: true }],
    ["view.switchWindows", { id: 7 }],
  ]);
  assert.match(
    notices.at(-1),
    /Meeting notes\.docx was saved as a separate file/,
  );
});

test("opening shows the file alone, off File › Home", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "UEs=");
  assert.deepEqual(page.calls, [
    ["file.open", { path: "Report.docx", data: "UEs=" }],
    ["ui.backstage", { value: false }],
  ]);
});

test("WordCraft's preferences are kept without what belongs to one visit", () => {
  const config = [
    'author = "WordCraft User"',
    'units = "centimeters"',
    "recent = [",
    '  "/a/One.docx",',
    '  "/b/Two [draft].docx",',
    "]",
    "backstage = false",
    "",
    "[proofing]",
    "check_spelling = false",
    "",
    "[integrations]",
    "port = 7000",
    'folders = ["/x"]',
    "",
    "[ribbon]",
    "collapsed = true",
  ].join("\n");
  assert.equal(
    keptConfig(config),
    [
      'units = "centimeters"',
      "",
      "[proofing]",
      "check_spelling = false",
      "",
      "[ribbon]",
      "collapsed = true",
    ].join("\n"),
  );
});

test("the store keeps preferences once and refuses a Normal template too large", () => {
  const preferences = memoryStorage();
  host.preferences = preferences;
  preferences.values.set(KEPT.config, 'units = "points"');
  const storage = new WordStorage();
  const config = "wordcraft/config.toml";
  assert.equal(storage.getItem(config), 'units = "points"');
  storage.setItem(config, 'author = "Ann"\nunits = "points"');
  storage.flush();
  assert.deepEqual(preferences.writes, []);
  storage.setItem(config, 'author = "Bo"\nunits = "inches"');
  storage.flush();
  storage.setItem(config, 'author = "Cy"\nunits = "inches"');
  storage.flush();
  assert.deepEqual(preferences.writes, [KEPT.config]);
  assert.equal(preferences.values.get(KEPT.config), 'units = "inches"');
  assert.equal(storage.getItem(config), 'author = "Cy"\nunits = "inches"');

  storage.setItem("wordcraft.normal", "UEsDBA==");
  assert.equal(preferences.values.get(KEPT.normal), "UEsDBA==");
  assert.equal(new WordStorage().getItem("wordcraft.normal"), "UEsDBA==");
  assert.throws(
    () => storage.setItem("wordcraft.normal", "A".repeat(NORMAL_LIMIT + 1)),
    (error) => error.name === "QuotaExceededError",
  );
  assert.equal(preferences.values.get(KEPT.normal), "UEsDBA==");
  storage.setItem("wordcraft.ui", "{}");
  assert.equal(storage.getItem("wordcraft.ui"), "{}");
  assert.equal(preferences.values.has("wordcraft.ui"), false);
});

test("the project file picker reads WordCraft's accepted types", () => {
  assert.deepEqual(acceptedTypes(".png, .JPG,.jpeg,image/*,.png,.tif"), [
    "png",
    "jpg",
    "jpeg",
    "tif",
  ]);
  assert.equal(
    asksForFonts(acceptedTypes(".ttf,.otf,.ttc,.otc,.woff,.woff2")),
    true,
  );
  assert.equal(asksForFonts(["ttf", "png"]), false);
  assert.equal(asksForFonts([]), false);
  assert.equal(addedFontStem("fonts/My Font (1).woff2"), "My Font _1_");
  assert.equal(addedFontStem("가나 Serif.ttf"), "가나 Serif");
  assert.equal(addedFontStem("-Bold.otf"), "font-Bold");
  assert.equal(addedFontStem(".ttf"), "font");
});

test("bundled fonts are added before the document is laid out", async () => {
  const order = [];
  const adapter = withDocumentFonts(
    { ...wordcraft, ready: async () => order.push("ready") },
    { "NanumGothic-Regular.ttf": "data:font/ttf;base64,AAEAAA==" },
  );
  const page = {
    async execute(command, params) {
      order.push([command, params]);
      return { families: ["NanumGothic"], faces: [], file: params.name };
    },
  };
  await adapter.ready(page, { preview: false });
  assert.deepEqual(order, [
    ["font.add", { data: "AAEAAA==", name: "NanumGothic-Regular.ttf" }],
    "ready",
  ]);
  const refused = {
    async execute() {
      return { families: [] };
    },
  };
  await assert.rejects(adapter.ready(refused, { preview: false }));
  const broken = withDocumentFonts(wordcraft, { "X.ttf": "data:font/ttf," });
  await assert.rejects(
    broken.ready(page, { preview: false }),
    /X\.ttf is missing/,
  );
});

test("project picker accepts individually authorized assets outside the document types", () => {
  const item = {
    fileId: "ws-file://DEMO/photos/cover.PNG",
    fileName: "cover.PNG",
  };
  assert.deepEqual(selectedFiles([item], ["png"], false), [
    { uri: item.fileId, name: item.fileName },
  ]);
  assert.deepEqual(selectedFiles([], ["png"], false), []);
  assert.throws(() => selectedFiles([item, item], ["png"], false));
  assert.throws(() => selectedFiles([item], ["ttf"], true));
  assert.throws(() =>
    selectedFiles([{ ...item, fileId: "file:///cover.PNG" }], [], true),
  );
});

test("printing captures only its own export without stealing Save As", async () => {
  const { capturePrint, printDocument } = await import("./print.ts");
  const bytes = new TextEncoder().encode("%PDF-1.7");
  const page = {
    async request(method, { command, doc, params: { path } }) {
      assert.equal(method, "engine.execute");
      assert.equal(doc, 7);
      assert.equal(command, "file.exportPdf");
      assert.equal(capturePrint("other.pdf", bytes.buffer), false);
      assert.equal(capturePrint(path, bytes.buffer), true);
      return { downloaded: path, bytes: bytes.length };
    },
  };
  assert.deepEqual(await printDocument(page, 7), bytes);
  await assert.rejects(
    printDocument(
      { request: async () => ({ downloaded: "other.pdf", bytes: 1 }) },
      7,
    ),
    /complete/,
  );
  assert.deepEqual(await printDocument(page, 7), bytes);
});
