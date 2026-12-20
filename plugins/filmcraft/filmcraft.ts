import type {
  CraftAdapter,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { importingMedia } from "./media.ts";
import { bindProject, linkedProject, open, save, summary } from "./project.ts";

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
const anchor = z.object({
  sequence: id,
  time: z.number().nonnegative(),
  clips: z.array(id).max(64),
  transitions: z.array(id).max(64),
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
const item = z.object({ name: z.string(), item: id, type: z.string() });
const bin = z.object({ children: z.array(z.unknown()) });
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
function projectItems(root: unknown) {
  const pending = [root];
  const items = [];
  while (pending.length) {
    const value = pending.pop();
    const folder = bin.safeParse(value);
    if (folder.success) {
      for (const child of folder.data.children) pending.push(child);
    } else {
      const entry = item.safeParse(value);
      if (entry.success) items.push(entry.data);
    }
  }
  return items.reverse();
}

export const filmcraft: CraftAdapter = {
  id: "filmcraft",
  title: "FilmCraft",
  emptyTitle: "No FilmCraft projects yet",
  formats: { fcproj: { save: "app" } },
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
  readOnly(active) {
    const canvas = document.getElementById("filmcraft_canvas");
    if (canvas) canvas.dataset.readOnly = String(active);
  },
  async encode() {
    throw new Error("Only native .fcproj saves are supported.");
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
      `${structured.file} is open in FilmCraft with ${items.length} project items.`,
    ];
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
