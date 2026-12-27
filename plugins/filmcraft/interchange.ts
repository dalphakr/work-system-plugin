import {
  child,
  children,
  JsonSource,
  one,
  requireValue,
  Xml,
} from "./source.ts";
import {
  type Clip,
  type Lane,
  type Mark,
  type Plan,
  second,
  tick,
  unsafe,
} from "./timeline.ts";

type Time = { OTIO_SCHEMA: string; rate: number; value: number };
type TimeRange = { OTIO_SCHEMA: string; start_time: Time; duration: Time };
type Reference = { OTIO_SCHEMA: string; available_range?: TimeRange };
type Item = {
  OTIO_SCHEMA: string;
  name: string;
  enabled?: boolean;
  source_range?: TimeRange;
  effects?: unknown[];
  markers?: unknown[];
  media_reference?: Reference;
  media_references?: Record<string, Reference>;
  active_media_reference_key?: string;
  in_offset?: Time;
  out_offset?: Time;
};
function frame(t: Time) {
  requireValue(
    t.OTIO_SCHEMA === "RationalTime.1" && Number.isFinite(t.rate) && t.rate > 0,
  );
  const step = Math.round(second / t.rate);
  requireValue(Math.abs(second / step - t.rate) < 1e-7);
  return tick(step);
}
function ticks(t: Time) {
  return tick(tick(t.value) * frame(t));
}
export function otio(text: string): Plan {
  const json = new JsonSource(text);
  const t = json.root as {
    OTIO_SCHEMA: string;
    name: string;
    global_start_time?: Time;
    tracks: Item & { children: (Item & { kind: string; children: Item[] })[] };
  };
  requireValue(
    t.OTIO_SCHEMA === "Timeline.1" &&
      t.tracks.OTIO_SCHEMA === "Stack.1" &&
      !t.tracks.source_range &&
      !t.tracks.effects?.length,
  );
  const rows = t.tracks.children;
  requireValue(Array.isArray(rows) && rows.length > 0 && rows.length <= 256);
  const first =
    t.global_start_time ??
    rows.flatMap((r) => r.children).find((i) => i.source_range)?.source_range
      ?.duration;
  requireValue(first);
  const step = frame(first);
  const lanes: Lane[] = rows.map((r, index) => {
    requireValue(
      r.OTIO_SCHEMA === "Track.1" &&
        !r.source_range &&
        (r.kind === "Audio" || r.kind === "Video"),
    );
    const audio = r.kind === "Audio";
    const clips: Clip[] = [];
    let pos = 0,
      handle = 0;
    for (const [i, item] of r.children.entries()) {
      const schema = item.OTIO_SCHEMA;
      if (schema === "Transition.1") {
        const prev = clips.at(-1);
        requireValue(
          prev &&
            item.in_offset &&
            item.out_offset &&
            r.children[i - 1]?.OTIO_SCHEMA.startsWith("Clip.") &&
            r.children[i + 1]?.OTIO_SCHEMA.startsWith("Clip."),
        );
        const into = ticks(item.in_offset);
        const out = ticks(item.out_offset);
        requireValue(into <= prev.duration);
        // The left out-point and the following in-point anchor this blend.
        // A roll at the *other* end may not move or shorten its handles.
        const write = prev.write;
        if (write)
          prev.write = (next) => {
            requireValue(
              next.start + next.duration === posAtCut &&
                next.source_in + next.duration === outAtCut &&
                next.duration >= into,
              unsafe,
            );
            return write(next);
          };
        const posAtCut = pos,
          outAtCut = prev.source_in + prev.duration;
        handle = out;
        continue;
      }
      if (schema === "Gap.1") {
        requireValue(item.source_range);
        pos = tick(pos + ticks(item.source_range.duration));
        continue;
      }
      requireValue(
        schema === "Clip.1" || schema === "Clip.2",
        "Nested or unknown OpenTimelineIO item.",
      );
      const key = item.active_media_reference_key ?? "DEFAULT_MEDIA";
      const ref =
        schema === "Clip.1"
          ? item.media_reference
          : item.media_references && Object.hasOwn(item.media_references, key)
            ? item.media_references[key]
            : undefined;
      const avail = ref?.available_range;
      const range = item.source_range ?? avail;
      requireValue(range?.OTIO_SCHEMA === "TimeRange.1" && ref);
      const base = avail ? ticks(avail.start_time) : 0;
      const duration = ticks(range.duration),
        source_in = tick(ticks(range.start_time) - base);
      const length = avail ? ticks(avail.duration) : tick(source_in + duration);
      const c: Clip = {
        name: item.name || "Clip",
        duration,
        source_in,
        start: pos,
        length,
        enabled: item.enabled,
      };
      const inBlend = r.children[i - 1]?.OTIO_SCHEMA === "Transition.1";
      const min = handle;
      handle = 0;
      if (
        item.source_range &&
        avail &&
        ref.OTIO_SCHEMA === "ExternalReference.1" &&
        !r.effects?.length &&
        !item.effects?.length &&
        !item.markers?.length &&
        frame(range.start_time) === step &&
        frame(range.duration) === step &&
        (!item.media_references ||
          Object.keys(item.media_references).length === 1)
      ) {
        c.write = (next) => {
          requireValue(
            !inBlend ||
              (next.start === c.start &&
                next.source_in === source_in &&
                next.duration >= min),
            unsafe,
          );
          const edits = [];
          if (next.duration !== duration)
            edits.push(
              json.change(range.duration, "value", tick(next.duration / step)),
            );
          if (next.source_in !== source_in)
            edits.push(
              json.change(
                range.start_time,
                "value",
                tick((base + next.source_in) / step),
              ),
            );
          return edits;
        };
      }
      clips.push(c);
      pos = tick(pos + duration);
    }
    return {
      clips,
      audio,
      name: r.name || `${r.kind} ${index + 1}`,
      muted: r.enabled === false,
      rename:
        typeof r.name === "string"
          ? (name) => json.change(r, "name", name)
          : undefined,
    };
  });
  return {
    label: "OpenTimelineIO",
    active: 0,
    sequences: [
      {
        name: t.name || "Timeline",
        width: 1920,
        height: 1080,
        step,
        lanes,
        markers: [],
        start: t.global_start_time
          ? tick(ticks(t.global_start_time) / step)
          : 0,
      },
    ],
  };
}

function seconds(raw: string | null) {
  const match = /^(\d{1,19})(?:\/(\d{1,10}))?s$/.exec(raw ?? "0s");
  requireValue(match?.[1]);
  const n = BigInt(match[1]) * BigInt(second),
    d = BigInt(match[2] ?? "1");
  requireValue(
    d > 0n && n % d === 0n,
    "FCPXML timing is outside the exact editing grid.",
  );
  return tick(Number(n / d));
}
function format(time: number) {
  let a = tick(time),
    b = second;
  while (b) [a, b] = [b, a % b];
  return a === second ? `${time / second}s` : `${time / a}/${second / a}s`;
}
export function fcpxml(text: string): Plan {
  const xml = new Xml(text, "fcpxml");
  requireValue(
    ["1.8", "1.9", "1.10", "1.11"].includes(
      xml.root.getAttribute("version") ?? "",
    ),
    "Unsupported Final Cut XML version.",
  );
  const resources = new Map<string, Element>();
  for (const node of child(xml.root, "resources").children) {
    const id = node.getAttribute("id");
    requireValue(id && !resources.has(id));
    resources.set(id, node);
  }
  const project = one(Array.from(xml.root.getElementsByTagName("project")));
  const s = child(project, "sequence"),
    spine = child(s, "spine");
  const fmt = resources.get(s.getAttribute("format") ?? "");
  requireValue(fmt?.tagName === "format");
  const step = seconds(fmt.getAttribute("frameDuration")),
    zero = seconds(s.getAttribute("tcStart"));
  const width = Number(fmt.getAttribute("width")),
    height = Number(fmt.getAttribute("height"));
  const video: Clip[] = [],
    audio: Clip[] = [],
    markers: Mark[] = [];
  const elements = Array.from(spine.children);
  let cursor = 0;
  for (const [index, node] of elements.entries()) {
    if (node.tagName === "transition") continue;
    const offset = node.getAttribute("offset");
    const start = offset ? tick(seconds(offset) - zero) : cursor;
    const duration = seconds(node.getAttribute("duration"));
    requireValue(
      duration && start >= cursor,
      "Unsupported overlapping or variable storyline.",
    );
    cursor = tick(start + duration);
    if (node.tagName === "gap") continue;
    const asset = resources.get(node.getAttribute("ref") ?? "");
    const direct = node.tagName === "asset-clip" && asset?.tagName === "asset";
    const source = seconds(node.getAttribute("start"));
    const base = direct ? seconds(asset.getAttribute("start")) : 0;
    const source_in = tick(source - base);
    const available = direct ? seconds(asset.getAttribute("duration")) : 0;
    const length = Math.max(available, tick(source_in + duration));
    const name =
      node.getAttribute("name") || asset?.getAttribute("name") || node.tagName;
    const c: Clip = {
      name,
      start,
      duration,
      source_in,
      length,
      enabled: node.getAttribute("enabled") !== "0",
    };
    const assetFmt = resources.get(asset?.getAttribute("format") ?? "");
    const editable =
      direct &&
      available >= source_in + duration &&
      assetFmt &&
      seconds(assetFmt.getAttribute("frameDuration")) === step &&
      elements[index - 1]?.tagName !== "transition" &&
      elements[index + 1]?.tagName !== "transition" &&
      Array.from(node.children).every((el) =>
        ["marker", "adjust-colorConform", "metadata", "note"].includes(
          el.tagName,
        ),
      );
    const marks = children(node, "marker");
    for (const m of marks) {
      const startAt = seconds(m.getAttribute("start"));
      if (
        startAt < source ||
        startAt >= source + duration ||
        !m.hasAttribute("value") ||
        node.querySelector("timeMap")
      )
        continue;
      markers.push({
        name: m.getAttribute("value") ?? "",
        start: start + startAt - source,
        duration: seconds(m.getAttribute("duration")),
        rename: (value) => xml.attr(m, "value", value),
      });
    }
    if (editable)
      c.write = (next) => {
        const edits = [];
        const nextIn = base + next.source_in;
        for (const m of marks) {
          const at = seconds(m.getAttribute("start"));
          requireValue(
            at >= nextIn &&
              at + seconds(m.getAttribute("duration")) <=
                nextIn + next.duration &&
              next.start - nextIn === start - source,
            unsafe,
          );
        }
        if (next.start !== start)
          edits.push(xml.attr(node, "offset", format(zero + next.start)));
        if (next.source_in !== source_in)
          edits.push(xml.attr(node, "start", format(nextIn)));
        if (next.duration !== duration)
          edits.push(xml.attr(node, "duration", format(next.duration)));
        return edits;
      };
    const v =
      !direct ||
      (asset.getAttribute("hasVideo") === "1" &&
        node.getAttribute("srcEnable") !== "audio");
    const a =
      direct &&
      asset.getAttribute("hasAudio") === "1" &&
      node.getAttribute("srcEnable") !== "video";
    requireValue(v || a);
    if (v && a) c.link = `asset-${index}`;
    if (v) video.push(c);
    if (a) audio.push(v ? { ...c, write: c.write ? () => [] : undefined } : c);
  }
  const lanes: Lane[] = [
    { audio: false, name: "Storyline", clips: video },
    { audio: true, name: "Audio", clips: audio },
  ];
  return {
    label: "Final Cut XML",
    active: 0,
    sequences: [
      {
        name: project.getAttribute("name") || "Timeline",
        width,
        height,
        step,
        lanes,
        markers,
        drop: s.getAttribute("tcFormat") === "DF",
        start: tick(zero / step),
      },
    ],
  };
}
