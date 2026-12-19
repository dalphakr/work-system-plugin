import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { filmcraft } from "./filmcraft.ts";
import { savedProject } from "./project.ts";

const ticks = 254016000000;
function example() {
  const clip = {
    clip: 17,
    item: 8,
    name: "Bars and Tone",
    start: ticks,
    end: 3 * ticks,
    startFrame: 24,
    endFrame: 72,
  };
  const seq = {
    id: 15,
    name: "Opener",
    duration: 3 * ticks,
    durationFrames: 72,
    settings: { width: 1920, height: 1080, frame_rate: { num: 24, den: 1 } },
    selection: [17],
    transitionSelection: [],
    playhead: 2 * ticks,
    video: [
      {
        name: "Video 1",
        items: [clip],
        transitions: [{ id: 9, start: ticks }],
      },
    ],
    audio: [],
    markers: [{ name: "Check sound", start: ticks }],
  };
  const doc = {
    name: "Short",
    activeSequence: 15,
    path: "/projects/Short.fcproj",
    dirty: false,
    revision: 2,
    root: {
      children: [
        { children: [{ item: 15, name: "Opener", type: "Sequence" }] },
      ],
    },
  };
  const calls = [];
  const page = {
    docInspect: async () => doc,
    request: async (id, p) => calls.push([id, p]),
    execute: async (id, p) => {
      calls.push([id, p]);
      if (id === "sequence.inspect") {
        assert.equal(p.item, seq.id);
        return seq;
      }
    },
  };
  return { clip, seq, doc, calls, page };
}

test("the File and Preview screens accept the same native project extension as the adapter", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("./plugin.json", import.meta.url), "utf8"),
  );
  const { fileTypes, screens } = pkg.extensions["work-system"];
  assert.equal(pkg.name, filmcraft.id);
  assert.deepEqual(
    fileTypes.map((t) => t.extension),
    Object.keys(filmcraft.formats),
  );
  for (const type of ["preview", "file"]) {
    assert.deepEqual(screens.find((s) => s.type === type).extensions, [
      "fcproj",
    ]);
  }
  assert.equal(filmcraft.formats.fcproj.save, "app");
  assert.ok(screens.some((s) => s.type === "global"));
  await assert.rejects(filmcraft.encode({}, "mp4"));
});

test("clip comments follow moves and never send an empty transitions argument", async () => {
  const { page, clip, calls, seq } = example();
  const place = await filmcraft.selection(page);
  assert.match(place.label, /Opener · 1.000s · Bars and Tone/);
  clip.start = 2 * ticks;
  await filmcraft.reveal(page, place.data);
  assert.deepEqual(calls.find(([id]) => id === "playhead.set")[1], {
    time: 2 * ticks,
  });
  assert.deepEqual(calls.find(([id]) => id === "timeline.select")[1], {
    clips: [17],
    linked: false,
  });
  seq.video[0].items = [];
  assert.deepEqual(await filmcraft.missing(page, [place.data]), [true]);
});

test("transition and playhead comments expire on removal, shortening and missing sequences", async () => {
  const { page, seq, calls } = example();
  seq.selection = [];
  seq.transitionSelection = [9];
  const transition = await filmcraft.selection(page);
  await filmcraft.reveal(page, transition.data);
  assert.deepEqual(calls.find(([id]) => id === "timeline.select")[1], {
    transitions: [9],
  });
  seq.transitionSelection = [];
  const head = await filmcraft.selection(page);
  const places = [
    transition.data,
    head.data,
    { ...head.data, sequence: 77 },
    {},
  ];
  assert.deepEqual(await filmcraft.missing(page, places), [
    false,
    false,
    true,
    true,
  ]);
  seq.video[0].transitions = [];
  seq.duration = ticks;
  assert.deepEqual(await filmcraft.missing(page, places), [
    true,
    true,
    true,
    true,
  ]);
});

test("context and anchors stay bounded on a dense timeline and handle a closed sequence", async () => {
  const { page, seq, doc, clip } = example();
  seq.video[0].items = Array.from({ length: 300 }, (_, i) => ({
    ...clip,
    clip: i,
    name: "film".repeat(500),
  }));
  seq.selection = seq.video[0].items.map((c) => c.clip);
  const selected = await filmcraft.selection(page);
  assert.ok(Buffer.byteLength(JSON.stringify(selected.data)) <= 4096);
  assert.ok(selected.label.length <= 200);
  const { structured } = await filmcraft.context(page, "Short.fcproj");
  assert.equal(structured.sequence.clips.length, 20);
  assert.equal(structured.sequence.playheadTicks, 2 * ticks);
  assert.equal(structured.sequence.markers[0].name, "Check sound");
  assert.ok(!JSON.stringify(structured).includes(doc.path));
  doc.activeSequence = null;
  assert.equal(await filmcraft.selection(page), null);
  assert.equal(
    (await filmcraft.context(page, "Short.fcproj")).structured.itemCount,
    1,
  );
});

test("a relink only discards the obsolete fallback, preserving exact engine ticks", () => {
  function item(path) {
    return {
      kind: {
        Media: {
          media: { File: { path } },
          proxy: { File: { path: "proxy.mov" } },
        },
      },
    };
  }
  const before = {
    items: { 8: item("old.mov"), 9: item("gone.mov") },
    saved_media_paths: {
      8: { media: "/old.mov", proxy: "/proxy.mov" },
      9: { media: "/gone.mov" },
    },
  };
  const project = { items: { 8: item("changed.mov") }, time: 0 };
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      format: "filmcraft.project",
      schema_version: 19,
      project,
    }).replace('"time":0', '"time":9007199254740993'),
  ).buffer;
  const restored = new TextDecoder().decode(savedProject(bytes, before));
  assert.ok(restored.includes("9007199254740993"));
  assert.deepEqual(JSON.parse(restored).project.saved_media_paths, {
    8: { proxy: "/proxy.mov" },
  });
  assert.throws(() =>
    savedProject(new TextEncoder().encode('{"format":"copy"}').buffer, before),
  );
});

test("a same-name copy, foreign active project or changed path never becomes a source write", async (t) => {
  const { page, doc } = example();
  const canvas = Object.assign(new EventTarget(), { dataset: {} });
  const writes = [];
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      format: "filmcraft.project",
      schema_version: 19,
      project: { items: {} },
    }),
  );
  globalThis.document = { getElementById: () => canvas };
  globalThis.window = {
    filmcraft: {
      openProject: async (file) => {
        doc.path = `/projects/${file.name}`;
        return { path: doc.path, schemaVersion: 19, migrated: false };
      },
      readFile: async () => bytes,
    },
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  await filmcraft.ready(page, { preview: false });
  canvas.addEventListener("filmcraft:save", (e) => writes.push(e.detail));
  const blob = Buffer.from(bytes).toString("base64");
  await filmcraft.open(page, "Short.fcproj", blob);
  const path = doc.path;
  canvas.dispatchEvent(
    new CustomEvent("filmcraft:save", {
      detail: { name: "Short.fcproj", bytes: bytes.buffer, saveAs: false },
    }),
  );
  doc.path = "/projects/Short.fcproj";
  await assert.rejects(filmcraft.save(page), /active project changed/);
  doc.path = path;
  page.execute = async () => ({
    path: "/exports/Short.fcproj",
    bytes: bytes.length,
  });
  await assert.rejects(filmcraft.save(page), /different file/);
  assert.equal(writes.length, 0);
  page.execute = async () => ({ path, bytes: bytes.length });
  await filmcraft.save(page);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, "Short.fcproj");
  assert.deepEqual(new Uint8Array(writes[0].bytes), bytes);
  await assert.rejects(filmcraft.open(page, "Short.mov", blob));
});

test("host owns project shortcuts while the editor keeps bin and media commands", async () => {
  const page = {
    commands: async () => [
      { id: "file.open", shortcuts: ["Cmd+O"] },
      { id: "file.save", shortcuts: ["Cmd+S"] },
      { id: "file.newBin", shortcuts: ["Cmd+B"] },
      { id: "file.import", shortcuts: ["Cmd+I"] },
    ],
  };
  assert.deepEqual(await filmcraft.fileShortcuts(page), ["Cmd+O", "Cmd+S"]);
  assert.equal(filmcraft.editsOnKey({ key: " " }), false);
  assert.equal(filmcraft.editsOnKey({ key: "Delete" }), true);
});
