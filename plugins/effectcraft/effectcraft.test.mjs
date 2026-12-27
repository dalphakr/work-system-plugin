import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileActions } from "../craft-kit/menu.ts";
import { pickerFixture } from "../craft-kit/picker-fixture.mjs";
import { installActions } from "./actions.ts";
import { showComments } from "./comments.ts";
import { effectcraft, formats, previewTimes } from "./effectcraft.ts";
import { importCommand, importDocument } from "./formats.ts";
import { available, ProjectMedia, relativeUri, storedPath } from "./media.ts";
import { mediaPaths } from "./media-paths.ts";
import { createOutput, Outputs } from "./outputs.ts";

import { verifyRoundTrip } from "./preserve.ts";
import {
  bindFiles,
  checkOpen,
  checkSource,
  observe,
  readyActions,
} from "./project.ts";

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
  assert.equal(json.version, "0.5.0");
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
        ["motion", "ecproj", "ecprojx", "aep", "aepx"].includes(ext)
          ? "app"
          : undefined,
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

test("preview samples are frame-aligned, distinct and stay inside the clip", () => {
  for (const fps of [24, 29.97, 60]) {
    const sample = previewTimes(5, fps);
    assert.equal(new Set(sample).size, 6);
    assert.equal(sample[0], 0);
    assert.ok(sample.at(-1) < 5);
    for (const t of sample)
      assert.ok(Math.abs(Math.round(t * fps) - t * fps) < 1e-6);
  }
  assert.deepEqual(previewTimes(0.03, 24), []);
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

test("footage path rewriting leaves integer timestamps, comments and unrelated properties intact", () => {
  const body =
    '{"items":{"1":{"kind":{"type":"Footage","path":"../abc.png","sequence":["../abc.png","../def.png"]},"proxy":{"footage":{"path":"p.mov"}}},"2":{"kind":{"type":"Comp","path":"../abc.png","layers":[{"path":"../abc.png"}]}}},"next_id":9007199254740993,"comment":"../abc.png","render_queue":[{"path":"../abc.png"}]}';
  const encode = (p) => `/media/${p}`;
  const mapped = mediaPaths(bytes(body), encode);
  const text = new TextDecoder().decode(mapped);
  assert.match(text, /"next_id":9007199254740993/);
  const value = JSON.parse(text);
  assert.equal(value.comment, "../abc.png");
  assert.equal(value.items[1].proxy.footage.path, "/media/p.mov");
  assert.deepEqual(value.items[1].kind.sequence, [
    "/media/../abc.png",
    "/media/../def.png",
  ]);
  assert.equal(value.items[2].kind.path, "../abc.png");
  assert.equal(value.items[2].kind.layers[0].path, "../abc.png");
  assert.equal(value.render_queue[0].path, "../abc.png");
  assert.deepEqual(
    mediaPaths(mapped, (p) => p.slice(7)),
    bytes(body),
  );
});

test("only canonical files from the current project's granted list are eligible", async () => {
  const photo = {
    kind: "file",
    name: "a b.png",
    source: "local",
    path: "Art/a b.png",
    resourceUri: "ws-file://ABC/Art/a%20b.png",
    projectName: "Main",
  };
  const uri = "ws-file://ABC/Shots/Intro.ecproj";
  assert.equal(storedPath(uri, photo.resourceUri), "../Art/a b.png");
  assert.equal(relativeUri(uri, "../Art/a b.png"), photo.resourceUri);
  assert.equal(relativeUri(uri, "b.png"), "ws-file://ABC/Shots/b.png");
  for (const name of [
    "../../a.png",
    "/srv/a.png",
    "https://site/a.png",
    "file:///a.png",
    "x:bad.png",
    "../code.js",
    "../b\\file.png",
  ])
    assert.equal(relativeUri(uri, name), null);
  assert.equal(relativeUri(`${uri}?ref=21`, "a.png"), null);
  assert.throws(() => storedPath(uri, "ws-file://OTHER/Art/a.png"));
  const wrong = [
    { ...photo, resourceUri: "ws-file://OTHER/Art/a%20b.png" },
    { ...photo, resourceUri: "ws-file://ABC/Art/..%2Fprivate.png" },
    { ...photo, name: "renamed.png" },
  ];
  const listed = await available(
    { request: async () => ({ items: [...wrong, photo] }) },
    "png",
    uri,
  );
  assert.deepEqual(listed, [photo]);
});

test("restoration checks fresh grants, hydrates decoders, skips revoked media, and never remembers binary content", async () => {
  const resourceUri = "ws-file://P/Scenes/Main.ecproj";
  const row = {
    kind: "file",
    source: "remote",
    path: "Assets/Plate.png",
    name: "Plate.png",
    projectName: "P",
    resourceUri: "ws-file://P/Assets/Plate.png",
  };
  const photo = bytes("fake");
  const body = bytes(
    '{"items":{"1":{"kind":{"type":"Footage","path":"../Assets/Plate.png"}}}}',
  );
  const files = new Map(),
    calls = [];
  let revoked = false,
    saved,
    visible = true,
    reads = 0;
  const host = { request: async () => ({ items: visible ? [row] : [] }) };
  const space = {
    resourceUri,
    notice: () => {},
    projectFile: async (uri) => {
      assert.equal(uri, row.resourceUri);
      reads++;
      if (revoked) throw Error("denied");
      return new File([photo], row.name);
    },
    remember: async (_, v) => {
      saved = v;
    },
    recall: async () => saved,
  };
  const table = {
    workerFile: (path, data) => files.set(path, data),
    removeStored: (path) => files.delete(path),
  };
  const page = {
    docInspect: async () => ({
      ...doc,
      undo: calls.at(-1)?.[0] === "file.import" ? ["Import"] : [],
    }),
    execute: async (command, params) => {
      calls.push([command, params]);
      return { items: [1], errors: [] };
    },
  };
  const media = new ProjectMedia(space, host, table, page);
  await media.add(row, undefined, () => true);
  assert.deepEqual(saved, [
    { path: "../Assets/Plate.png", uri: row.resourceUri },
  ]);
  assert.equal(calls[0][1].addToComp, true);
  media.close();
  assert.equal(files.size, 0);
  const reopened = new ProjectMedia(space, host, table, page);
  calls.length = 0;
  const input = reopened.prepare(body);
  assert.equal(reads, 1);
  await reopened.hydrate(doc.path);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["file.import", "edit.undo", "edit.purgeUndo", "footage.check"],
  );
  assert.equal(calls[0][1].addToComp, undefined);
  assert.deepEqual(files.get(calls[0][1].paths[0]), photo);
  assert.deepEqual(reopened.originalPaths(input), body);
  reopened.close();
  revoked = true;
  const denied = new ProjectMedia(space, host, table, page);
  denied.prepare(body);
  await denied.hydrate(doc.path);
  assert.equal(denied.missing.size, 1);
  assert.equal(files.size, 0);
  visible = false;
  const absent = new ProjectMedia(space, host, table, page);
  absent.prepare(body);
  await absent.hydrate(doc.path);
  assert.equal(absent.missing.size, 1);
  assert.equal(reads, 3);
});

test("outputs serialize, keep cancelled bytes for retry and never rebind a project", async () => {
  const events = [],
    counts = [];
  const space = {
    resourceUri: "ws-file://P/Main.ecproj",
    exportFile: async (name, data) => {
      events.push([name, data]);
      return events.length !== 1;
    },
    notice: () => {},
  };
  const outputs = new Outputs(space, (n) => counts.push(n));
  const gif = bytes("GIF89a");
  await Promise.all([
    outputs.send("first.gif", gif),
    outputs.send("next.mov", bytes("video")),
  ]);
  assert.equal(counts.at(-1), 1);
  await outputs.retry();
  assert.deepEqual(
    events.map((e) => e[0]),
    ["first.gif", "next.mov", "first.gif"],
  );
  assert.equal(events[2][1], gif);
  assert.equal(counts.at(-1), 0);
  const source = space.resourceUri;
  space.resourceUri = "ws-file://P/New.ecproj";
  await outputs.send("later.gif", gif, source);
  assert.equal(counts.at(-1), 0);
  await outputs.retry();
  assert.equal(events.length, 3);
  space.resourceUri = source;
  outputs.refresh();
  assert.equal(counts.at(-1), 1);
  await outputs.retry();
  assert.deepEqual(events[3], ["later.gif", gif]);
  const calls = [];
  const page = {
    execute: async (...args) => {
      calls.push(args);
      if (args[0] === "renderQueue.list")
        return {
          items: [
            {
              outputPath: "/previous/Main.mp4",
              extraOutputs: [{ outputPath: "/Main_2.MP4" }],
            },
          ],
        };
    },
    request: async (...args) => calls.push(args),
    docInspect: async () => ({ activeComp: 1, time: 0 }),
  };
  await createOutput(page, outputs, "Main.ecprojx", "copy");
  await createOutput(page, outputs, "Main.ecprojx", "hevc");
  assert.deepEqual(calls, [
    ["file.saveCopy", { path: "/Main copy.ecprojx" }],
    ["renderQueue.list"],
    ["renderQueue.add", { comp: 1, format: "hevc", output: "/Main_3.mp4" }],
    ["ui.panel.show", { panel: "Render Queue" }],
  ]);
});

test("the file menu dispatches only enabled native commands on the current editable project", async () => {
  const { page, summary } = fixture();
  const source = {
    path: doc.path,
    uri: "ws-file://project/Main.ecproj",
    imported: false,
    media: {},
  };
  let current = source,
    editable = true;
  const calls = [],
    errors = [];
  page.request = async (method, params) => calls.push([method, params]);
  const space = {
    resourceUri: source.uri,
    notice: (message) => errors.push(message),
  };
  const menu = installActions(page, space, {
    source: () => current,
    editable: () => editable,
    host: {},
  });
  const item = (id) => fileActions().find((a) => a.id === id);
  try {
    menu.selection(true, false, false);
    const all = fileActions();
    assert.equal(new Set(all.map((a) => a.id)).size, all.length);
    assert.deepEqual(
      [
        ...new Set(
          all
            .filter((a) => a.placement === "toolbar")
            .map((a) => a.menu ?? a.label),
        ),
      ],
      ["Import", "New layer", "Render queue"],
    );
    assert.deepEqual(
      [
        item("project-media").icon,
        item("new-text").menuIcon,
        item("queue-show").menuIcon,
      ],
      ["import", "squarePlus", "listVideo"],
    );
    assert.equal(item("anim-expression").icon, "braces");
    for (const group of ["New layer", "Render queue"]) {
      const rows = all.filter((row) => row.menu === group);
      assert.ok(rows.every((row) => row.icon));
      assert.equal(new Set(rows.map((row) => row.icon)).size, rows.length);
    }
    assert.equal(item("timeline-options").icon, "settings2");
    assert.equal(item("effects-add").disabled, true);
    assert.equal(item("layer-parent").disabled, true);
    await item("layer-parent").run();
    assert.deepEqual(calls, []);
    menu.selection(true, true, true);
    await item("new-text").run();
    await item("layer-parent").run();
    await item("queue-show").run();
    await item("timeline-options").run();
    await item("effects-add").run();
    await item("commands").run();
    assert.deepEqual(calls, [
      ["ui.workSystem", { action: "layer.newText", path: doc.path }],
      ["ui.workSystem", { surface: "Parent to", path: doc.path }],
      ["ui.workSystem", { panel: "Render Queue", path: doc.path }],
      ["ui.workSystem", { surface: "Timeline options", path: doc.path }],
      ["ui.workSystem", { surface: "Effects", path: doc.path }],
      ["ui.workSystem", { surface: "Commands", path: doc.path }],
    ]);
    const action = item("layer-split");
    summary.path = "/Other.ecproj";
    await action.run();
    assert.match(errors[0], /linked project/);
    summary.path = doc.path;
    editable = false;
    await action.run();
    menu.refresh();
    assert.equal(item("new-text"), undefined);
    assert.equal(item("commands"), undefined);
    assert.equal(item("timeline-options"), undefined);
    assert.equal(item("effects-add"), undefined);
    assert.equal(item("hevc"), undefined);
    assert.equal(item("png").group, "export");
    editable = true;
    current = { ...source };
    await action.run();
    assert.equal(calls.length, 6);
    space.resourceUri = `${source.uri}?ref=version`;
    menu.refresh();
    assert.deepEqual(fileActions(), []);
  } finally {
    current = undefined;
    menu.refresh();
  }
});

test("attachment image previews avoid the engine and printing renders only the linked playhead frame", async () => {
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const preview = await effectcraft.preview({
    name: "Plate.png",
    bytes: png,
    engine: () => assert.fail("preview requested an extra resource"),
    signal: new AbortController().signal,
  });
  assert.equal(preview, png);
  const { page } = fixture();
  const requests = [];
  page.request = async (...args) => {
    requests.push(args);
    return { png: btoa(String.fromCharCode(...png)) };
  };
  assert.deepEqual(await effectcraft.print(page, "Main.ecproj"), png);
  assert.deepEqual(requests, [
    ["render.frame", { comp: 1, time: doc.time, base64: true }],
  ]);
  await assert.rejects(effectcraft.print(page, "Other.ecproj"), /linked/);
  assert.equal(requests.length, 1);
});

function rulerFixture() {
  class Element {
    style = {};
    children = [];
    isConnected = true;
    addEventListener(event, handler) {
      assert.equal(event, "click");
      this.click = handler;
    }
    append(child) {
      this.children.push(child);
    }
    contains(child) {
      return this.children.includes(child);
    }
    replaceChildren() {
      this.children = [];
    }
    remove() {
      this.isConnected = false;
    }
    setAttribute(name, value) {
      this[name] = value;
    }
    getBoundingClientRect() {
      return { left: 154, top: 287, right: 174, bottom: 307 };
    }
  }
  const canvas = new EventTarget();
  canvas.ownerDocument = {
    createElement: () => new Element(),
    createElementNS: () => new Element(),
    hidden: false,
  };
  canvas.after = (layer) => {
    canvas.layer = layer;
  };
  const watches = [];
  const watch = (...args) => watches.push(args);
  const requests = [];
  const open = async (...args) => requests.push(args);
  const click = (button, overrides = {}) =>
    button.click({
      isTrusted: true,
      clientX: 162,
      clientY: 295,
      detail: 1,
      button: 0,
      preventDefault() {},
      stopPropagation() {},
      ...overrides,
    });
  const data = { comp: 1, time: 2.5, layers: [4] };
  const places = [
    { id: "one", data, author: "Ada" },
    { id: "two", data: { ...data, layers: [] }, author: "" },
  ];
  const frame = [
    [0, 0.25, 0.75, "2:12"],
    [1, 0.25, 0.75, "2:12"],
  ];
  return { canvas, watches, watch, requests, open, click, places, frame };
}

test("only engine-projected ruler points get click targets and coincident threads share a bubble", () => {
  const { canvas, watches, watch, requests, open, click, places, frame } =
    rulerFixture();
  const clear = showComments(
    canvas,
    watch,
    doc.path,
    [{ id: "unrelated", data: { row: 1 }, author: "" }, ...places],
    open,
    () => true,
  );
  const [points, path, draw] = watches[0];
  assert.deepEqual(points, [
    [1, 2.5, [4]],
    [1, 2.5, []],
  ]);
  assert.equal(path, doc.path);
  const layer = canvas.layer;
  assert.equal(layer.children.length, 0);
  for (const invalid of [
    [],
    [[3, 0.3, 0.5, "2:12"]],
    [[0, -0.1, 0.5, "2:12"]],
    [[0, 0.4, 1.01, "2:12"]],
  ]) {
    draw(invalid);
    assert.equal(layer.children.length, 0);
  }
  draw([...frame, frame[0]]);
  assert.equal(layer.children.length, 1);
  const button = layer.children[0];
  assert.equal(button.title, "2 comments at 2:12");
  assert.deepEqual(button.style, { left: "25%", top: "75%" });
  for (const event of [
    { isTrusted: false },
    { detail: 0 },
    { button: 2 },
    { clientY: 40 },
  ])
    click(button, event);
  canvas.ownerDocument.hidden = true;
  click(button);
  canvas.ownerDocument.hidden = false;
  assert.equal(requests.length, 0);
  click(button);
  assert.deepEqual(requests, [[["one", "two"], 162, 295]]);
  draw([[1, 0.125, 0.75, "2:12"]]);
  assert.equal(layer.children[0].style.left, "12.5%");
  click(button);
  draw([]);
  assert.equal(layer.children.length, 0);
  assert.equal(requests.length, 1);
  clear();
  draw(frame);
  assert.equal(layer.children.length, 0);
  assert.equal(layer.isConnected, false);
  assert.deepEqual(watches[1], [[]]);
});

test("clearing access, replacing the file and entering preview retire the previous comment callback", async (t) => {
  const { canvas, watches, watch, requests, open, click, places, frame } =
    rulerFixture();
  const { page } = fixture();
  globalThis.window = new EventTarget();
  const space = { resourceUri: "ws-file://example/a/Main.ecproj" };
  window.workSystemCraft = space;
  t.after(() => {
    delete window.workSystemCraft;
    readyActions(page, false);
    Reflect.deleteProperty(globalThis, "window");
  });
  bindFiles(
    { workerFile() {}, removeStored() {}, watchTimeline: watch },
    canvas,
  );
  const load = () =>
    effectcraft.open(page, "Main.ecproj", btoa('{"schema":2}'));
  await load();
  effectcraft.comments(page, [], open);
  effectcraft.comments(fixture().page, places, open);
  assert.equal(watches.length, 0);
  const show = () => {
    effectcraft.comments(page, places, open);
    const draw = watches.at(-1)[2];
    draw(frame);
    return canvas.layer.children[0];
  };
  const first = show();
  effectcraft.comments(page, [], open);
  click(first);
  assert.equal(canvas.layer.isConnected, false);
  const second = show();
  space.resourceUri = "ws-file://example/b/Main.ecproj";
  click(second);
  await load();
  click(second);
  const third = show();
  click(third);
  assert.equal(requests.length, 1);
  readyActions(page, true);
  click(third);
  const count = watches.length;
  effectcraft.comments(page, places, open);
  assert.equal(watches.length, count);
  assert.equal(requests.length, 1);
  assert.equal(canvas.layer.isConnected, false);
});

test("a rejected comment open drops only its own ruler subscription", async () => {
  const { canvas, watches, watch, click, places, frame, open } = rulerFixture();
  const rejected = async () => {
    throw Error("No longer available");
  };
  const subscribe = (fn) => {
    const clear = showComments(canvas, watch, doc.path, places, fn, () => true);
    watches.at(-1)[2](frame);
    return clear;
  };
  const first = subscribe(rejected);
  click(canvas.layer.children[0]);
  first();
  const second = subscribe(open);
  await Promise.resolve();
  assert.equal(canvas.layer.isConnected, true);
  assert.equal(watches.length, 3);
  second();
  subscribe(rejected);
  click(canvas.layer.children[0]);
  await Promise.resolve();
  assert.equal(canvas.layer.isConnected, false);
  assert.deepEqual(watches.at(-1), [[]]);
});

test("Import and Relink mark only the source file, never the footage destination", async (t) => {
  const { host, open } = pickerFixture(t);
  const { page, summary } = fixture();
  summary.items.push({ type: "Video", id: 42, name: "Plate" });
  const uri = "ws-file://demo/Main.motion";
  const source = { path: doc.path, uri, media: {}, imported: false };
  const space = { resourceUri: uri, notice: assert.fail };
  const menu = installActions(page, space, {
    source: () => source,
    editable: () => true,
    host,
  });
  t.after(() => {
    space.resourceUri = undefined;
    menu.refresh();
  });
  menu.selection(true, false, true);
  const { target, confirm } = await open("project-media", "Add media");
  assert.deepEqual(target.dataset, {});
  target.value = "42";
  target.onchange();
  assert.equal(confirm.textContent, "Replace footage");
  assert.equal(confirm.dataset.workSystemConfirmFile, "");
  const relink = await open("relink", "Replace footage");
  assert.deepEqual(relink.target.dataset, {});
  assert.deepEqual(relink.target.options[0].dataset, {});
});
