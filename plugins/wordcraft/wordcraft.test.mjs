import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileActions } from "../craft-kit/menu.ts";
import { syncEditingTools } from "./actions.ts";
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
import { readingView, segments } from "./reading.ts";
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
      if (command === "ui.workSystem" && params.action === "access")
        return { readOnly: params.readOnly };
      if (command === "ui.workSystem" && params.action === "mount")
        return { linked: params.doc };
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
    ["ui.workSystem", { action: "mount", doc: 7 }],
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
  assert.equal(
    storage.getItem(config),
    'showDiscord = false\nquickAccessToolbar = false\nunits = "points"',
  );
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

const action = (id) => fileActions().find((item) => item.id === id);
const requests = (page) =>
  page.calls
    .filter(([command]) => command === "ui.workSystem")
    .map(([, params]) => params);

test("the host dispatches each document action only to its linked editor", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  assert.equal(action("track").disabled, true);
  wordcraft.readOnly(false);
  await settle();
  const menu = fileActions();
  const primary = menu.filter((item) => item.placement === "toolbar");
  assert.deepEqual(
    [...new Set(primary.map((item) => item.menu ?? item.id))],
    ["undo", "redo", "Insert", "Format", "Review"],
  );
  assert.deepEqual(
    primary.slice(0, 2).map((i) => i.presentation),
    ["icon", "icon"],
  );
  assert.deepEqual(
    primary.filter((i) => i.menuIcon).map((i) => i.menuIcon),
    ["plus", "letterText", "bookCheck"],
  );
  assert.deepEqual(
    fileActions(true)
      .filter((i) => i.menu === "Insert")
      .map((i) => [i.icon, !!i.separator, i.shortcut ?? ""]),
    [
      ["table", true, ""],
      ["imagePlus", false, ""],
      ["separatorHorizontal", true, "⌘↩"],
      ["asterisk", false, "⌥⌘F"],
      ["tableOfContents", false, ""],
      ["panelTop", false, ""],
    ],
  );
  assert.ok(action("footer"));
  assert.ok(action("insert-tools"));
  assert.equal(new Set(menu.map(({ id }) => id)).size, menu.length);
  assert.equal(menu.filter((item) => item.group === "export").length, 14);
  assert.equal(
    menu.some((item) => item.menu === "Tools"),
    false,
  );
  assert.ok(
    menu.every(
      (item) =>
        !["Print…", "Save now", "Open in", "Save a copy…"].includes(item.label),
    ),
  );
  const commands = menu.filter((item) => item.group !== "export");
  for (const item of commands) await item.run();
  assert.deepEqual(
    requests(page).slice(2),
    commands.map(({ id }) => ({ action: id, doc: 7 })),
  );
  const previous = action("accept-all");
  const before = requests(page).length;
  page.shown = 9;
  await previous.run();
  page.shown = 7;
  const inspect = page.uiInspect;
  page.uiInspect = async () => ({ ...(await inspect()), dialogs: ["font"] });
  await previous.run();
  page.uiInspect = inspect;
  await wordcraft.open(fakePage("Report.docx"), "Report.docx", "");
  await previous.run();
  assert.equal(requests(page).length, before);
});

test("Docs publishes a complete table picker and keeps a working flat menu", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  wordcraft.readOnly(false);
  await settle();
  const cells = fileActions().filter((i) => i.menuCell);
  assert.equal(cells.length, 80);
  cells.forEach((i, n) => {
    const column = 1 + (n % 10),
      row = 1 + Math.floor(n / 10);
    assert.deepEqual(i.menuCell, { column, row });
    assert.equal(i.label, `${column}x${row} table`);
    assert.equal(i.id, `table-${column}x${row}`);
    assert.equal(i.menu, "Insert");
    assert.equal(i.icon, undefined);
    assert.deepEqual(i.menuPath, [{ label: "Table", icon: "table" }]);
  });
  assert.equal(cells[0].separator, true);
  assert.equal(action("table").separator, true);
  assert.deepEqual(
    fileActions()
      .filter((i) => i.menuPath?.length === 2)
      .map((i) => i.id),
    ["quick-tabular", "quick-matrix", "quick-calendar"],
  );
  assert.ok(
    fileActions()
      .filter((i) => i.menu === "Format" || i.menu === "Review" || !i.placement)
      .every((i) => i.icon),
  );
  assert.ok(fileActions(true).every((i) => !i.menuPath && !i.menuCell));
  assert.equal(
    fileActions(true).filter((i) => i.group === "export").length,
    14,
  );
  await fileActions(true)
    .find((i) => i.id === "table")
    .run();
  assert.equal(requests(page).at(-1).action, "table");
  const pending = cells[12].run();
  wordcraft.readOnly(true);
  await pending;
  assert.equal(
    requests(page).some((i) => i.action === "table-3x2"),
    false,
  );
});

test("style IDs stay private and the current document controls checks, availability and stale choices", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  wordcraft.readOnly(false);
  await settle();
  const snapshot = {
    styles: Array.from({ length: 100 }, (_, i) => [
      `private${i}`,
      `Style ${i}`,
    ]),
    style: "private1",
    checked: ["track", "align-left", "spacing-1-5"],
    disabled: ["undo", "from-text"],
    busy: false,
    reading: false,
  };
  syncEditingTools(page, 7, true, snapshot);
  assert.ok(fileActions().length <= 256);
  assert.equal(JSON.stringify(fileActions()).includes("private"), false);
  const prior = action("style-1");
  assert.equal(prior.checked, true);
  assert.equal(action("undo").disabled, true);
  assert.equal(action("from-text").disabled, true);
  assert.equal(action("track").checked, true);
  assert.equal(action("spacing-1-5").checked, true);
  await prior.run();
  assert.deepEqual(requests(page).at(-1), {
    doc: 7,
    action: "style-pick",
    style: "private1",
  });
  const n = requests(page).length;
  syncEditingTools(page, 7, true, {
    ...snapshot,
    styles: [["other", "Other"]],
  });
  await prior.run();
  syncEditingTools(page, 7, true, { ...snapshot, busy: true });
  await action("table-3x2").run();
  assert.equal(requests(page).length, n);
});

test("live command availability and reserved style names cannot corrupt the menu", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  wordcraft.readOnly(false);
  await settle();
  const shown = page.uiInspect;
  const workspaceMenu = {
    styles: [
      ["reserved", "Print…"],
      ["normal", "Normal"],
    ],
    style: "normal",
    busy: false,
    reading: false,
    checked: [],
    disabled: [],
  };
  syncEditingTools(page, 7, true, workspaceMenu);
  assert.equal(action("style-0").label, "Normal");
  page.uiInspect = async () => ({
    ...(await shown()),
    workspaceMenu: { ...workspaceMenu, disabled: ["table-cell"] },
  });
  const count = requests(page).length;
  await action("table-3x2").run();
  assert.equal(requests(page).length, count);
  assert.equal(action("table-10x8").disabled, true);
  let inspect = 0;
  page.uiInspect = async () => ({
    ...(await shown()),
    workspaceMenu: {
      ...workspaceMenu,
      checked: inspect++ === 0 ? [] : ["ruler"],
    },
  });
  await action("ruler").run();
  assert.equal(action("ruler").checked, true);
  assert.equal(action("table-10x8").disabled, false);
});

test("revoking access while checking the active document cancels queued edits", async () => {
  const page = fakePage("Review.docx");
  await wordcraft.open(page, "Review.docx", "");
  wordcraft.readOnly(false);
  await settle();
  const command = action("reject-all");
  assert.equal(command.disabled, false);
  const pending = command.run();
  wordcraft.readOnly(true);
  await pending;
  await command.run();
  assert.equal(action("reject-all").disabled, true);
  assert.equal(action("export-docx").disabled, undefined);
  await action("find").run();
  assert.equal(requests(page).at(-1).action, "find");
  assert.equal(
    requests(page).some(({ action }) => action === "reject-all"),
    false,
  );
});

test("export uses the inspected page and the two Word XML codecs never write the source", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  const outputs = [];
  page.request = async (_method, { command, params, doc }) => {
    assert.equal(doc, 7);
    if (command === "document.layout") return { caret: { page: 2 } };
    outputs.push({ command, params });
    post(params.path, false);
    return {};
  };
  for (const id of [
    "export-png",
    "export-flatopc",
    "export-wordml2003",
    "export-docx",
  ])
    await action(id).run();
  assert.deepEqual(outputs, [
    { command: "file.exportPng", params: { path: "Report.png", page: 3 } },
    {
      command: "file.saveAs",
      params: { path: "Report.xml", format: "flatopc", copy: true },
    },
    {
      command: "file.saveAs",
      params: { path: "Report.xml", format: "wordml2003", copy: true },
    },
    {
      command: "file.saveAs",
      params: { path: "Report copy.docx", copy: true },
    },
  ]);
});

test("inline reading preserves UTF-8 run positions and refuses incomplete or hidden content", () => {
  const text = "서울🍂 June";
  assert.deepEqual(
    segments(text, [{ start: 11, end: 15, props: { bold: true } }]),
    [{ text: "서울🍂 " }, { text: "June", bold: true }],
  );
  assert.equal(
    segments(text, [{ start: 0, end: 6, props: { hidden: true } }]),
    null,
  );
  assert.equal(segments(text, [{ start: 0, end: 16, props: {} }]), null);
  assert.equal(
    readingView({
      trackChanges: true,
      blocks: [{ type: "paragraph", style: "Normal", text }],
    }),
    undefined,
  );
  assert.equal(
    readingView({
      trackChanges: false,
      blocks: [{ type: "paragraph", style: "Normal", text, objects: [{}] }],
    }),
    undefined,
  );
});

test("preview unregisters commands, reads real content and sends no editing requests", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  const previous = action("track");
  wordcraft.readOnly(false);
  await settle();
  const saved = globalThis.document;
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.style = {};
      this.children = [];
    }
    append(child) {
      this.children.push(child);
    }
    set textContent(value) {
      this.text = value;
    }
    get textContent() {
      return (
        this.text ?? this.children.map((item) => item.textContent).join("")
      );
    }
  }
  try {
    globalThis.document = { createElement: (tag) => new Element(tag) };
    await wordcraft.ready(page, { preview: true });
    await wordcraft.open(page, "Report.docx", "");
    await previous.run();
    assert.deepEqual(fileActions(), []);
    page.request = async (_method, { command, doc }) => {
      assert.equal(command, "document.inspect");
      assert.equal(doc, 7);
      return {
        trackChanges: false,
        blocks: [
          { type: "paragraph", style: "Title", text: "서울 캠페인 June" },
          { type: "paragraph", style: "Normal", text: "<img src=foo>" },
        ],
      };
    };
    const output = await wordcraft.preview({
      name: "Report.docx",
      signal: new AbortController().signal,
      engine: async () => page,
    });
    assert.deepEqual(
      output.children.map((item) => item.tag),
      ["h1", "p"],
    );
    assert.equal(output.textContent, "서울 캠페인 June<img src=foo>");
    assert.equal(
      requests(page).some(({ action }) => action === "track"),
      false,
    );
  } finally {
    globalThis.document = saved;
    wordcraft.query({ preview: false });
  }
});

test("the expanded native tools replace the compact menus until Close tools", async () => {
  const page = fakePage("Campaign.docx");
  const execute = page.execute;
  page.execute = async (command, params) => {
    if (
      command === "ui.workSystem" &&
      ["insert-tools", "review-tools", "tools"].includes(params.action)
    )
      return { expanded: true };
    return execute(command, params);
  };
  await wordcraft.open(page, "Campaign.docx", "");
  wordcraft.readOnly(false);
  await settle();
  for (const id of ["insert-tools", "review-tools", "tools"]) {
    assert.ok(action(id));
    await action(id).run();
    assert.deepEqual(
      fileActions()
        .filter((item) => item.placement === "toolbar")
        .map((item) => item.id),
      ["undo", "redo"],
    );
    assert.equal(action("tools"), undefined);
    assert.ok(action("export-pdf"));
    assert.ok(action("find"));
    syncEditingTools(page, 6, true);
    assert.equal(action("tools"), undefined);
    syncEditingTools(page, 7, true);
    assert.ok(action("table"));
    assert.ok(action("font"));
    assert.ok(action("track"));
  }
  syncEditingTools(page, 7, false);
  assert.equal(action("table"), undefined);
  wordcraft.readOnly(true);
  assert.equal(action("table").disabled, true);
  assert.equal(action("find").disabled, false);
});

test("Docs creates one native, empty, author-free DOCX with the preferred handler", async () => {
  const manifest = JSON.parse(
    readFileSync(new URL("plugin.json", import.meta.url)),
  );
  const pkg = JSON.parse(
    readFileSync(new URL("package.json", import.meta.url)),
  );
  assert.equal(pkg.version, manifest.version);
  const types = manifest.extensions["work-system"].fileTypes;
  const starters = types.filter((t) => t.template || t.preferred);
  assert.deepEqual(starters, [
    {
      name: "Docs document",
      template: "templates/Blank.docx",
      preferred: true,
      kind: "file",
      extension: "docx",
      icon: "assets/icon.svg",
    },
  ]);
  const { openOpc } = await import("../craft-kit/opc.ts");
  const seed = readFileSync(new URL(starters[0].template, import.meta.url));
  const doc = await openOpc(seed);
  assert.match(
    await doc.text("[Content_Types].xml"),
    /PartName="\/word\/document.xml" ContentType="application\/vnd.openxmlformats-officedocument.wordprocessingml.document.main\+xml"/,
  );
  assert.match(
    await doc.text("_rels/.rels"),
    /\/officeDocument" Target="word\/document.xml"/,
  );
  assert.match(
    await doc.text("word/document.xml"),
    /<w:body><w:p><\/w:p><w:sectPr>/,
  );
  assert.match(await doc.text("word/styles.xml"), /w:styleId="Normal"/);
  assert.deepEqual([...doc.names].sort(), [
    "[Content_Types].xml",
    "_rels/.rels",
    "docProps/app.xml",
    "docProps/core.xml",
    "word/_rels/document.xml.rels",
    "word/document.xml",
    "word/fontTable.xml",
    "word/settings.xml",
    "word/styles.xml",
    "word/theme/theme1.xml",
  ]);
  for (const path of doc.names) {
    assert.match(path, /\.(xml|rels)$/);
    assert.doesNotMatch(
      await doc.text(path),
      /lastModifiedBy|dc:creator|TargetMode="External"|vbaProject|w:author|<w:t[ >]|<dcterms:(modified|created)/i,
    );
  }
});

test("Word projection never reaches Save, Save As or the host output queue", async () => {
  const { initialWordBytes } = await import("./outputs.ts");
  const before = lastExport();
  const sent = kitSaw.length;
  const page = {
    async request(method, { command, doc, params }) {
      assert.equal(method, "engine.execute");
      assert.equal(command, "file.saveAs");
      assert.equal(doc, 7);
      assert.equal(params.copy, true);
      assert.match(params.path, /\.docx$/);
      post(params.path, false);
      return { downloaded: params.path, bytes: 4 };
    },
  };
  const bytes = await initialWordBytes(page, 7, "draft.docx");
  assert.equal(bytes.length, 4);
  assert.equal(kitSaw.length, sent);
  assert.equal(lastExport(), before);
  await assert.rejects(
    initialWordBytes({ request: async () => ({}) }, 7, "draft.docx"),
  );
});

test("Word rejects an unverified source and a stale capture, leaving ODT independent", async () => {
  const { screen } = await import("./screen.ts");
  const page = fakePage("Draft.docx");
  await wordcraft.open(page, "Draft.docx", "UEs=");
  assert.equal(wordcraft.canSaveOpened("Draft.docx"), false);
  const bytes = new Uint8Array([1, 2]);
  await assert.rejects(wordcraft.transformSave(page, "Draft.docx", bytes));
  screen.writeWord = async () => new Uint8Array([3, 4]);
  assert.equal(wordcraft.canSaveOpened("Draft.docx"), true);
  assert.equal(wordcraft.canSaveOpened("Other.docx"), false);
  await assert.rejects(
    wordcraft.transformSave(fakePage("Draft.docx"), "Draft.docx", bytes),
  );
  assert.deepEqual(
    await wordcraft.transformSave(page, "Draft.docx", bytes),
    new Uint8Array([3, 4]),
  );
  const stale = wordcraft.transformSave(page, "Draft.docx", bytes);
  screen.writeWord = undefined;
  await assert.rejects(stale, /changed/);
  assert.equal(await wordcraft.transformSave(page, "Notes.odt", bytes), bytes);
});

test("Word package relationships resolve within their owning package only", async () => {
  const { resolvePart, wordExtension } = await import("./word-package.ts");
  for (const suffix of ["docx", "docm", "dotx", "dotm"])
    assert.equal(wordExtension(`A.${suffix.toUpperCase()}`), suffix);
  assert.equal(wordExtension("notes.rtf"), undefined);
  assert.equal(
    resolvePart("word/document.xml", "../customXml/item1.xml"),
    "customXml/item1.xml",
  );
  assert.equal(
    resolvePart("word/document.xml", "/word/styles.xml"),
    "word/styles.xml",
  );
  for (const target of [
    "../../extra",
    "https://example.invalid",
    "//server/link",
    "%2e%2e/other",
    "\\temp",
    "a#b",
    "a?b",
  ])
    assert.throws(() => resolvePart("word/document.xml", target));
});

test("merged Word runs retain boundaries on insertions, deletions and Unicode edits", async () => {
  const { editFragments } = await import("./word-xml.ts");
  const edit = (runs, text) => editFragments(runs, runs.join(""), text);
  assert.deepEqual(edit(["Se", "oul"], "Visit Seoul"), ["Visit Se", "oul"]);
  assert.deepEqual(edit(["Q1", " · ", "Draft"], "Q1 · Final"), [
    "Q1",
    " · ",
    "Final",
  ]);
  assert.deepEqual(edit(["a", "bc", "d"], "ad"), ["a", "", "d"]);
  assert.deepEqual(edit(["서울", "🚀"], "서울🚂!"), ["서울", "🚂!"]);
  assert.deepEqual(edit(["a", "b"], "ab!"), ["a", "b!"]);
  assert.deepEqual(edit(["a", "b"], "a&b"), ["a", "&b"]);
  assert.throws(() => editFragments(["q", "a"], "not the source", "b"));
});
