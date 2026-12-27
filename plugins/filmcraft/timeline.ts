import { z } from "zod";
import { type Change, requireValue } from "./source.ts";

export const second = 254016000000;
export const unsafe =
  "This edit cannot be saved in the original format. Undo it to keep editing.";
export function tick(value: number) {
  requireValue(
    Number.isSafeInteger(value) && value >= 0,
    "Time outside the exact editing range.",
  );
  return value;
}
export function rate(step: number) {
  requireValue(tick(step) >= second / 240 && step <= second);
  let a = second,
    b = step;
  while (b) [a, b] = [b, a % b];
  return { num: second / a, den: step / a };
}
export type Range = { start: number; duration: number; source_in: number };
export type Clip = Range & {
  name: string;
  link?: string;
  enabled?: boolean;
  length: number;
  target?: number;
  movable?: boolean;
  write?: (next: Range) => Change[];
};
export type Lane = {
  audio: boolean;
  name: string;
  clips: Clip[];
  locked?: boolean;
  muted?: boolean;
  rename?: (next: string) => Change;
};
export type Mark = {
  name: string;
  start: number;
  duration: number;
  rename?: (next: string) => Change;
};
export type Sequence = {
  name: string;
  step: number;
  width: number;
  height: number;
  lanes: Lane[];
  markers: Mark[];
  drop?: boolean;
  start?: number;
};
export type Plan = { sequences: Sequence[]; active: number; label: string };
export function writable(plan: Plan) {
  return plan.sequences.some(
    (s) =>
      s.markers.some((m) => m.rename) ||
      s.lanes.some(
        (t) => !t.locked && (t.rename || t.clips.some((c) => c.write)),
      ),
  );
}
export function checkPlan(plan: Plan) {
  requireValue(
    plan.sequences.length > 0 &&
      plan.sequences.length <= 64 &&
      plan.sequences[plan.active],
    "No supported sequence found.",
  );
  let total = 0;
  for (const seq of plan.sequences) {
    rate(seq.step);
    requireValue(
      seq.lanes.length <= 256 &&
        tick(seq.width) > 0 &&
        tick(seq.height) > 0 &&
        seq.width <= 8192 &&
        seq.height <= 8192,
    );
    for (const lane of seq.lanes) {
      let end = 0;
      for (const c of lane.clips) {
        requireValue(
          ++total <= 10000 &&
            tick(c.start) >= end &&
            tick(c.duration) > 0 &&
            tick(c.source_in + c.duration) <= tick(c.length),
        );
        end = tick(c.start + c.duration);
      }
    }
    for (const m of seq.markers) tick(m.start + m.duration);
    // The engine orders markers by start when editing. Preserve the
    // binding to each original element while matching that stable order.
    seq.markers.sort((a, b) => a.start - b.start);
  }
  return plan;
}

// Build only the editing view. Foreign URLs never enter the engine's
// blob table. Unsupported metadata lives exclusively in the source.
export function workspace(plan: Plan, seed: string) {
  const doc = JSON.parse(seed);
  const example = doc.project.items[doc.view.active_sequence].kind.Sequence;
  const items: Record<number, unknown> = {};
  const root: { Item: number }[] = [];
  let next = plan.sequences.length + 1;
  const links = new Map<string, number>();
  function put(id: number, name: string, kind: unknown) {
    items[id] = { id, name, label: "Iris", kind, metadata: {}, created: id };
    root.push({ Item: id });
  }
  for (const [index, s] of plan.sequences.entries()) {
    const sequence = structuredClone(example);
    const frame_rate = rate(s.step);
    Object.assign(sequence.settings, {
      frame_rate,
      width: s.width,
      height: s.height,
      drop_frame: s.drop ?? false,
      preset: s.name,
    });
    sequence.start_timecode = s.start ?? 0;
    sequence.video_tracks = [];
    sequence.audio_tracks = [];
    put(index + 1, s.name, { Sequence: sequence });
    for (const lane of s.lanes) {
      const kind = lane.audio ? "audio_tracks" : "video_tracks";
      const t = structuredClone(example[kind][0]);
      Object.assign(t, {
        id: next++,
        name: lane.name,
        locked: !!lane.locked,
        muted: !!lane.muted,
        enabled: !lane.muted,
      });
      sequence[kind].push(t);
      for (const c of lane.clips) {
        const item = c.target !== undefined ? c.target + 1 : next++;
        if (c.target === undefined)
          put(item, c.name, {
            Media: {
              media: {
                File: {
                  path: `Offline/source-${item}.${lane.audio ? "wav" : "mov"}`,
                },
              },
              info: {
                name: c.name,
                kind: lane.audio ? "AudioOnly" : "Movie",
                duration: c.length,
                video: lane.audio
                  ? null
                  : {
                      width: s.width,
                      height: s.height,
                      frame_rate,
                      par: [1, 1],
                      codec: "",
                      pixel_format: "",
                      color: {
                        matrix: "Bt709",
                        transfer: "Bt709",
                        primaries: "Bt709",
                        range: "Limited",
                      },
                      has_alpha: false,
                      bitrate: null,
                    },
                audio_streams: lane.audio
                  ? [
                      {
                        sample_rate: 48000,
                        channels: 2,
                        codec: "",
                        bits_per_sample: null,
                      },
                    ]
                  : [],
                container: "",
                start_timecode: null,
                file_size: null,
              },
              interpret: {
                frame_rate: null,
                par: null,
                ignore_alpha: false,
                invert_alpha: false,
              },
              mark_in: null,
              mark_out: null,
              markers: [],
              offline: true,
              proxy: null,
            },
          });
        if (c.link && !links.has(c.link)) links.set(c.link, next++);
        t.items.push({
          id: next++,
          item,
          name: c.name,
          label: "Iris",
          start: c.start,
          duration: c.duration,
          source_in: c.source_in,
          speed: 1,
          reverse: false,
          enabled: c.enabled ?? true,
          link: c.link ? links.get(c.link) : null,
          group: null,
          effects: [],
          markers: [],
          gain_db: 0,
          frame_hold: null,
          scale_to_frame: false,
        });
      }
    }
    sequence.markers = s.markers.map((m) => ({
      id: next++,
      start: m.start,
      duration: m.duration,
      name: m.name,
      comment: "",
      kind: "Comment",
      color: "Green",
    }));
  }
  doc.project.items = items;
  doc.project.root.children = root;
  doc.project.next_id = next;
  doc.view.active_sequence = plan.active + 1;
  doc.view.open_sequences = plan.sequences.map((_, i) => i + 1);
  return JSON.stringify(doc);
}

const time = z.number().int().nonnegative().safe();
const clip = z.looseObject({
  id: time,
  item: time,
  start: time,
  duration: time,
  source_in: time,
  link: time.nullable(),
});
const track = z.looseObject({ name: z.string(), items: z.array(clip) });
const sequence = z.looseObject({
  video_tracks: z.array(track),
  audio_tracks: z.array(track),
  markers: z.array(z.looseObject({ id: time, name: z.string() })),
});
const envelope = z.object({
  format: z.literal("filmcraft.project"),
  schema_version: z.literal(19),
  project: z.looseObject({ items: z.record(z.string(), z.unknown()) }),
});
function project(text: string) {
  return envelope.parse(JSON.parse(text)).project;
}
function getSequence(value: ReturnType<typeof project>, i: number) {
  return z
    .object({ kind: z.object({ Sequence: sequence }) })
    .parse(value.items[String(i + 1)]).kind.Sequence;
}
function lanes(s: Sequence, a: ReturnType<typeof getSequence>) {
  let video = 0,
    audio = 0;
  return s.lanes.map((l) =>
    l.audio ? a.audio_tracks[audio++] : a.video_tracks[video++],
  );
}
function same(a: unknown, b: unknown) {
  requireValue(JSON.stringify(a) === JSON.stringify(b), unsafe);
}
function range(c: Range) {
  return {
    start: tick(c.start),
    duration: tick(c.duration),
    source_in: tick(c.source_in),
  };
}
function label(s: string) {
  requireValue(s.trim() && s.length <= 512 && !/[\p{Cc}]/u.test(s), unsafe);
  return s;
}
// Compare complete normalized project snapshots, including fields that
// sequence.inspect omits (effects, bins, markers, mixer, settings, etc.).
export function edits(plan: Plan, initial: string, actual: string) {
  const expected = project(initial),
    after = project(actual);
  const changes: Change[] = [];
  for (const [i, s] of plan.sequences.entries()) {
    const orig = getSequence(expected, i),
      now = getSequence(after, i);
    const rows = lanes(s, orig),
      current = lanes(s, now);
    for (const [j, l] of s.lanes.entries()) {
      const a = rows[j],
        b = current[j];
      requireValue(
        a &&
          b &&
          a.items.length === l.clips.length &&
          b.items.length === a.items.length,
        unsafe,
      );
      requireValue(a.name === l.name, unsafe);
      if (a.name !== b.name) {
        requireValue(!l.locked && l.rename, unsafe);
        changes.push(l.rename(label(b.name)));
        a.name = b.name;
      }
      for (const [k, c] of l.clips.entries()) {
        const x = a.items[k],
          y = b.items[k];
        requireValue(x && y && x.id === y.id, unsafe);
        same(range(x), range(c));
        if (
          x.start === y.start &&
          x.source_in === y.source_in &&
          x.duration === y.duration
        )
          continue;
        requireValue(
          !l.locked &&
            c.write &&
            y.duration > 0 &&
            y.source_in + y.duration <= c.length,
          unsafe,
        );
        const aligned = [y.start, y.duration, y.source_in].every(
          (t) => t % s.step === 0,
        );
        requireValue(aligned, unsafe);
        // Only permit a changed edge at a cut shared with its unchanged
        // neighbor identity. Preserve terminal boundaries and every gap.
        const prev = l.clips[k - 1],
          next = l.clips[k + 1];
        if (
          c.movable &&
          y.duration === x.duration &&
          y.source_in === x.source_in &&
          y.start !== x.start
        ) {
          requireValue(
            !prev &&
              !next &&
              !c.link &&
              s.lanes.some(
                (other) =>
                  other !== l &&
                  other.clips.some(
                    (item) =>
                      item.start + item.duration >=
                      Math.max(c.start, y.start) + c.duration,
                  ),
              ),
            unsafe,
          );
        } else {
          if (y.start !== x.start) {
            const left = b.items[k - 1];
            requireValue(
              prev &&
                left &&
                prev.start + prev.duration === c.start &&
                left.start + left.duration === y.start,
              unsafe,
            );
          }
          if (y.start + y.duration !== x.start + x.duration) {
            requireValue(
              next &&
                next.start === c.start + c.duration &&
                b.items[k + 1]?.start === y.start + y.duration,
              unsafe,
            );
          }
        }
        changes.push(...c.write(range(y)));
        Object.assign(x, range(y));
      }
    }
    for (const [k, m] of s.markers.entries()) {
      const x = orig.markers[k],
        y = now.markers[k];
      requireValue(x && y && x.name === m.name && x.id === y.id, unsafe);
      if (x.name === y.name) continue;
      requireValue(m.rename, unsafe);
      changes.push(m.rename(label(y.name)));
      x.name = y.name;
    }
    // zod returns typed copies. Compare those, then exclude only this
    // verified sequence payload from the outer project comparison.
    same(orig, now);
    const item = expected.items[String(i + 1)];
    requireValue(item && typeof item === "object");
    Reflect.set(item, "kind", {
      Sequence: (after.items[String(i + 1)] as { kind: { Sequence: unknown } })
        .kind.Sequence,
    });
  }
  // Undo may keep the monotonic ID allocator advanced.
  expected.next_id = after.next_id;
  same(expected, after);
  return changes;
}
