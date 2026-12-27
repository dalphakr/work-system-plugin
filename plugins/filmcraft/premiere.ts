import {
  child,
  children,
  JsonSource,
  one,
  optional,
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

function value(node: Element, tag: string, fallback?: number) {
  const field = optional(node, tag);
  if (!field && fallback !== undefined) return fallback;
  requireValue(field && /^\d+$/.test(field.textContent));
  return tick(Number(field.textContent));
}

// Premiere v45 uses local numeric IDs and separate persistent UIDs.
// Resolve only root objects. Project panel state has its own ID scope.
export function premiere(text: string): Plan {
  const xml = new Xml(text, "PremiereData");
  const objects = new Map<string, Element>(),
    counts = new Map<string, number>();
  for (const e of xml.root.children) {
    for (const key of ["ObjectUID", "ObjectID"]) {
      const id = e.getAttribute(key);
      if (!id) continue;
      requireValue(!objects.has(id), "Duplicate Premiere object.");
      objects.set(id, e);
    }
  }
  for (const e of xml.root.querySelectorAll("[ObjectRef]")) {
    const id = e.getAttribute("ObjectRef") ?? "";
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  function resolve(e: Element, tag?: string) {
    const k = e.getAttribute("ObjectRef") ?? e.getAttribute("ObjectURef");
    const ref = k && objects.get(k);
    requireValue(
      ref && (!tag || ref.tagName === tag),
      "Invalid Premiere reference.",
    );
    return ref;
  }
  const project = resolve(
    one(
      children(xml.root, "Project").filter((p) => p.hasAttribute("ObjectRef")),
    ),
    "Project",
  );
  requireValue(
    xml.root.getAttribute("Version") === "3" &&
      project.getAttribute("Version") === "45",
    "This Premiere project version has not been verified for editing.",
  );
  const sequences = children(xml.root, "Sequence").filter((e) =>
    e.hasAttribute("ObjectUID"),
  );
  requireValue(
    sequences.length > 0 && sequences.length <= 64,
    "This Premiere project needs a timeline.",
  );
  const seen = new Set<Element>();
  const graph = sequences.map(() => new Set<number>());
  const result = sequences.map((s, index) => {
    const links = new Map<string, string>();
    for (const l of s.querySelectorAll(
      "PersistentGroupContainer > LinkContainer > Links > Link",
    )) {
      const group = resolve(l, "Link");
      for (const ref of group.querySelectorAll(
        "TrackItemGroup > TrackItems > TrackItem",
      )) {
        const k = ref.getAttribute("ObjectRef");
        requireValue(k && !links.has(k));
        links.set(k, `${index}:${group.getAttribute("ObjectID")}`);
      }
    }
    const groups = children(child(s, "TrackGroups"), "TrackGroup").map((g) =>
      resolve(child(g, "Second")),
    );
    const video = one(groups.filter((g) => g.tagName === "VideoTrackGroup"));
    const step = value(child(video, "TrackGroup"), "FrameRate");
    const rect = child(video, "FrameRect").textContent.split(",").map(Number);
    const width = rect[2] ?? 0,
      height = rect[3] ?? 0;
    const lanes: Lane[] = [];
    for (const g of groups) {
      const audio = g.tagName === "AudioTrackGroup";
      if (!audio && g !== video) continue;
      const kind = audio ? "Audio" : "Video";
      const tracks = optional(child(g, "TrackGroup"), "Tracks");
      if (!tracks) continue;
      for (const [n, ref] of children(tracks, "Track").entries()) {
        requireValue(Number(ref.getAttribute("Index")) === n);
        const track = child(resolve(ref, `${kind}ClipTrack`), "ClipTrack");
        const props = child(track, "Track");
        const locked =
          optional(props, "IsLocked")?.textContent === "true" ||
          !!track.querySelector("TransitionItems TrackItem");
        const clips: Clip[] = [];
        for (const item of track.querySelectorAll(
          "ClipItems > TrackItems > TrackItem",
        )) {
          const el = resolve(item, `${kind}ClipTrackItem`);
          requireValue(!seen.has(el));
          seen.add(el);
          const id = item.getAttribute("ObjectRef") ?? "";
          const core = child(el, "ClipTrackItem"),
            timing = child(core, "TrackItem");
          const sub = resolve(child(core, "SubClip"), "SubClip");
          const instance = resolve(child(sub, "Clip"), `${kind}Clip`);
          const source = child(instance, "Clip");
          const original = resolve(child(source, "Source"));
          const targetRef = original.querySelector("SequenceSource > Sequence");
          let target: number | undefined;
          if (targetRef) {
            target = sequences.indexOf(resolve(targetRef, "Sequence"));
            requireValue(target >= 0);
            graph[index]?.add(target);
          }
          const start = value(timing, "Start", 0),
            end = value(timing, "End");
          const source_in = value(source, "InPoint", 0),
            out = value(source, "OutPoint");
          const duration = tick(end - start);
          const len = optional(original, "OriginalDuration")?.textContent;
          const length =
            len && /^\d+$/.test(len)
              ? Math.min(Number.MAX_SAFE_INTEGER, Number(len))
              : out;
          const chain = core.querySelector("ComponentOwner > Components");
          const protectedClip =
            locked ||
            [sub, instance].some(
              (o) => counts.get(o.getAttribute("ObjectID") ?? "") !== 1,
            ) ||
            !!core.querySelector(
              "HeadTransition,TailTransition,TimeRemapping",
            ) ||
            !!source.querySelector(
              "TimeRemapping,PlaybackSpeed,FrameHold,Reverse",
            ) ||
            !chain ||
            !!resolve(chain).querySelector("ComponentChain > Components > *") ||
            ![
              "VideoMediaSource",
              "AudioMediaSource",
              "VideoSequenceSource",
              "AudioSequenceSource",
            ].includes(original.tagName) ||
            duration !== out - source_in ||
            length < out ||
            [start, end, source_in, out].some((t) => t % step !== 0);
          const clip: Clip = {
            movable: !audio && n > 0 && start > 0,
            name: child(sub, "Name").textContent,
            link: links.get(id),
            start,
            duration,
            source_in,
            length: Math.max(length, tick(source_in + duration)),
            target,
            enabled: optional(core, "Enabled")?.textContent !== "false",
          };
          links.delete(id);
          if (!protectedClip)
            clip.write = (next) => {
              const changes = [];
              const nextEnd = next.start + next.duration;
              const nextOut = next.source_in + next.duration;
              // Keep a nested razor cut within the nested sequence's duration.
              requireValue(nextOut <= length, unsafe);
              if (next.start !== start)
                changes.push(
                  xml.leaf(child(timing, "Start"), String(next.start)),
                );
              if (nextEnd !== end)
                changes.push(xml.leaf(child(timing, "End"), String(nextEnd)));
              if (next.source_in !== source_in)
                changes.push(
                  xml.leaf(child(source, "InPoint"), String(next.source_in)),
                );
              if (nextOut !== out)
                changes.push(
                  xml.leaf(child(source, "OutPoint"), String(nextOut)),
                );
              return changes;
            };
          clips.push(clip);
        }
        lanes.push({
          name: optional(props, "Name")?.textContent || `${kind} ${n + 1}`,
          audio,
          clips,
          locked,
          muted: optional(props, "IsMuted")?.textContent === "true",
        });
      }
    }
    requireValue(!links.size, "Unresolved Premiere links.");
    const markers: Mark[] = [];
    const owner = s.querySelector("MarkerOwner > Markers");
    if (owner)
      for (const entry of resolve(owner, "Markers").querySelectorAll(
        "Markers > Marker > Second",
      )) {
        const node = child(resolve(entry, "Marker"), "DVAMarker");
        const json = new JsonSource(node.textContent);
        const m = (
          json.root as {
            DVAMarker: {
              mName?: string;
              mType?: string;
              mStartTime: { ticks: number };
              mDuration?: { ticks: number };
            };
          }
        ).DVAMarker;
        const mark: Mark = {
          name: String(m.mName ?? ""),
          start: tick(m.mStartTime.ticks),
          duration: tick(m.mDuration?.ticks ?? 0),
        };
        if (typeof m.mName === "string" && m.mType === "Comment") {
          mark.rename = (name) => {
            // Patch only the JSON string, never the surrounding DVA payload.
            const leaf = xml.leaf(node, "");
            const edit = json.change(m, "mName", name);
            requireValue(leaf.before === node.textContent, unsafe);
            return {
              at: leaf.at + edit.at,
              before: edit.before,
              after: edit.after
                .replaceAll("&", "&amp;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;"),
            };
          };
        }
        markers.push(mark);
      }
    const props = s.querySelector("Node > Properties");
    const zero = props ? value(props, "MZ.ZeroPoint", 0) : 0;
    return {
      name: child(s, "Name").textContent,
      step,
      width,
      height,
      lanes,
      markers,
      start: Math.floor(zero / step),
      drop:
        (step === (second * 1001) / 30000 &&
          props &&
          optional(props, "MZ.Sequence.VideoTimeDisplayFormat")?.textContent ===
            "102") ||
        false,
    };
  });
  const visiting = new Set<number>(),
    done = new Set<number>();
  function visit(id: number) {
    if (done.has(id)) return;
    requireValue(!visiting.has(id), "Circular Premiere sequence.");
    visiting.add(id);
    for (const child of graph[id] ?? []) visit(child);
    done.add(id);
    visiting.delete(id);
  }
  for (const i of result.keys()) visit(i);
  const lastOpen = Array.from(project.getElementsByTagName("*"))
    .filter((e) => e.tagName.startsWith("MZ.PrefixKey.OpenSequenceGuidList."))
    .sort(
      (a, b) =>
        Number(b.tagName.split(".").at(-1)) -
        Number(a.tagName.split(".").at(-1)),
    )[0];
  const active = sequences.findIndex(
    (s) => s.getAttribute("ObjectUID") === lastOpen?.textContent,
  );
  return {
    sequences: result,
    active: Math.max(active, 0),
    label: "Premiere Pro",
  };
}
