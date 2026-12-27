import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { watchJobs } from "../craft-kit/jobs.ts";
import { describeFileAction, fileActions } from "../craft-kit/menu.ts";
import { parseJob } from "./background.ts";
import { availableCommands, editingActions } from "./commands.ts";
import { threadBindings, visiblePins } from "./comments.ts";
import { contactTimes, filmcraft } from "./filmcraft.ts";
import { openTimeline } from "./foreign.ts";
import { jobRows, watchQueue } from "./job-rows.ts";
import { digest, MediaLinks, mapPaths, notice, relativePath } from "./links.ts";
import { movie } from "./mp4.ts";
import { savedProject } from "./project.ts";
import { jobName, outputName, prepareJob, sizeLabel } from "./queue.ts";
import { matchesFrameTime, outputDimension } from "./render.ts";
import { sourceBytes } from "./source.ts";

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
    assert.deepEqual(
      screens.find((s) => s.type === type).extensions,
      Object.keys(filmcraft.formats),
    );
  }
  assert.deepEqual(
    fileTypes.filter((t) => t.preferred).map((t) => t.extension),
    ["video", "prproj"],
  );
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

test("media notices use the host first and only a single dismissible fallback above the canvas", (t) => {
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  t.after(() => {
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
  });
  const canvas = { id: "craft-stage" };
  const children = [canvas];
  const root = {
    prepend(node) {
      children.unshift(node);
    },
  };
  globalThis.document = {
    getElementById(id) {
      return id === "craft-root" ? root : children.find((n) => n.id === id);
    },
    createElement(tag) {
      return {
        tag,
        children: [],
        setAttribute(key, value) {
          this[key] = value;
        },
        append(...nodes) {
          this.children.push(...nodes);
        },
        remove() {
          const i = children.indexOf(this);
          if (i >= 0) children.splice(i, 1);
        },
      };
    },
  };
  const messages = [];
  globalThis.window = {
    workSystemCraft: { notice: (message) => messages.push(message) },
  };
  notice("Choose an original.");
  assert.deepEqual(messages, ["Choose an original."]);
  assert.deepEqual(children, [canvas]);
  globalThis.window = {};
  notice("First notice");
  const first = children[0];
  notice("Second <source> notice");
  assert.equal(children.length, 2);
  assert.equal(children[0].role, "status");
  assert.equal(children[0].children[0].textContent, "Second <source> notice");
  first.children[1].onclick();
  assert.equal(children[0].children[1].textContent, "Dismiss");
  children[0].children[1].onclick();
  assert.deepEqual(children, [canvas]);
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
  assert.equal(sizeLabel("Full", [1920, 1080], 1, "mov"), "Full · 1920×1080");
  assert.equal(sizeLabel("Half", [480, 270], 0.5, "mp4"), "Half · 240×136");
  assert.equal(sizeLabel("Half", [480, 270], 0.5, "mov"), "Half · 240×134");
  assert.equal(sizeLabel("Quarter", undefined, 0.25, "mov"), "Quarter");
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

test("header maps the four editing groups to menu dispatch, including the one-way unlink command", async () => {
  const { page, calls } = example();
  let writable = true;
  const jobs = ["create-proxy", "background-render"].map((id) => ({
    id,
    placement: "toolbar",
    run() {},
  }));
  const rows = editingActions(
    page,
    () => writable,
    async () => {},
    jobs,
  );
  assert.deepEqual(
    rows.filter((row) => row.placement === "toolbar").map((row) => row.id),
    ["file-import", "create-proxy", "background-render"],
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  assert.equal(
    rows.find((row) => row.id === "media-attachproxies").label,
    "Attach proxy to first Project selection…",
  );
  assert.equal(rows[0].icon, "import");
  assert.deepEqual(
    rows
      .filter((row) => row.menu === "Markers")
      .map((row) => {
        const action = describeFileAction(row);
        return [action.menuIcon, action.icon, action.placement];
      }),
    ["chevronRight", "chevronLeft", "pencil", "cancel"].map((icon) => [
      "bookmark",
      icon,
      undefined,
    ]),
  );
  assert.equal(
    rows.find((row) => row.id === "graphics-newrectangle").icon,
    "square",
  );
  const expected = {
    Clip: [
      "clip.speedDuration",
      "clip.audioGain",
      "media.attachProxies",
      "clip.nest",
      "embedded.unlink",
    ],
    Sequence: [
      "sequence.settings",
      "sequence.addEdit",
      "edit.rippleDelete",
      "sequence.matchFrame",
    ],
    Markers: [
      "markers.goNext",
      "markers.goPrev",
      "embedded.marker",
      "markers.clearAll",
    ],
    Graphics: [
      "graphics.newText",
      "graphics.newRectangle",
      "embedded.captions",
    ],
  };
  for (const [name, ids] of Object.entries(expected)) {
    calls.length = 0;
    for (const row of rows.filter((row) => row.menu === name)) await row.run();
    assert.deepEqual(
      calls,
      ids.map((command) => ["ui.menu.invoke", { command, params: {} }]),
    );
  }
  const stale = editingActions(
    page,
    () => writable,
    async () => {
      writable = false;
    },
    [],
  );
  calls.length = 0;
  await stale[0].run();
  assert.deepEqual(calls, []);
});

test("command search preserves nested commands and state without project, store or lifecycle actions", () => {
  const ids = [
    "file.open",
    "file.openRecent.2",
    "file.revert",
    "file.newProject",
    "file.saveAs",
    "help.website",
    "app.checkForUpdates",
    "app.quit",
    "media.createProxies",
    "file.newSequence",
    "edit.undo",
    "app.settings.media",
    "window.panel.Tools",
  ];
  const result = availableCommands(
    ids.map((id) => ({
      id,
      path: ["Edit", "Preferences"],
      label: id,
      enabled: id !== "edit.undo",
      shortcut: null,
    })),
  );
  assert.deepEqual(
    result.map((row) => row.id),
    ids.slice(-4),
  );
  assert.equal(result[1].enabled, false);
  assert.deepEqual(result[2].path, ["Edit", "Preferences"]);
});

test("the four export entries stay bound to the active file, and read-only retires commands", async (t) => {
  const { page, calls, doc } = example();
  const canvas = Object.assign(new EventTarget(), { dataset: {} });
  globalThis.document = {
    getElementById: () => canvas,
    querySelector: () => null,
  };
  globalThis.window = {
    workSystemCraft: { exportFile: async () => true },
    filmcraft: {
      openProject: async (file) => {
        doc.path = `/projects/${file.name}`;
        return { path: doc.path, schemaVersion: 19, migrated: false };
      },
    },
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const input = JSON.stringify({
    format: "filmcraft.project",
    schema_version: 19,
    project: { items: {} },
  });
  page.execute = async (id, p) => {
    calls.push([id, p]);
    if (id === "media.status") return [{ status: "generated" }];
  };
  await filmcraft.ready(page, { preview: false });
  await filmcraft.open(
    page,
    "Edit.fcproj",
    Buffer.from(input).toString("base64"),
  );
  const exports = fileActions().filter((row) => row.group === "export");
  assert.deepEqual(
    exports.map((row) => row.id),
    ["mp4", "mov", "wav", "srt"],
  );
  for (const row of exports.slice(1)) await row.run();
  assert.deepEqual(
    calls.filter(
      ([id]) => id.endsWith("exportMedia") || id === "captions.export",
    ),
    [
      [
        "file.exportMedia",
        {
          path: "/exports/Edit.mov",
          sequence: 15,
          format: "mjpeg",
          range: "entire",
          wait: false,
        },
      ],
      [
        "file.exportMedia",
        {
          path: "/exports/Edit.wav",
          sequence: 15,
          format: "wav",
          range: "entire",
          wait: false,
        },
      ],
      ["captions.export", { path: "/exports/Edit.srt" }],
    ],
  );
  doc.path = "/projects/different.fcproj";
  await assert.rejects(exports[1].run(), /active project changed/);
  filmcraft.readOnly(true);
  assert.deepEqual(fileActions(), []);
  calls.length = 0;
  await exports[1].run();
  assert.deepEqual(calls, []);
});

test("Preview samples real frame centers and keeps an offline summary free of editor commands", async (t) => {
  assert.deepEqual(contactTimes(240, 24), [20, 60, 100, 140, 180, 220]);
  assert.deepEqual(contactTimes(24, 2), [0, 12]);
  const { page, doc, calls } = example();
  const canvas = Object.assign(new EventTarget(), { dataset: {} });
  const elements = [];
  globalThis.document = {
    getElementById: () => canvas,
    createElement(tag) {
      elements.push(tag);
      return {
        tag,
        children: [],
        append(...items) {
          this.children.push(...items);
        },
      };
    },
  };
  const grants = [];
  globalThis.window = {
    workSystemCraft: { projectFile: async (uri) => grants.push(uri) },
    filmcraft: {
      openProject: async (file) => {
        doc.path = `/projects/${file.name}`;
        return { path: doc.path, schemaVersion: 19, migrated: false };
      },
    },
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const execute = page.execute;
  page.execute = async (id, p) =>
    id === "media.status" ? [{ status: "offline" }] : execute(id, p);
  const bytes = Buffer.from(
    JSON.stringify({
      format: "filmcraft.project",
      schema_version: 19,
      project: { items: {} },
    }),
  );
  await filmcraft.ready(page, { preview: true });
  await filmcraft.open(page, "Cut.fcproj", bytes.toString("base64"));
  const controller = new AbortController();
  const input = {
    name: "Cut.fcproj",
    bytes,
    engine: async () => page,
    signal: controller.signal,
  };
  const content = await filmcraft.preview(input);
  assert.equal(content.children[0].textContent, "Opener");
  assert.equal(content.children[2].textContent, "Media offline.");
  assert.ok(elements.every((tag) => ["h2", "article", "p"].includes(tag)));
  assert.deepEqual(grants, []);
  assert.ok(
    !calls.some(([cmd]) => cmd.startsWith("ui.") || cmd === "file.exportFrame"),
  );
  controller.abort();
  await assert.rejects(filmcraft.preview(input), { name: "AbortError" });
});

test("a generated preview uses the current Program pixels, defers the six thumbnails until wide, and releases the image", async (t) => {
  const { page, doc, seq } = example();
  const canvas = Object.assign(new EventTarget(), { dataset: {} });
  const calls = [];
  const nodes = [];
  let observer;
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  class Element {
    constructor(tag = "img") {
      this.tag = tag;
      this.style = { setProperty() {} };
      this.children = [];
      nodes.push(this);
    }
    append(...items) {
      this.children.push(...items);
      if (this.children.at(-1)?.className === "film-samples") release();
    }
    setAttribute() {}
    getContext() {
      return { drawImage() {} };
    }
    remove() {}
  }
  const saved = new Map(
    ["document", "window", "Image", "ResizeObserver", "createImageBitmap"].map(
      (k) => [k, globalThis[k]],
    ),
  );
  t.after(() => {
    for (const [k, v] of saved) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });
  globalThis.Image = Element;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      observer = callback;
    }
    observe() {}
    disconnect() {}
  };
  let closed = 0;
  globalThis.createImageBitmap = async () => ({
    width: 1920,
    height: 1080,
    close() {
      closed++;
    },
  });
  globalThis.document = {
    getElementById: () => canvas,
    createElement: (tag) => new Element(tag),
  };
  globalThis.window = {
    filmcraft: {
      openProject: async (file) => {
        doc.path = `/projects/${file.name}`;
        return { path: doc.path, schemaVersion: 19, migrated: false };
      },
    },
  };
  const bytes = Buffer.from(
    JSON.stringify({
      format: "filmcraft.project",
      schema_version: 19,
      project: { items: {} },
    }),
  );
  page.execute = async (id, p) => {
    if (id === "sequence.inspect") return seq;
    if (id === "media.status") return [{ status: "generated" }];
    if (id === "file.exportFrame") {
      calls.push(p.time);
      assert.equal(p.target, "program");
      assert.equal(p.sequence, seq.id);
      const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
      canvas.dispatchEvent(
        new CustomEvent("filmcraft:save", {
          detail: { name: p.path.split("/").at(-1), bytes: png.buffer },
        }),
      );
      return { path: p.path, target: p.target };
    }
    assert.equal(id, "app.language.english");
  };
  await filmcraft.ready(page, { preview: true });
  await filmcraft.open(page, "Cut.fcproj", bytes.toString("base64"));
  const control = new AbortController();
  const result = await filmcraft.preview({
    name: "Cut.fcproj",
    bytes,
    engine: async () => page,
    signal: control.signal,
  });
  assert.deepEqual(calls, [seq.playhead]);
  const [hero] = result.children;
  assert.equal(hero.children[0].alt, "Opener");
  assert.equal(hero.children[1].textContent, "0:03");
  observer([{ contentRect: { width: 760 } }]);
  assert.equal(calls.length, 1);
  observer([{ contentRect: { width: 1068 } }]);
  await ready;
  assert.deepEqual(
    calls.slice(1),
    contactTimes(seq.duration, seq.durationFrames),
  );
  assert.equal(closed, 6);
  assert.equal(result.children[1].children.length, 6);
  assert.ok(
    nodes.every((node) => !["button", "dialog", "input"].includes(node.tag)),
  );
  const image = hero.children[0].src;
  assert.ok(image.startsWith("blob:"));
  control.abort();
  assert.equal(
    (await import("node:buffer")).resolveObjectURL(image),
    undefined,
  );
});

test("ruler bindings strip author data, skip invalid anchors and group live positions only", () => {
  const a = { sequence: 15, time: ticks, clips: [17], transitions: [] };
  const input = [
    { id: "a", author: "Casey", data: { ...a, extra: "do not forward" } },
    { id: "b", author: "Alex", data: { ...a, clips: [], transitions: [9] } },
    { id: "a", author: "Casey", data: a },
    { id: "wrong", author: "Alex", data: { sheet: 15, cell: "A1" } },
    { id: "broken", author: "Alex", data: { ...a, time: -1 } },
    { id: "c", author: "Alex", data: { ...a, clips: [] } },
  ];
  const { anchors, ids } = threadBindings(input);
  assert.deepEqual(ids, ["a", "b", "c"]);
  assert.deepEqual(anchors[0], a);
  const g = {
    epoch: 1,
    width: 410,
    height: 710,
    points: [
      [0, 150, 490, ticks * 2],
      [1, 150, 490, ticks * 2],
      [2, 90, 490, ticks],
      [3, 300, 500, ticks * 3],
      [2, -10, 490, ticks],
      [2, 410, 490, ticks],
      [0, 90, 710, ticks],
      [0, 90, -1, ticks],
    ],
  };
  assert.deepEqual(visiblePins(g, ids), [
    { x: 150, y: 490, time: ticks * 2, ids: ["a", "b"] },
    { x: 90, y: 490, time: ticks, ids: ["c"] },
  ]);
  assert.deepEqual(visiblePins({ ...g, points: [] }, ids), []);
  assert.deepEqual(
    visiblePins(
      {
        ...g,
        points: [
          [0, 480, 300, 0],
          [2, 0, 800, 0],
        ],
      },
      ids,
    ),
    [],
  );
});

test("ruler bubbles honor the active epoch, reject synthetic clicks and disappear on clear, replacement and Preview", async (t) => {
  const { page, doc, calls } = example();
  const layers = [];
  class Node extends EventTarget {
    style = {};
    children = [];
    isConnected = true;
    setAttribute(name, value) {
      this[name] = value;
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(fragment) {
      for (const child of this.children) child.remove();
      this.children = fragment.children;
    }
    remove() {
      this.isConnected = false;
      for (const child of this.children) child.remove();
    }
    insertAdjacentElement(_, el) {
      layers.push(el);
    }
  }
  const canvas = Object.assign(new Node(), { dataset: {}, parentElement: {} });
  globalThis.document = {
    getElementById: () => canvas,
    querySelector: () => null,
    createElement: () => new Node(),
    createDocumentFragment: () => new Node(),
    createElementNS: () => new Node(),
  };
  globalThis.window = {
    filmcraft: {
      openProject: async (file) => {
        doc.path = `/projects/${file.name}`;
        return { path: doc.path, schemaVersion: 19, migrated: false };
      },
    },
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const bytes = Buffer.from(
    JSON.stringify({
      format: "filmcraft.project",
      schema_version: 19,
      project: { items: {} },
    }),
  ).toString("base64");
  await filmcraft.ready(page, { preview: false });
  await filmcraft.open(page, "Review.fcproj", bytes);
  const opened = [];
  const open = async (...args) => opened.push(args);
  const data = { sequence: 15, time: ticks, clips: [17], transitions: [] };
  const places = [{ id: "unique-thread", author: "Casey", data }];
  filmcraft.comments(page, places, open);
  const [method, subscription] = calls.at(-1);
  assert.equal(method, "ui.timeline.comments");
  assert.equal(subscription.path, doc.path);
  assert.deepEqual(subscription.places, [data]);
  assert.ok(!JSON.stringify(subscription).includes("unique-thread"));
  const signal = (epoch, points) =>
    canvas.dispatchEvent(
      new CustomEvent("filmcraft:comment-frame", {
        detail: JSON.stringify({ epoch, width: 1000, height: 800, points }),
      }),
    );
  const epoch = subscription.epoch;
  const layer = layers.at(-1);
  const point = [[0, 400, 600, ticks * 2]];
  signal(epoch - 1, point);
  assert.equal(layer.children.length, 0);
  signal(epoch, point);
  const [first] = layer.children;
  assert.equal(first.title, "1 comment at 00:02");
  assert.deepEqual(first.style, { left: "40%", top: "75%" });
  first.dispatchEvent(new Event("click"));
  assert.deepEqual(opened, []);
  signal(epoch, [[0, 500, 600, ticks * 3]]);
  assert.equal(first.isConnected, false);
  assert.equal(layer.children[0].style.left, "50%");
  signal(epoch, []);
  assert.equal(layer.children.length, 0);
  filmcraft.comments(page, [], open);
  assert.deepEqual(calls.at(-1)[1].places, []);
  assert.equal(layer.isConnected, false);
  signal(epoch, point);
  assert.equal(layer.children.length, 0);
  filmcraft.comments(page, places, open);
  const next = layers.at(-1);
  signal(epoch, point);
  assert.equal(next.children.length, 0);
  await filmcraft.open(page, "Replacement.fcproj", bytes);
  assert.equal(next.isConnected, false);
  const preview = example().page;
  await filmcraft.ready(preview, { preview: true });
  filmcraft.comments(preview, places, open);
  assert.equal(layers.length, 2);
  assert.deepEqual(opened, []);
});

test("Video creation uses an empty sequence in the exact folder member", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("./plugin.json", import.meta.url), "utf8"),
  );
  const types = manifest.extensions["work-system"].fileTypes;
  const created = types.filter((t) => t.template);
  assert.equal(created.length, 1);
  const [video] = created;
  assert.equal(video.kind, "folder");
  assert.equal(video.extension, "video");
  assert.equal(video.preferred, true);
  assert.deepEqual(video.required, [filmcraft.formats.video.folderMember]);
  const text = await readFile(
    new URL(`./${video.template}/${video.required[0]}`, import.meta.url),
    "utf8",
  );
  const { project, view } = JSON.parse(text);
  const seq = project.items[view.active_sequence].kind.Sequence;
  assert.equal(Object.keys(project.items).length, 1);
  assert.equal(seq.video_tracks.length, 3);
  assert.equal(seq.audio_tracks.length, 3);
  assert.equal(seq.markers.length, 0);
  assert.ok(
    [...seq.video_tracks, ...seq.audio_tracks].every(
      (t) => !t.items.length && !t.transitions.length,
    ),
  );
  assert.doesNotMatch(text, /ws-file:|file:\/\/|\/Users|[A-Z]:\\\\|author|@/i);
  assert.equal(
    relativePath(
      "ws-file://p/Cuts/Scene.video",
      "ws-file://p/Footage/Scene.mp4",
    ),
    "../../Footage/Scene.mp4",
  );
  assert.equal(
    relativePath(
      "ws-file://p/Cuts/Scene.video",
      "ws-file://p/Cuts/Scene.video/Media/A.wav",
    ),
    "Media/A.wav",
  );
});

function sampleTimeline() {
  const rt = (value) => ({ OTIO_SCHEMA: "RationalTime.1", rate: 24, value });
  const range = (start, duration) => ({
    OTIO_SCHEMA: "TimeRange.1",
    start_time: rt(start),
    duration: rt(duration),
  });
  const clip = (name, start, duration) => ({
    OTIO_SCHEMA: "Clip.1",
    name,
    media_reference: {
      OTIO_SCHEMA: "ExternalReference.1",
      available_range: range(0, 50),
      target_url: "file:///offline.mov",
    },
    source_range: range(start, duration),
  });
  return JSON.stringify(
    {
      OTIO_SCHEMA: "Timeline.1",
      name: "Sequence",
      metadata: { opaque: "untouched" },
      tracks: {
        OTIO_SCHEMA: "Stack.1",
        children: [
          {
            OTIO_SCHEMA: "Track.1",
            kind: "Video",
            name: "V1",
            children: [
              clip("Left", 2, 20),
              clip("Right", 6, 10),
              { OTIO_SCHEMA: "Gap.1", source_range: range(0, 9) },
            ],
          },
        ],
      },
    },
    null,
    2,
  ).replace('"untouched"', "9007199254740993");
}
async function sampleSource(text = sampleTimeline()) {
  const seed = await readFile(
    new URL("./template/timeline.fcproj", import.meta.url),
    "utf8",
  );
  return openTimeline("Edit.otio", new TextEncoder().encode(text), seed);
}
function sampleEdit(initial, edit) {
  const doc = JSON.parse(initial);
  edit(doc.project.items[1].kind.Sequence.video_tracks[0]);
  return JSON.stringify(doc);
}
test("OTIO rolling edits preserve source bytes, unknown integers, clip handles, gaps, undo and retry", async () => {
  const src = await sampleSource();
  const step = 254016000000 / 24;
  const roll = (d) =>
    sampleEdit(src.initial, ({ items: [a, b] }) => {
      a.duration += step * d;
      b.start += step * d;
      b.duration -= step * d;
      b.source_in += step * d;
    });
  const save = async (data) =>
    new TextDecoder().decode(await src.save(src.initial, data));
  assert.equal(await save(src.initial), sampleTimeline());
  const first = await save(roll(1));
  assert.equal(await save(roll(1)), first);
  assert.equal(
    first,
    sampleTimeline()
      .replace('"value": 20', '"value": 21')
      .replace('"value": 6', '"value": 7')
      .replace('"value": 10', '"value": 9'),
  );
  const twice = await save(roll(2));
  const reopened = await sampleSource(twice);
  const { items } = JSON.parse(reopened.initial).project.items[1].kind.Sequence
    .video_tracks[0];
  assert.equal(items[1].start, 22 * step);
  assert.equal(await save(src.initial), sampleTimeline());
});
test("Unsafe edits and ambiguous JSON cannot produce replacement bytes", async () => {
  const src = await sampleSource();
  const step = 254016000000 / 24;
  for (const edit of [
    (t) => {
      t.items[1].duration -= step;
    },
    (t) => {
      t.items[0].duration -= step;
    },
    (t) => {
      t.items[0].source_in += step / 2;
    },
    (t) => {
      t.items[1].source_in += 60 * step;
    },
    (t) => {
      t.items[0].effects.push({ effect: "blur" });
    },
    (t) => {
      t.items[0].link = 44;
    },
    (t) => {
      t.items.reverse();
    },
    (t) => {
      t.items.pop();
    },
    (t) => {
      t.locked = true;
    },
  ])
    await assert.rejects(src.save(src.initial, sampleEdit(src.initial, edit)));
  await assert.rejects(
    sampleSource(
      sampleTimeline().replace(
        '"name": "V1"',
        '"name":"Duplicate","name":"V1"',
      ),
    ),
  );
  await assert.rejects(
    sampleSource(sampleTimeline().replace('"Clip.1"', '"Stack.1"')),
  );
});
test("Premiere preserves the gzip header, detects truncation and returns the exact original on no-op", async () => {
  const start = new TextEncoder().encode("<PremiereData/>");
  const zipped = new Uint8Array(
    await new Response(
      new Blob([start]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
  zipped[9] = 10;
  const src = await sourceBytes(zipped, true);
  assert.deepEqual(await src.encode(src.text), zipped);
  const changed = await src.encode("<PremiereData>edited</PremiereData>");
  assert.deepEqual(changed.slice(0, 10), zipped.slice(0, 10));
  assert.equal(
    (await sourceBytes(changed, true)).text,
    "<PremiereData>edited</PremiereData>",
  );
  await assert.rejects(sourceBytes(zipped.slice(0, -1), true));
  await assert.rejects(
    sourceBytes(new Uint8Array([...zipped, ...zipped]), true),
  );
});

test("Background render pins the saved timeline inside a Video folder", async (t) => {
  const root = "ws-file://qa/Scene.video";
  const project = new File(
    [JSON.stringify({ project: { items: {} } })],
    "timeline.fcproj",
  );
  const reads = [];
  const host = {
    resourceUri: root,
    flush: async () => true,
    async projectFile(uri) {
      reads.push(uri);
      assert.equal(uri, `${root}/timeline.fcproj`);
      return project;
    },
  };
  globalThis.window = { workSystemCraft: host };
  t.after(() => {
    delete globalThis.window;
  });
  const source = {
    name: "Scene.video",
    links: new MediaLinks(host),
    snapshot: await digest(project),
    path: "/projects/private/Scene.fcproj",
  };
  const page = {
    docInspect: async () => ({
      path: source.path,
      revision: 1,
      dirty: false,
      activeSequence: 1,
      root: { children: [] },
    }),
    execute: async () => [],
  };
  const prepare = () =>
    prepareJob(
      page,
      source,
      { task: "render", format: "mov", item: 1, scale: 1, output: "Scene.mov" },
      () => true,
      () => {},
    );
  const job = await prepare();
  assert.equal(await job.project.text(), await project.text());
  assert.deepEqual(reads, [`${root}/timeline.fcproj`]);
  source.snapshot = "stale";
  await assert.rejects(prepare, /project changed/);
});

test("job rows use measured progress and the current ticket action only", async (t) => {
  const row = {
    id: crypto.randomUUID(),
    task: "render",
    status: "running",
    name: "cut.mov",
  };
  assert.equal(jobRows([row])[0].progress, undefined);
  assert.equal(jobRows([row])[0].detail, "MOV · Running");
  assert.deepEqual(jobRows([{ ...row, task: "other" }]), []);
  assert.equal(
    jobRows([{ ...row, status: "saving", progress: 0.9 }])[0].action,
    undefined,
  );
  let update;
  const actions = [];
  globalThis.window = {
    workSystemCraft: {
      observeJobs(fn) {
        update = fn;
        return () => {};
      },
      async jobAction(...args) {
        actions.push(args);
        return true;
      },
    },
  };
  t.after(() => {
    delete globalThis.window;
  });
  const frames = [];
  const canvas = new EventTarget();
  let live = true;
  const stop = watchQueue(
    {
      async request(method, data) {
        frames.push([method, data]);
      },
    },
    canvas,
    "/projects/edit",
    () => live,
  );
  update([{ ...row, progress: 0.375 }]);
  const [method, first] = frames[0];
  assert.equal(method, "ui.timeline.jobs");
  assert.equal(first.rows[0].detail, "MOV · 37%");
  assert.equal(first.rows[0].action, "cancel");
  const click = (action, id = row.id, epoch = first.epoch) =>
    canvas.dispatchEvent(
      new CustomEvent("filmcraft:job-action", {
        detail: JSON.stringify({ action, id, epoch }),
      }),
    );
  click("cancel", crypto.randomUUID());
  click("save");
  click("open", row.id, first.epoch + 1);
  click("open");
  click("cancel");
  update([{ ...row, status: "ready", task: "proxy" }]);
  click("cancel");
  click("save");
  live = false;
  click("save");
  stop();
  click("open");
  update([row]);
  assert.deepEqual(actions, [
    [row.id, "open"],
    [row.id, "cancel"],
    [row.id, "save"],
  ]);
  assert.deepEqual(frames.at(-1)[1].rows, []);
});

test("job invalidations coalesce and late replies cannot populate a new document", async (t) => {
  const changes = new EventTarget();
  const calls = [];
  const rows = [];
  const host = {
    request(method, params) {
      return new Promise((resolve) => calls.push({ method, params, resolve }));
    },
  };
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const controller = new AbortController();
  let active = true;
  const stop = watchJobs(
    host,
    changes,
    () => active,
    controller.signal,
    (value) => rows.push(value),
  );
  const row = {
    id: crypto.randomUUID(),
    task: "proxy",
    name: "half.mp4",
    status: "ready",
  };
  assert.equal(calls[0].method, "work-system/jobs/list");
  assert.deepEqual(calls[0].params, {});
  calls[0].resolve({ jobs: [row] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(rows, [[row]]);
  for (let i = 0; i < 8; i++) changes.dispatchEvent(new Event("change"));
  await new Promise((resolve) => setTimeout(resolve, 240));
  assert.equal(calls.length, 2);
  active = false;
  calls[1].resolve({ jobs: [row] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(rows.at(-1), []);
  stop();
  active = true;
  changes.dispatchEvent(new Event("change"));
  assert.equal(calls.length, 2);
});
