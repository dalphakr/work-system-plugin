import type {
  CraftAdapter,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { background } from "./background.ts";
import { anchor } from "./comments.ts";
import { bin, projectItems } from "./links.ts";
import { importingMedia } from "./media.ts";
import {
  bindProject,
  canSaveOpened,
  comments,
  linkedProject,
  open,
  previewFrame,
  projectName,
  save,
  setReadOnly,
  summary,
} from "./project.ts";

const id = z.number().int().nonnegative();
const clip = z.object({
  clip: id,
  item: id,
  name: z.string(),
  start: z.number(),
  end: z.number(),
  startFrame: id,
  endFrame: id,
});
const track = z.object({
  name: z.string(),
  items: z.array(clip),
  transitions: z.array(z.object({ id, start: z.number() })),
});
const sequence = z.object({
  id,
  name: z.string(),
  duration: z.number(),
  durationFrames: id,
  playhead: z.number().nullable(),
  settings: z.object({
    width: id,
    height: id,
    frame_rate: z.object({ num: id, den: id }),
  }),
  selection: z.array(id),
  transitionSelection: z.array(id),
  video: z.array(track),
  audio: z.array(track),
  markers: z.array(z.object({ name: z.string(), start: z.number() })),
});
const captions = z.object({
  tracks: z.array(
    z.object({
      name: z.string(),
      captions: z.array(
        z.object({ id, start: z.number(), end: z.number(), text: z.string() }),
      ),
    }),
  ),
  selection: z.array(id).optional(),
});
const history = z.object({
  undo: z.array(z.string()),
  redo: z.array(z.string()),
});
const uiState = z.object({
  dialog: z.unknown(),
  ui: z.object({
    extras: z.object({ dialog: z.unknown() }),
    project_panel: z.object({ dialog: z.unknown(), rename: z.unknown() }),
    clip_dialog: z.unknown(),
    gfx_edit: z.unknown(),
    settings: z.unknown(),
    color_dialog: z.unknown(),
    script: z.object({ edit_line: z.unknown() }),
  }),
});
const commands = z.array(
  z.object({ id: z.string(), shortcuts: z.array(z.string()) }),
);
const ticks = 254016000000;
type Sequence = z.output<typeof sequence>;
type Anchor = z.output<typeof anchor>;

async function inspectSequence(page: CraftPage, item: number) {
  return sequence.parse(await page.execute("sequence.inspect", { item }));
}

function seconds(time: number) {
  return `${(time / ticks).toFixed(3)}s`;
}
function tracks(seq: Sequence) {
  return [...seq.video, ...seq.audio];
}
function locate(seq: Sequence, place: Anchor) {
  const all = tracks(seq);
  const clips = all
    .flatMap((t) => t.items)
    .filter((c) => place.clips.includes(c.clip));
  const transitions = all
    .flatMap((t) => t.transitions)
    .filter((t) => place.transitions.includes(t.id));
  if (
    clips.length !== place.clips.length ||
    transitions.length !== place.transitions.length
  )
    return null;
  const starts = [...clips, ...transitions].map((c) => c.start);
  if (starts.length) return Math.min(...starts);
  return place.time <= seq.duration ? place.time : null;
}
// Sample the encoded Program image, never the editor canvas. A fade or black
// leader should not displace the first visible shot in the preview.
async function blackFrame(png: Uint8Array) {
  if (
    typeof createImageBitmap !== "function" ||
    typeof OffscreenCanvas !== "function"
  )
    return false;
  const image = await createImageBitmap(
    new Blob([png.slice().buffer], { type: "image/png" }),
  );
  try {
    const ctx = new OffscreenCanvas(32, 18).getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0, 32, 18);
    return !ctx
      .getImageData(0, 0, 32, 18)
      .data.some((value, index) => index % 4 !== 3 && value > 16);
  } finally {
    image.close();
  }
}

async function poster(
  page: CraftPage,
  seq: Sequence,
  clips: Sequence["video"][number]["items"],
  signal: AbortSignal,
) {
  const playhead = seq.playhead ?? 0;
  const times = new Set<number>();
  if (
    playhead > 0 &&
    clips.some((c) => c.start <= playhead && c.end > playhead)
  )
    times.add(playhead);
  const half = seq.duration / 2;
  const middle = clips.find((c) => c.start <= half && c.end > half);
  if (middle) times.add(Math.floor(half));
  for (const clip of clips) {
    if (times.size >= 3) break;
    times.add(Math.floor(clip.start + (clip.end - clip.start) / 2));
  }
  let first: Uint8Array | undefined;
  for (const time of times) {
    const png = await previewFrame(page, seq.id, time, signal);
    first ??= png;
    if (times.size === 1 || !(await blackFrame(png))) {
      signal.throwIfAborted();
      return png;
    }
  }
  signal.throwIfAborted();
  if (!first) throw Error("No video frame to preview.");
  return first;
}

// An attachment renders only pixels from the Program output. Generate the
// smaller frames serially, and only when the preview has space for them.
export function contactTimes(duration: number, frames: number) {
  return Array.from({ length: Math.min(frames, 6) }, (_, i) =>
    Math.floor(
      (Math.floor(((i + 0.5) * frames) / Math.min(6, frames)) * duration) /
        frames,
    ),
  );
}

async function previewContent(
  page: CraftPage,
  seq: Sequence,
  clips: Sequence["video"][number]["items"],
  signal: AbortSignal,
) {
  const first = await poster(page, seq, clips, signal);
  signal.throwIfAborted();
  const root = document.createElement("div");
  root.className = "film-preview";
  const hero = document.createElement("figure");
  hero.style.setProperty(
    "--picture-ratio",
    String(seq.settings.width / Math.max(seq.settings.height, 1)),
  );
  const picture = new Image();
  picture.alt = seq.name;
  const url = URL.createObjectURL(
    new Blob([first.slice().buffer], { type: "image/png" }),
  );
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), {
    once: true,
  });
  picture.src = url;
  const length = document.createElement("figcaption");
  const total = Math.floor(seq.duration / ticks);
  length.textContent = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  hero.append(picture, length);
  root.append(hero);
  if (
    typeof ResizeObserver === "undefined" ||
    typeof createImageBitmap !== "function" ||
    seq.durationFrames < 2
  )
    return root;
  const grid = document.createElement("div");
  grid.className = "film-samples";
  grid.setAttribute("aria-hidden", "true");
  const sample = async () => {
    for (const time of contactTimes(seq.duration, seq.durationFrames)) {
      signal.throwIfAborted();
      const png = await previewFrame(page, seq.id, time, signal);
      const frame = await createImageBitmap(
        new Blob([png.slice().buffer], { type: "image/png" }),
      );
      try {
        signal.throwIfAborted();
        const tile = document.createElement("canvas");
        tile.width = Math.min(frame.width, 360);
        tile.height = Math.max(
          1,
          Math.round((tile.width * frame.height) / frame.width),
        );
        const ctx = tile.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(frame, 0, 0, tile.width, tile.height);
        grid.append(tile);
      } finally {
        frame.close();
      }
    }
    signal.throwIfAborted();
    root.append(grid);
  };
  const resize = new ResizeObserver(([entry]) => {
    if (!entry || entry.contentRect.width <= 760 || signal.aborted) return;
    resize.disconnect();
    // Unsupported frame decoders still leave the verified hero image.
    void sample().catch(() => grid.remove());
  });
  resize.observe(root);
  signal.addEventListener("abort", () => resize.disconnect(), { once: true });
  return root;
}

export const filmcraft: CraftAdapter = {
  id: "filmcraft",
  background,
  title: "Video",
  emptyTitle: "No Video projects yet",
  formats: {
    video: { folderMember: "timeline.fcproj", save: "app" },
    prproj: { save: "app" },
    fcpxml: { save: "app" },
    otio: { save: "app" },
    fcproj: { save: "app" },
  },
  canSaveOpened,
  query() {
    return "?empty&fresh&norecover";
  },
  async ready(page, { preview }) {
    bindProject(page, preview);
    await page.execute("app.language.english", {});
  },
  async theme(page, theme) {
    await page.request("ui.set", { theme });
  },
  open,
  save,
  async preview({ name, bytes, engine, signal }) {
    signal.throwIfAborted();
    if (!bytes.length || !projectName.test(name))
      throw Error("Video preview unavailable.");
    const page = await engine();
    signal.throwIfAborted();
    const doc = summary.parse(await linkedProject(page));
    if (
      !doc.path?.endsWith(
        `/${name.replace(/\.(video|prproj|otio|fcpxml)$/i, ".fcproj")}`,
      ) ||
      doc.activeSequence === null
    )
      throw Error("No active sequence to preview.");
    const seq = await inspectSequence(page, doc.activeSequence);
    signal.throwIfAborted();
    if (seq.id !== doc.activeSequence)
      throw Error("The active sequence changed.");
    const clips = seq.video.flatMap((track) => track.items);
    const media = z
      .array(z.object({ status: z.string() }))
      .parse(await page.execute("media.status", {}));
    signal.throwIfAborted();
    const offline = media.some(
      (row) => !["online", "generated"].includes(row.status),
    );
    if (clips.length && !offline && seq.durationFrames)
      return previewContent(page, seq, clips, signal);
    const body = document.createElement("article");
    body.className = "p-4 text-sm break-words";
    const title = document.createElement("h2");
    title.className = "font-medium";
    title.textContent = seq.name;
    const details = document.createElement("p");
    details.textContent = `${seconds(seq.duration)} · ${seq.settings.width} × ${seq.settings.height} · ${seq.durationFrames} frames`;
    body.append(title, details);
    const reason = document.createElement("p");
    reason.textContent = offline
      ? "Media offline."
      : "No video clips to preview.";
    body.append(reason);
    for (const item of tracks(seq)
      .flatMap((t) => t.items)
      .sort((a, b) => a.start - b.start)
      .slice(0, 4)) {
      const row = document.createElement("p");
      row.textContent = `${seconds(item.start)} · ${item.name}`;
      body.append(row);
    }
    return body;
  },
  readOnly: setReadOnly,
  async encode() {
    throw new Error("Video verifies source bytes during save.");
  },
  async holdsSave() {
    return false;
  },
  async inspect(page) {
    const [doc, stack, screen] = await Promise.all([
      page.docInspect(),
      page.execute("history.list", {}),
      page.uiInspect({}),
    ]);
    const { path, revision } = summary.parse(doc);
    const { undo, redo } = history.parse(stack);
    const { dialog, ui } = uiState.parse(screen);
    return {
      token: JSON.stringify([path, revision, undo.length, redo.length]),
      undo: undo.length,
      busy:
        !!importingMedia() ||
        [
          dialog,
          ui.clip_dialog,
          ui.extras.dialog,
          ui.color_dialog,
          ui.gfx_edit,
          ui.settings,
          ui.project_panel.dialog,
          ui.project_panel.rename,
          ui.script.edit_line,
        ].some((v) => v != null),
    };
  },
  async undo(page) {
    await page.execute("edit.undo", {});
  },
  async redo(page) {
    await page.execute("edit.redo", {});
  },
  async fileShortcuts(page) {
    const reserved = new Set([
      "file.newProject",
      "file.open",
      "file.close",
      "file.closeProject",
      "file.save",
      "file.saveAs",
      "file.saveCopy",
      "file.saveAll",
    ]);
    return commands
      .parse(await page.commands())
      .flatMap((row) => (reserved.has(row.id) ? row.shortcuts : []));
  },
  editsOnKey(event) {
    if (event.isComposing) return true;
    const key = event.key.toLowerCase();
    if (["shift", "control", "alt", "meta", "escape", "tab"].includes(key))
      return false;
    if (event.ctrlKey || event.metaKey)
      return !["c", "a", "f"].includes(key) || event.shiftKey || event.altKey;
    if (event.altKey || event.shiftKey) return true;
    return ![
      " ",
      "j",
      "k",
      "l",
      "arrowleft",
      "arrowright",
      "arrowup",
      "arrowdown",
      "home",
      "end",
      "-",
      "=",
    ].includes(key);
  },
  comments,
  async selection(page) {
    const { activeSequence } = summary.parse(await linkedProject(page));
    if (activeSequence === null) return null;
    const seq = await inspectSequence(page, activeSequence);
    const data = {
      sequence: seq.id,
      time: seq.playhead ?? 0,
      clips: seq.selection.slice(0, 64),
      transitions: seq.transitionSelection.slice(0, 64),
    };
    const start = locate(seq, data);
    if (start === null) return null;
    const selected = tracks(seq)
      .flatMap((t) => t.items)
      .find((c) => data.clips.includes(c.clip));
    const count = data.clips.length + data.transitions.length;
    const target = selected?.name ?? (count ? "Transition" : "Playhead");
    return {
      data,
      label: `${seq.name.slice(0, 80)} · ${seconds(start)} · ${target.slice(0, 70)}${count > 1 ? ` +${count - 1}` : ""}`,
    };
  },
  async reveal(page, data) {
    const target = anchor.safeParse(data);
    if (!target.success) return;
    await linkedProject(page);
    const place = target.data;
    const seq = await inspectSequence(page, place.sequence);
    const time = locate(seq, place);
    if (time === null) return;
    await page.execute("sequence.open", { item: place.sequence });
    await page.execute("playhead.set", { time });
    // The presence of a transitions array takes precedence, even when empty.
    const selection = place.transitions.length
      ? { transitions: place.transitions }
      : { clips: place.clips, linked: false };
    await page.execute("timeline.select", selection);
    await page.request("ui.set", {
      focused: "Timeline",
      timeline: { fit: true },
    });
  },
  async missing(page, places) {
    const items = projectItems(
      z.object({ root: bin }).parse(await linkedProject(page)).root,
    );
    const ids = new Set(items.map((row) => row.item));
    const cache = new Map<number, Sequence>();
    const results = [];
    for (const data of places) {
      const place = anchor.safeParse(data).data;
      if (!place || !ids.has(place.sequence)) {
        results.push(true);
        continue;
      }
      const seq =
        cache.get(place.sequence) ??
        (await inspectSequence(page, place.sequence));
      cache.set(place.sequence, seq);
      results.push(locate(seq, place) === null);
    }
    return results;
  },
  async context(page, name) {
    const doc = summary
      .extend({ root: bin, name: z.string() })
      .parse(await linkedProject(page));
    const items = projectItems(doc.root);
    const structured: Record<string, Json> = {
      file: name.slice(0, 255),
      project: doc.name.slice(0, 160),
      itemCount: items.length,
      items: items.slice(0, 24).map((entry) => ({
        ...entry,
        name: entry.name.slice(0, 90),
        type: entry.type.slice(0, 40),
      })),
    };
    const lines = [
      `${structured.file} is open in Video with ${items.length} project items.`,
    ];
    if (/\.(prproj|fcpxml|otio)$/i.test(name)) {
      structured.sourceEditing = "timing-only";
      lines.push(
        "Source-preserving cut edits only. Media and effects are offline. Do not overwrite this file with an engine export.",
      );
    }
    if (doc.activeSequence !== null) {
      const seq = await inspectSequence(page, doc.activeSequence);
      const time = seq.playhead ?? 0;
      const rate = seq.settings.frame_rate;
      const selected = new Set(seq.selection);
      const clips = tracks(seq).flatMap((t) =>
        t.items
          .filter(
            (c) => selected.has(c.clip) || (c.start <= time && c.end > time),
          )
          .map((c) => ({
            clip: c.clip,
            item: c.item,
            name: c.name.slice(0, 90),
            track: t.name.slice(0, 48),
            startFrame: c.startFrame,
            endFrame: c.endFrame,
            selected: selected.has(c.clip),
          })),
      );
      const subtitleData = captions.safeParse(
        await page.execute("captions.list", {}),
      ).data;
      if (subtitleData?.tracks.length) {
        structured.captions = subtitleData.tracks
          .flatMap((track) =>
            track.captions
              .filter(
                (cue) =>
                  subtitleData.selection?.includes(cue.id) ||
                  (cue.start <= time && cue.end > time),
              )
              .map((cue) => ({
                id: cue.id,
                track: track.name.slice(0, 48),
                start: cue.start,
                end: cue.end,
                text: cue.text.slice(0, 220),
              })),
          )
          .slice(0, 8);
      }
      structured.sequence = {
        id: seq.id,
        name: seq.name.slice(0, 120),
        width: seq.settings.width,
        height: seq.settings.height,
        frameRate: rate,
        frames: seq.durationFrames,
        playheadTicks: time,
        videoTracks: seq.video.length,
        audioTracks: seq.audio.length,
        selected: seq.selection.slice(0, 64),
        transitions: seq.transitionSelection.slice(0, 64),
        clips: clips.slice(0, 20),
        markers: seq.markers
          .slice(0, 12)
          .map((m) => ({ start: m.start, name: m.name.slice(0, 80) })),
      };
      lines.push(
        `Sequence ${seq.name.slice(0, 120)} (#${seq.id}), ${seq.durationFrames} frames at ${rate.num}/${rate.den} fps. Playhead ${seconds(time)}. ${selected.size} clips selected.`,
      );
      for (const c of clips.slice(0, 8))
        lines.push(
          `${c.track} #${c.clip} ${c.name}, frames ${c.startFrame} to ${c.endFrame}${c.selected ? " (selected)" : ""}`,
        );
    }
    return { text: lines.join("\n"), structured };
  },
};
