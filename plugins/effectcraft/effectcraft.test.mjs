import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { effectcraft, formats, workspace } from "./effectcraft.ts";
import { importCommand, importDocument } from "./formats.ts";

import { verifyRoundTrip } from "./preserve.ts";
import { bindFiles, checkOpen, checkSource, observe } from "./project.ts";

const bytes = (s) => new TextEncoder().encode(s);
const doc = {
  activeComp: 1,
  items: [
    { type: "Composition", id: 1, name: "Main", layers: 1, missing: false },
  ],
  selectedLayers: [4],
  bitDepth: "8 bpc",
  time: 1.25,
  dirty: false,
  path: "/Main.ecproj",
  undo: [],
};
const layer = {
  id: 4,
  name: "Ink",
  type: "Solid",
  in: 0,
  out: 3,
  blendMode: "Normal",
};
const comp = {
  id: 1,
  name: "Main",
  width: 320,
  height: 180,
  frameRate: 24,
  duration: 3,
  workArea: [0, 3],
  layers: [layer],
};
const metadata = { path: doc.path, savedBy: "0.26.0", repaired: [] };
function fixture() {
  const commands = [];
  const summary = structuredClone(doc);
  const composition = structuredClone(comp);
  const page = {
    docInspect: async () => summary,
    uiInspect: async () => ({ dialog: null, keyboardFocus: null }),
    execute: async (command, params) => {
      commands.push([command, params]);
      if (command === "comp.info") return composition;
      if (command === "file.open") return metadata;
      if (command === "edit.history.list")
        return { states: [{ id: `s${summary.undo.length}`, current: true }] };
    },
  };
  return { commands, summary, composition, page };
}

test("manifest routes native projects and read-only imports to File and Preview", async () => {
  const json = JSON.parse(
    await readFile(new URL("./plugin.json", import.meta.url), "utf8"),
  );
  const ws = json.extensions["work-system"];
  assert.equal(json.name, effectcraft.id);
  assert.equal(json.version, "0.1.0");
  assert.deepEqual(
    ws.fileTypes.map((t) => t.extension),
    Object.keys(formats),
  );
  assert.deepEqual(
    ws.screens.map((t) => t.type),
    ["file", "preview", "global"],
  );
  for (const screen of ws.screens.slice(0, 2)) {
    assert.deepEqual(screen.extensions, Object.keys(formats));
    assert.equal(screen.resource, "file.html");
    for (const ext of screen.extensions)
      assert.equal(
        formats[ext].save,
        ["ecproj", "ecprojx"].includes(ext) ? "app" : undefined,
      );
  }
  assert.match(
    effectcraft.query({ preview: true }),
    /empty&lang=en&storage=memory&noworkers&nosw/,
  );
});

test("repair, version, path, encoding and file-type hazards fail closed", () => {
  checkOpen(metadata, doc.path);
  checkSource("项目.ECPROJ", bytes('{"schema":2}'));
  checkSource("Main.ecprojx", bytes('<EffectCraftProject encoding="json">'));
  assert.throws(() => checkSource("../Main.ecproj", bytes("{}")));
  assert.throws(() => checkSource("Main.ecprojx", bytes("{}")));
  assert.throws(() => checkSource("Main.ecproj", bytes("<?xml ")));
  assert.throws(() => checkSource("Main.aep", bytes("{}")));
  assert.throws(() => checkOpen(metadata, "/Other.ecproj"));
  assert.throws(
    () => checkOpen({ ...metadata, repaired: ["size"] }, doc.path),
    /repair/,
  );
  for (const savedBy of ["0.26.1", "0.27.0", "1.0.0", "unknown"]) {
    assert.throws(
      () => checkOpen({ ...metadata, savedBy }, doc.path),
      /compatible/,
    );
  }
});

test("composition/time/layer anchors survive rename and expire on deletion or truncation", async () => {
  const { page, composition, summary, commands } = fixture();
  const place = await effectcraft.selection(page);
  assert.deepEqual(place.data, { comp: 1, layers: [4], time: 1.25 });
  assert.match(place.label, /Ink/);
  composition.layers[0].name = "Blue";
  commands.length = 0;
  await effectcraft.reveal(page, place.data);
  assert.deepEqual(commands.slice(1), [
    ["comp.open", { comp: 1 }],
    ["time.set", { time: 1.25 }],
    ["layer.select", { layers: [4] }],
  ]);
  commands.length = 0;
  assert.deepEqual(
    await effectcraft.missing(page, [
      place.data,
      { ...place.data, time: 4 },
      { ...place.data, layers: [6] },
      { comp: "bad" },
    ]),
    [false, true, true, true],
  );
  assert.equal(commands.length, 1);
  composition.layers = [];
  assert.deepEqual(await effectcraft.missing(page, [place.data]), [true]);
  summary.items = [];
  summary.activeComp = null;
  assert.equal(await effectcraft.selection(page), null);
  assert.deepEqual(await effectcraft.missing(page, [place.data]), [true]);
});

test("bounded context prioritizes selected layers and omits paths and media", async () => {
  const { page, composition, summary } = fixture();
  const long = "🎞".repeat(8000);
  composition.name = long;
  composition.layers = Array.from({ length: 200 }, (_, n) => ({
    ...layer,
    id: n + 1,
    name: long,
    source: "/private/clip.mov",
  }));
  summary.selectedLayers = [200];
  summary.items.push({
    ...summary.items[0],
    id: 400,
    type: "Footage",
    missing: true,
    name: "Offline",
  });
  const place = await effectcraft.selection(page);
  assert.ok(place.label.length <= 200);
  assert.ok(bytes(JSON.stringify(place.data)).length < 4096);
  const result = await effectcraft.context(page, long);
  assert.equal(result.structured.layers.length, 16);
  assert.equal(result.structured.layers[0].id, 200);
  assert.equal(result.structured.missingCount, 1);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.ok(bytes(JSON.stringify(result)).length < 12000);
});

test("host owns project shortcuts while media import and timeline navigation remain available", async () => {
  const commands = async () => [
    { id: "file.newProject", shortcut: "Cmd+Alt+N" },
    { id: "file.save", shortcut: "Cmd+S" },
    { id: "file.import", shortcut: "Cmd+I" },
    { id: "file.projectSettings", shortcut: null },
  ];
  assert.deepEqual(await effectcraft.fileShortcuts({ commands }), [
    "Cmd+Alt+N",
    "Cmd+S",
  ]);
  assert.equal(effectcraft.editsOnKey({ key: " " }), false);
  assert.equal(effectcraft.editsOnKey({ key: "PageDown" }), false);
  assert.equal(effectcraft.editsOnKey({ key: "ArrowDown" }), true);
  assert.equal(effectcraft.editsOnKey({ key: "d", metaKey: true }), true);
});

test("a save uses only bytes from the same verified virtual path and acknowledges dirty after capture", async (t) => {
  const { page, summary } = fixture();
  const canvas = new EventTarget();
  const events = [];
  const files = new Map();
  const output = bytes('{"schema":2,"items":{}}');
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  for (const name of ["save", "dirty"])
    canvas.addEventListener(`effectcraft:${name}`, (e) =>
      events.push([name, e.detail]),
    );
  let saved = { path: doc.path, bytes: output.length };
  bindFiles(
    {
      workerFile: (path, data) => files.set(path, data),
      removeStored: (path) => files.delete(path),
      readFile: (path) => files.get(path),
      saveToBrowser: async () => {
        files.set(saved.path, output);
        summary.dirty = false;
        return saved;
      },
    },
    canvas,
  );
  const execute = page.execute;
  page.execute = async (command, params) => {
    if (command !== "file.saveCopy") return execute(command, params);
    files.set(params.path, output);
    return { path: params.path, bytes: output.length };
  };
  await effectcraft.open(
    page,
    "Main.ecproj",
    btoa('{"schema":2,"unmapped":1}'),
  );
  assert.equal(effectcraft.canSaveOpened("Main.ecproj"), false);
  await assert.rejects(effectcraft.save(page), /No linked project/);
  await effectcraft.open(page, "Main.ecproj", btoa('{"schema":2}'));
  assert.equal(effectcraft.canSaveOpened("Main.ecproj"), true);
  assert.equal(effectcraft.canSaveOpened("Other.ecproj"), false);
  summary.undo.push("New Solid");
  summary.dirty = true;
  await observe(page);
  assert.deepEqual(events, [["dirty", { dirty: true }]]);
  effectcraft.readOnly(true);
  await assert.rejects(effectcraft.save(page), /No linked project/);
  effectcraft.readOnly(false);
  summary.path = "/Other.ecproj";
  await assert.rejects(
    effectcraft.context(page, "Main.ecproj"),
    /no longer active/,
  );
  await assert.rejects(effectcraft.selection(page), /no longer active/);
  await assert.rejects(effectcraft.save(page), /different project/);
  summary.path = doc.path;
  saved = { ...saved, path: "/Other.ecproj" };
  await assert.rejects(effectcraft.save(page), /another project/);
  saved = { path: doc.path, bytes: 1 };
  await assert.rejects(effectcraft.save(page), /Incomplete/);
  assert.equal(events.length, 1);
  saved.bytes = output.length;
  await effectcraft.save(page);
  assert.deepEqual(events.slice(1), [
    ["save", { name: "Main.ecproj", bytes: output.buffer }],
    ["dirty", { dirty: false }],
  ]);
  await observe(page);
  assert.equal(events.length, 3);
});

test("workspace reserves a usable viewer for narrow frames", () => {
  assert.equal(workspace(1424), "Default");
  assert.equal(workspace(890), "Small Screen");
  assert.equal(workspace(710), "Minimal");
  assert.equal(workspace(480), "Minimal");
});

test("a preflight rejects removed fields and rebased footage without changing bytes", () => {
  const input = bytes(
    '{"items":{"3":{"kind":{"path":"clip.mov","type":"Video"}}}}',
  );
  const dropped = bytes('{"items":{"3":{"kind":{"path":"clip.mov"}}}}');
  const rebased = bytes(
    '{"items":{"3":{"kind":{"path":"/clip.mov","type":"Video"}}}}',
  );
  assert.throws(() => verifyRoundTrip(input, dropped), /drop the field/);
  assert.throws(
    () => verifyRoundTrip(input, rebased),
    /change a project value/,
  );
  verifyRoundTrip(
    input,
    bytes(
      '{"savedBy":"0.26.0","items":{"3":{"kind":{"type":"Video","path":"clip.mov"}}}}',
    ),
  );
});

test("interchange sources import into a fresh project without enabling lossy conversions", async () => {
  const calls = [];
  const page = {
    execute: async (cmd, params) => {
      calls.push([cmd, params]);
      return { comp: 11 };
    },
  };
  assert.equal(importCommand("Animation.json"), undefined);
  assert.equal(importCommand("cut.prproj"), undefined);
  for (const [ext, cmd] of [
    ["aepx", "file.importAep"],
    ["aep", "file.importAep"],
    ["edl", "file.importTimeline"],
    ["lottie", "file.importLottie"],
    ["ectemplate", "essential.importTemplate"],
  ]) {
    calls.length = 0;
    const path = `/Shot.${ext}`;
    const importer = importCommand(path);
    assert.equal(importer, cmd);
    await importDocument(page, importer, path);
    assert.deepEqual(calls.slice(0, 2), [
      ["file.newProject", undefined],
      [cmd, { path }],
    ]);
    if (ext === "ectemplate")
      assert.deepEqual(calls[2], ["comp.open", { comp: 11 }]);
  }
});
