import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { packNative, readNative } from "./native-media.ts";
import {
  copyName,
  decode,
  encode,
  exportCopy,
  watchOutputs,
} from "./outputs.ts";
import { restorePreferences, savePreferences } from "./preferences.ts";
import {
  connectMedia,
  insertMedia,
  listMedia,
  resolveLinks,
  saveLinked,
} from "./project-media.ts";

const file = readFileSync(
  new URL("./fixtures/Linked.deckcraft", import.meta.url),
);
const item = {
  name: "Badge.png",
  kind: "file",
  path: "media/Badge.png",
  resourceUri: "ws-file://demo/media/Badge.png",
};
function media() {
  const marker = new Map(),
    reads = [],
    commands = [];
  const io = {
    resourceUri: "ws-file://demo/Report.pptx",
    remember: async (key, value) => marker.set(key, value),
    recall: async (key) => marker.get(key),
    projectFile: async (uri) => {
      reads.push(uri);
      return new File(["test bytes"], "Badge.png");
    },
  };
  const host = {
    request: async (method, args) => {
      assert.equal(method, "work-system/command");
      assert.deepEqual(args, {
        name: "customFile.list",
        input: { extension: "png", kind: "file" },
      });
      return {
        items: [
          item,
          { ...item, resourceUri: "ws-file://other/media/Badge.png" },
        ],
      };
    },
  };
  const page = {
    docInspect: async () => ({ media: [{ bytes: 0 }] }),
    execute: async (id, params) => {
      commands.push([id, params]);
      return { data: encode(file) };
    },
  };
  return { io, host, page, marker, reads, commands };
}
function setWorkspace(t, io) {
  globalThis.window = { workSystemCraft: io };
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
}
test("exports use the right encoders and do not change a presentation's path", async (t) => {
  const outputs = [],
    commands = [];
  setWorkspace(t, {
    exportFile: async (name, bytes) => {
      outputs.push([name, bytes.length]);
      return false;
    },
  });
  const page = {
    execute: async (id, params) => {
      commands.push([id, params]);
      return { png: "YQ==", data: "YWI=" };
    },
  };
  for (const ext of ["pptx", "pdf", "png", "txt"])
    assert.equal(await exportCopy(page, "Budget.PPTX", ext, 2), false);
  assert.deepEqual(outputs, [
    ["Budget copy.pptx", 2],
    ["Budget.pdf", 2],
    ["Budget - Slide 3.png", 1],
    ["Budget.txt", 2],
  ]);
  assert.deepEqual(commands, [
    ["file.saveBytes", { format: "pptx" }],
    ["file.saveBytes", { format: "pdf" }],
    ["file.render", { slide: 2, scale: 2 }],
    ["file.saveBytes", { format: "outline" }],
  ]);
  assert.equal(copyName("report.txt", "report.txt"), "report copy.txt");
});
test("only explicit separate outputs are handed off once, in slide order", async (t) => {
  const output = [];
  setWorkspace(t, {
    exportFile: async (name) => {
      output.push(name);
      return true;
    },
  });
  const page = {
    uiInspect: async () => ({
      documents: [{ path: "Book.pptx" }],
      status: "Saved Book.pptx",
    }),
  };
  const canvas = new EventTarget();
  const source = {
    name: "Book.pptx",
    path: "Book.pptx",
    writableFormat: true,
    detached: false,
  };
  watchOutputs(
    canvas,
    page,
    () => source,
    false,
    () => true,
  );
  const kit = [];
  canvas.addEventListener("deckcraft:save", (e) => kit.push(e.detail.name));
  const emit = (name, saveAs = false) =>
    canvas.dispatchEvent(
      new CustomEvent("deckcraft:save", {
        detail: { name, saveAs, bytes: new ArrayBuffer(8) },
      }),
    );
  emit("Book.pptx");
  emit("Book.pdf");
  emit("Book1.png");
  emit("Book2.png");
  emit("Book.jpg");
  emit("Book.pptx", true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(output, ["Book.pdf", "Book1.png", "Book2.png", "Book.jpg"]);
  assert.deepEqual(kit, ["Book.pptx", "Book copy.pptx"]);
  assert.equal(source.detached, false);
});
test("view preferences restore from an allowlist and do not create slide guides", async (t) => {
  const preferences = new Map();
  setWorkspace(t, {
    preferences: {
      getItem: (key) => preferences.get(key),
      setItem: (key, v) => preferences.set(key, v),
    },
  });
  const data = {
    ribbonCollapsed: true,
    notes: false,
    ruler: true,
    gridlines: true,
    smartGuides: true,
    grayscale: false,
    presenterView: true,
    showKeepCursor: false,
    view: "sorter",
    zoom: null,
  };
  savePreferences({
    ...data,
    recent: ["private"],
    guides: true,
    author: "Private",
    smartartDrafts: ["Private"],
  });
  assert.deepEqual(JSON.parse([...preferences.values()][0]), data);
  const calls = [];
  const run = async (id, args) => calls.push([id, args]);
  await restorePreferences({ execute: run, request: run });
  assert.deepEqual(calls[0], [
    "ui.set",
    { notes: false, ribbonCollapsed: true, view: "sorter", zoom: null },
  ]);
  assert(!JSON.stringify(calls).includes('"guides"'));
});
test("a desktop link needs an explicit mapping, a current listing and a new file read", async () => {
  const { io, page, host, marker, reads } = media();
  assert.deepEqual(await listMedia(host, io, "png"), [item]);
  const empty = await resolveLinks(page, host, io);
  assert.equal(empty.links.length, 1);
  assert.equal(empty.bytes, undefined);
  assert.deepEqual(reads, []);
  await connectMedia(io, empty.links[0], item);
  assert.deepEqual([...marker.values()], [{ uri: item.resourceUri }]);
  const restored = await resolveLinks(page, host, io);
  const data = await readNative(restored.bytes);
  assert.equal(
    new TextDecoder().decode(data.entries.get("media/274").data),
    "test bytes",
  );
  assert.equal(data.media[0].link, "file:///unmounted/Badge.png");
  const result = await saveLinked(
    { execute: async () => ({ data: encode(restored.bytes) }) },
    restored.links,
    "deckcraft",
    () => true,
  );
  assert.deepEqual(decode(result), new Uint8Array(file));
  assert.deepEqual(reads, [item.resourceUri, item.resourceUri]);
  io.projectFile = async () => {
    throw Error("revoked");
  };
  assert.equal((await resolveLinks(page, host, io)).bytes, undefined);
  io.resourceUri = "ws-file://other/Talk.pptx";
  await assert.rejects(connectMedia(io, empty.links[0], item));
});
test("an insert requires a current grant and the initialized document", async () => {
  const { io, page, commands } = media();
  await assert.rejects(insertMedia(page, io, item, async () => false));
  assert.deepEqual(commands, []);
  await insertMedia(page, io, item, async () => true);
  assert.deepEqual(commands, [
    ["insert.picture", { name: "Badge.png", data: btoa("test bytes") }],
  ]);
});
test("repacking engine snapshots preserves raw members and rejects a bad directory", async () => {
  assert.deepEqual(packNative(await readNative(file)), new Uint8Array(file));
  await assert.rejects(readNative(file.subarray(0, file.length - 2)));
});

test("the host picker can grant a file even when that format is absent from customFile.list", async (t) => {
  const { io, page, reads } = media();
  setWorkspace(t, io);
  const host = { request: async () => ({ items: [] }) };
  const { projectPicker } = await import("./project-media.ts");
  window.openai = {
    selectFiles: async () => [
      { fileId: item.resourceUri, fileName: item.name },
    ],
  };
  const chosen = await projectPicker(io)();
  assert.deepEqual(chosen, item);
  const { links } = await resolveLinks(page, host, io);
  await connectMedia(io, links[0], chosen);
  assert.ok((await resolveLinks(page, host, io)).bytes);
  window.openai.selectFiles = async () => [
    { fileId: "ws-file://outside/Badge.png", fileName: item.name },
  ];
  await assert.rejects(projectPicker(io)());
  window.openai.selectFiles = async () => [];
  assert.equal(await projectPicker(io)(), undefined);
  assert.deepEqual(reads, [item.resourceUri, item.resourceUri]);
});
