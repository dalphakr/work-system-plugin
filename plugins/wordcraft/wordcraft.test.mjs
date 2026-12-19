import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  anchorPlace,
  clip,
  editsOnKey,
  formats,
  normalizeText,
  quoteFound,
  routeSaveAs,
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

/** A page that answers like WordCraft's window.wordcraft and records the calls. */
function fakePage(path) {
  const calls = [];
  const page = {
    path,
    calls,
    async execute(command, params) {
      calls.push([command, params]);
      if (command === "file.open") return { id: 7 };
      return {};
    },
    async request(method, params) {
      calls.push([method, params]);
      return {};
    },
    async uiInspect() {
      return {
        caret: null,
        dialogs: [],
        documents: [{ id: 7, active: true, path: page.path }],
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

test("a Save As in the File tab reaches the kit as the opened file's save", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  const canvas = new EventTarget();
  routeSaveAs(canvas);
  const seen = [];
  canvas.addEventListener("wordcraft:save", (event) =>
    seen.push([event.detail.name, event.detail.saveAs]),
  );
  const post = (name, saveAs) =>
    canvas.dispatchEvent(
      new CustomEvent("wordcraft:save", {
        detail: { name, saveAs, bytes: new ArrayBuffer(4) },
      }),
    );
  post("Report.docx", false);
  post("Other name.docx", true);
  post("Report.odt", true);
  post("Report.pdf", false);
  assert.deepEqual(seen, [
    ["Report.docx", false],
    ["Report.docx", false],
    ["Report.docx", false],
    ["Report.pdf", false],
  ]);
});

test("the screen's save goes back to the opened file after a Save As", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "");
  page.calls.length = 0;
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
});

test("opening shows the file alone, off File › Home", async () => {
  const page = fakePage("Report.docx");
  await wordcraft.open(page, "Report.docx", "UEs=");
  assert.deepEqual(page.calls, [
    ["file.open", { path: "Report.docx", data: "UEs=" }],
    ["ui.backstage", { value: false }],
  ]);
});
