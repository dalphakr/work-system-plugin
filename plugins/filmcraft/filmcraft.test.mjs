import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseJob } from "./background.ts";
import { filmcraft } from "./filmcraft.ts";
import { digest, MediaLinks, mapPaths, relativePath } from "./links.ts";
import { movie } from "./mp4.ts";
import { savedProject } from "./project.ts";
import { jobName, outputName, prepareJob } from "./queue.ts";
import { matchesFrameTime, outputDimension } from "./render.ts";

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

test("same-project paths round-trip safely with Unicode and independent folders", () => {
  const doc = "ws-file://qa/edit/short.fcproj";
  assert.equal(
    relativePath(doc, "ws-file://qa/edit/%ED%95%9C%20%23.mov"),
    "한 #.mov",
  );
  assert.equal(
    relativePath(doc, "ws-file://qa/shots/video.mp4"),
    "../shots/video.mp4",
  );
  for (const bad of [
    "ws-file://else/clip.mp4",
    "file:///clip",
    "ws-file://qa/%2e%2e/movie",
    "ws-file://qa/dir%2Fmovie",
    "ws-file://qa/name?x",
    "ws-file://qa/edit/C%3Afilm",
    "ws-file://qa/edit/%00",
    "ws-file://qa/x%5cy",
    "ws-file://qa/%ZZ",
  ]) {
    assert.equal(relativePath(doc, bad), undefined);
  }
});

test("the virtual path rewrite preserves i64 ticks, labels and fallback fields", () => {
  const raw =
    '{"label":"/files/clip.mp4","ticks":9007199254740993,"media":{"File":{"path":"/files/clip.mp4"}},"proxy":{"File":{"path":"/files/clip (2).mp4"}}}';
  const mapped = mapPaths(
    raw,
    new Map([
      ["/files/clip.mp4", "../footage/clip.mp4"],
      ["/files/clip (2).mp4", "../proxies/clip.mp4"],
    ]),
  );
  assert.match(mapped, /9007199254740993/);
  const data = JSON.parse(mapped);
  assert.equal(data.label, "/files/clip.mp4");
  assert.equal(data.media.File.path, "../footage/clip.mp4");
  assert.equal(data.proxy.File.path, "../proxies/clip.mp4");
  assert.throws(() => mapPaths(raw, new Map([["wrong", "other"]])));
});

test("reopen checks granted bytes, records no binary data and never guesses a proxy", async (t) => {
  const documentUri = "ws-file://qa/edit/short.fcproj";
  const original = "ws-file://qa/shots/video.mp4";
  const proxy = "ws-file://qa/proxies/video.mp4";
  const pick = (uri) => new File([uri], "video.mp4");
  let stored = null;
  const reads = [],
    notices = [];
  const host = {
    resourceUri: documentUri,
    notice: (s) => notices.push(s),
    remember: async (_k, value) => {
      stored = JSON.stringify(value);
    },
    recall: async () => JSON.parse(stored),
    projectFile: async (uri) => {
      reads.push(uri);
      return pick(uri);
    },
  };
  globalThis.window = { workSystemCraft: host };
  t.after(() => {
    delete globalThis.window;
  });
  const links = new MediaLinks(host);
  const files = [original, proxy];
  for (const [i, uri] of files.entries())
    links.picked(`/files/${i}`, { uri, sha256: await digest(pick(uri)) });
  const ref = (path) => ({ File: { path } });
  const text = JSON.stringify({
    project: {
      items: {
        5: {
          kind: {
            Media: {
              identity: { fingerprint: "abcd" },
              media: ref("/files/0"),
              proxy: ref("/files/1"),
            },
          },
        },
      },
    },
  });
  const saved = await links.capture(text, true);
  assert.equal(saved.includes("ws-file:"), false);
  assert.equal(JSON.parse(stored).length, 2);
  const registrations = [];
  const api = {
    async importFiles([file]) {
      registrations.push(await file.text());
      return {
        items: [1],
        paths: [`/files/${registrations.length - 1}`],
        errors: [],
      };
    },
  };
  const second = new MediaLinks(host);
  assert.equal(await second.restore(saved, api), text);
  assert.deepEqual(reads, files);
  assert.deepEqual(registrations, files);
  assert.equal(await second.capture(text, true), saved);
  host.projectFile = async (uri) => {
    if (uri === original) throw new Error("Permission revoked");
    return pick("different bytes");
  };
  await assert.rejects(second.validate(), /Permission revoked/);
  const cold = new MediaLinks(host);
  assert.equal(await cold.restore(saved, api), saved);
  assert.equal(notices.length, 1);
  assert.deepEqual(registrations, files);
  host.projectFile = async () => {
    throw new Error("Should not read");
  };
  const unrelated = saved.replace("abcd", "efgh");
  assert.equal(await new MediaLinks(host).restore(unrelated, api), unrelated);
  assert.equal(notices.length, 1);
});

test("MP4 handoff requires a keyframe, codec configuration and the FilmCraft audio container", () => {
  const cut = {
    config: Uint8Array.of(1),
    width: 480,
    height: 270,
    num: 24000,
    den: 1001,
    samples: [Uint8Array.of(0)],
    keys: [1],
  };
  const broken = Uint8Array.of(0, 0, 0, 20, 109, 111, 111, 118);
  assert.throws(() => movie(broken, { ...cut, keys: [] }), /first video frame/);
  assert.throws(
    () => movie(broken, { ...cut, config: new Uint8Array() }),
    /first video frame/,
  );
  assert.throws(() => movie(broken, cut), /audio track/);
});

test("a detached proxy cannot block use of its original, and restoration checks that grant again", async () => {
  const uri = "ws-file://qa/proxy/video.mp4";
  const host = {
    resourceUri: "ws-file://qa/doc.fcproj",
    async projectFile() {
      throw Error("revoked");
    },
  };
  const links = new MediaLinks(host);
  links.picked("/files/video (2).mp4", { uri, sha256: "0".repeat(64) });
  const status = { path: "/files/video.mp4", proxy: null };
  const api = {
    async execute(command) {
      assert.equal(command, "media.status");
      return [status];
    },
  };
  await links.validate(api);
  status.proxy = { path: "/files/video (2).mp4" };
  await assert.rejects(links.validate(api), /revoked/);
});

test("background settings keep the extension, reject paths and require smaller proxies", () => {
  assert.equal(
    outputName("cuts/title.v2.fcproj", "mp4", "render"),
    "title.v2 render.mp4",
  );
  assert.equal(outputName("media/a.mp4", "mov", "proxy"), "a proxy.mov");
  assert.equal(jobName(" Review Q2 ", "mov"), "Review Q2.mov");
  for (const stem of [
    "",
    "..",
    "../bad",
    "a\\b",
    "a\u202ehidden",
    "한".repeat(101),
  ])
    assert.throws(() => jobName(stem, "mp4"));
  assert.equal(outputDimension(1920, 1), 1920);
  assert.equal(outputDimension(480, 0.5), 240);
  assert.equal(outputDimension(480, 0.25), 120);
  assert.equal(outputDimension(270, 0.5) % 2, 0);
  assert.throws(() => outputDimension(2, 0.25));
  const source = { item: 5, extension: "mp4", bytes: new Blob(["data"]) };
  const proxy = { format: "mp4", scale: 0.5, source };
  assert.equal(parseJob("proxy", structuredClone(proxy)).source.bytes.size, 4);
  for (const invalid of [
    { ...proxy, scale: 1 },
    { ...proxy, scale: -1 },
    { ...proxy, token: "private" },
    { ...proxy, source: { ...source, bytes: new Blob() } },
    { ...proxy, source: { ...source, extension: "../name" } },
  ])
    assert.throws(() => parseJob("proxy", invalid));
});

test("the queue snapshots saved originals, never a proxy or a same-name sibling, and honors denied reads", async (t) => {
  const uri = "ws-file://qa/edit/cut.fcproj";
  const fileRef = (path) => ({ File: { path } });
  const clip = (path) => ({
    kind: { Media: { media: fileRef(path), proxy: fileRef("p.mp4") } },
  });
  const text = JSON.stringify({
    project: {
      items: { 8: clip("../red/take.mp4"), 9: clip("../blue/take.mp4") },
    },
  });
  const doc = new File([text], "cut.fcproj");
  let flush = true;
  const media = new Map([[uri, doc]]);
  const reads = [];
  const host = {
    resourceUri: uri,
    flush: async () => flush,
    projectFile: async (key) => {
      reads.push(key);
      if (!media.has(key)) throw Error("Denied");
      return media.get(key);
    },
  };
  globalThis.window = { workSystemCraft: host };
  t.after(() => {
    delete globalThis.window;
  });
  const links = new MediaLinks(host);
  const rows = [];
  for (const [folder, item] of [
    ["red", 8],
    ["blue", 9],
  ]) {
    const file = new File([folder], "take.mp4");
    const uri = `ws-file://qa/${folder}/take.mp4`;
    media.set(uri, file);
    const path = `/files/${item}.mp4`;
    links.picked(path, { uri, sha256: await digest(file) });
    rows.push({ item, path, status: "online" });
  }
  const source = {
    name: doc.name,
    path: "/projects/test/cut.fcproj",
    snapshot: await digest(doc),
    links,
  };
  const current = {
    path: source.path,
    revision: 4,
    dirty: false,
    activeSequence: 1,
    root: {
      children: rows.map(({ item }) => ({
        item,
        type: "Movie",
        name: "take.mp4",
      })),
    },
  };
  const page = {
    docInspect: async () => current,
    execute: async (cmd) => {
      assert.equal(cmd, "media.status");
      return rows;
    },
  };
  const prepare = (setup) =>
    prepareJob(
      page,
      source,
      setup,
      () => true,
      () => {},
    );
  const render = {
    task: "render",
    item: 1,
    format: "mp4",
    scale: 1,
    path: "",
    output: "cut.mp4",
  };
  const job = await prepare(render);
  assert.deepEqual(
    await Promise.all(job.assets.map((asset) => asset.bytes.text())),
    ["red", "blue"],
  );
  assert.equal(await job.project.text(), text);
  assert.equal(JSON.stringify(job).includes("ws-file"), false);
  assert.equal(reads.length, 3);
  const proxy = {
    task: "proxy",
    item: 9,
    path: "../blue/take.mp4",
    format: "mov",
    scale: 0.5,
    output: "proxy.mov",
  };
  const only = await prepare(proxy);
  assert.equal(await only.source.bytes.text(), "blue");
  assert.equal(reads.length, 5);
  assert.equal(only.project, undefined);
  await assert.rejects(
    prepare({ ...proxy, path: "../red/take.mp4" }),
    /changed/,
  );
  await assert.rejects(prepare({ ...render, output: "p.mp4" }), /linked media/);
  flush = false;
  await assert.rejects(prepare(render), /conflicts/);
  flush = true;
  media.set(uri, new File(["unexpected"], doc.name));
  await assert.rejects(prepare(render), /changed/);
  media.set(uri, doc);
  media.delete("ws-file://qa/blue/take.mp4");
  await assert.rejects(prepare(proxy), /unavailable/);
  current.dirty = true;
  await assert.rejects(prepare(render), /changed/);
});

test("the isolated adapter cancels before reading a snapshot or starting an engine command", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    filmcraft.background(
      {},
      "proxy",
      {},
      () => assert.fail(),
      controller.signal,
    ),
    { name: "AbortError" },
  );
});

test("WebKit one-microsecond rounding is safe, dropped and reordered AVC frames are rejected", () => {
  assert.equal(matchesFrameTime(125124, 125125), true);
  assert.equal(matchesFrameTime(250249, 250250), true);
  assert.equal(matchesFrameTime(125126, 125125), true);
  assert.equal(matchesFrameTime(125123, 125125), false);
  assert.equal(matchesFrameTime(83417, 125125), false);
  assert.equal(matchesFrameTime(166833, 125125), false);
  assert.equal(matchesFrameTime(Number.NaN, 125125), false);
});
