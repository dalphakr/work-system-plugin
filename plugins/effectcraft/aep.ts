import {
  type Chunk,
  child,
  layersOf,
  named,
  patchField,
  requireField,
  view,
} from "./aep-tree.ts";

// Only read the model that this pinned engine serialized itself. Any field
// outside the explicitly matched edits must still compare exactly at save.
type Value = { t: string; v: number | number[] };
type Property = {
  match: string;
  value: Value;
  keys?: { time: number; value: Value; roving: boolean }[];
  children?: Property[];
};
type Layer = {
  id: number;
  switches: Record<string, boolean>;
  props: Property;
};
type Comp = {
  type: string;
  width: number;
  height: number;
  duration: number;
  work_area: number[];
  enable_motion_blur: boolean;
  background: number[];
  layers: Layer[];
};
type Model = { items: Record<string, { id: number; kind: Comp }> };

function model(data: Uint8Array): Model {
  const value = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(data),
    (_, v: unknown) => {
      // Never let JSON number rounding hide an unsupported tick or ID edit.
      if (typeof v === "number")
        requireField(
          Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER,
        );
      return v;
    },
  );
  for (const key of ["activeComp", "openComps", "compTimes"]) delete value[key];
  requireField(value.schema === 2 && value.items);
  return value;
}
function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function components(value: Value, count: number) {
  const values = Array.isArray(value.v) ? value.v : [value.v];
  requireField(
    value.t === (count === 1 ? "Scalar" : "Vec3") &&
      values.length === count &&
      values.every(Number.isFinite),
  );
  return values;
}
const transforms = [
  ["opacity", "ADBE Opacity", 1, 100],
  ["rotation", "ADBE Rotate Z", 1, 1],
  ["scale", "ADBE Scale", 3, 100],
  ["position", "ADBE Position", 3, 1],
] as const;
type Delta = (typeof transforms)[number];
type Write = (node: Chunk, offset: number, bytes: Uint8Array) => void;
function doubles(
  field: Delta,
  old: Value,
  next: Value,
  node: Chunk,
  offset: number,
  write: Write,
) {
  const [key, , dims, factor] = field;
  const a = components(old, dims),
    b = components(next, dims);
  const original = view(node.data);
  return a.map((v, i) => {
    const index = offset + 8 * i;
    const n = b[i];
    requireField(
      n !== undefined &&
        Math.abs(n) <= 1e6 &&
        original.getFloat64(index) * factor === v,
    );
    if (key === "opacity") requireField(n >= 0 && n <= 100);
    if (n !== v) {
      const bytes = new Uint8Array(8);
      view(bytes).setFloat64(0, n / factor);
      write(node, index, bytes);
    }
    return n - v;
  });
}

function property(
  layer: Chunk,
  field: Delta,
  before: Property,
  after: Property,
  write: Write,
) {
  const [key, match, dims] = field;
  const transform = named(child(layer, "tdgp"), "ADBE Transform Group", "tdgp");
  const entry = transform && named(transform, match, "tdbs");
  requireField(entry && view(child(entry, "tdsb").data).getUint32(0) === 1);
  const h = child(entry, "tdb4").data;
  const spatial = key === "position";
  requireField(
    h.length === 124 &&
      view(h).getUint16(0) === 0xdb99 &&
      h[2] === 0 &&
      h[3] === dims &&
      h[7] === (spatial ? 3 : 0),
  );
  requireField(
    ![76, 77, 119, 120].some((i) => h[i]) &&
      !entry.children.some((n) => n.tag === "Utf8" || n.tag === "string"),
  );
  const keys = before.keys ?? [];
  requireField(keys.length === (after.keys?.length ?? 0));
  if (!keys.length) {
    requireField(
      h[68] === 0 &&
        view(h).getUint8(5) & 1 &&
        !entry.children.some((n) => n.tag === "list"),
    );
    const data = child(entry, "cdat");
    requireField(data.data.length === (spatial ? 72 : 40 * dims));
    doubles(field, before.value, after.value, data, 0, write);
    after.value = before.value;
    return;
  }
  requireField(
    h[68] === 1 &&
      !(view(h).getUint8(5) & 1) &&
      !entry.children.some((n) => n.tag === "cdat"),
  );
  const list = child(entry, "list");
  const lhd = view(child(list, "lhd3").data),
    data = child(list, "ldat");
  const stride = spatial ? 128 : 8 + 40 * dims;
  const scale = view(h).getUint32(12);
  requireField(
    lhd.byteLength === 52 &&
      lhd.getUint32(0) === 0xd00bee &&
      lhd.getUint32(8) === keys.length &&
      lhd.getUint32(16) === stride &&
      data.data.length === keys.length * stride &&
      scale > 0,
  );
  let translation: number[] | undefined;
  let last = -Infinity;
  for (const [index, k] of keys.entries()) {
    const next = after.keys?.[index];
    const pos = index * stride;
    const row = view(data.data);
    const ticks = row.getInt32(pos);
    requireField(
      next &&
        !k.roving &&
        !(row.getUint16(pos + 6) & 32) &&
        ticks > last &&
        k.time === next.time,
    );
    requireField(
      [1, 2, 3].includes(row.getUint8(pos + 4)) &&
        [1, 2, 3].includes(row.getUint8(pos + 5)),
    );
    // Exact time mappings only. In particular do not guess an NTSC frame snap.
    requireField(
      BigInt(k.time) * BigInt(scale) === BigInt(ticks) * 254016000000n,
    );
    last = ticks;
    const delta = doubles(
      field,
      k.value,
      next.value,
      data,
      pos + (spatial ? 56 : 8),
      write,
    );
    if (spatial) {
      // Non-rigid changes require recomputing arc lengths and Bezier data.
      requireField(!translation || same(delta, translation));
      translation = delta;
    }
    next.value = k.value;
  }
}

function layerChanges(layer: Chunk, old: Layer, next: Layer, write: Write) {
  requireField(old.id === next.id);
  const header = child(layer, "ldta");
  for (const [index, flags] of [
    [38, { solo: 8 }],
    [
      39,
      { video: 1, audio: 2, effects: 4, motion_blur: 8, locked: 32, shy: 64 },
    ],
  ] as const) {
    let value = view(header.data).getUint8(index);
    for (const [key, bit] of Object.entries(flags)) {
      const a = old.switches[key],
        b = next.switches[key];
      if (a === b) continue;
      requireField(
        typeof b === "boolean" &&
          Boolean(value & bit) === a &&
          (key === "locked" || !old.switches.locked),
      );
      value ^= bit;
      next.switches[key] = a;
    }
    if (value !== header.data[index])
      write(header, index, Uint8Array.of(value));
  }
  if (same(old.props, next.props)) return;
  requireField(!old.switches.locked && !old.switches.three_d);
  function find(parent: Property, match: string) {
    const found = parent.children?.filter((node) => node.match === match);
    requireField(found?.length === 1 && found[0]);
    return found[0];
  }
  const oldProps = find(old.props, "transform"),
    newProps = find(next.props, "transform");
  for (const field of transforms) {
    const a = find(oldProps, field[0]),
      b = find(newProps, field[0]);
    if (!same(a, b)) property(layer, field, a, b, write);
  }
}
function composition(header: Chunk, old: Comp, next: Comp, write: Write) {
  const data = view(header.data);
  if (old.enable_motion_blur !== next.enable_motion_blur) {
    const flags = data.getUint8(139);
    requireField(
      typeof next.enable_motion_blur === "boolean" &&
        old.enable_motion_blur === Boolean(flags & 8),
    );
    write(header, 139, Uint8Array.of(flags ^ 8));
    next.enable_motion_blur = old.enable_motion_blur;
  }
  if (!same(old.background, next.background)) {
    requireField(next.background.length === 3 && old.background.length === 3);
    const rgb = next.background.map((v, i) => {
      const n = Math.round(v * 255);
      requireField(
        n >= 0 &&
          n <= 255 &&
          Math.fround(v) === Math.fround(n / 255) &&
          Math.fround(old.background[i] ?? NaN) ===
            Math.fround(data.getUint8(52 + i) / 255),
      );
      return n;
    });
    write(header, 52, Uint8Array.from(rgb));
    next.background = old.background;
  }
  if (!same(old.work_area, next.work_area)) {
    const [start, end] = next.work_area;
    requireField(
      next.work_area.length === 2 &&
        start !== undefined &&
        end !== undefined &&
        start >= 0 &&
        end > start &&
        end <= old.duration,
    );
    const scale = BigInt(data.getUint32(8));
    requireField(
      scale > 0n &&
        BigInt(old.duration) * scale ===
          BigInt(data.getUint32(44)) * 254016000000n,
    );
    for (const [i, time] of [start, end].entries()) {
      const pos = i === 0 ? 28 : 36;
      const was = data.getUint32(pos);
      const prior = old.work_area[i];
      requireField(
        prior !== undefined &&
          (i === 1 && was === 0xffffffff
            ? prior === old.duration
            : BigInt(prior) * scale === BigInt(was) * 254016000000n),
      );
      if (time === prior) continue;
      const scaled = BigInt(time) * scale;
      requireField(scaled % 254016000000n === 0n);
      const units = Number(scaled / 254016000000n);
      requireField(units < 0xffffffff);
      const bytes = new Uint8Array(4);
      view(bytes).setUint32(0, units);
      write(header, pos, bytes);
    }
    next.work_area = old.work_area;
  }
}

// Each capture is a pure function of the opened source and the latest complete
// editor state. The engine marking its private projection clean is not a host ack.
export function bindAfterEffects(
  bytes: Uint8Array,
  xml: boolean,
  ids: number[],
  initial: Uint8Array,
) {
  const src = new Uint8Array(bytes);
  const records = layersOf(src, xml);
  const baseline = model(initial);
  requireField(
    ids.length > 0 &&
      records.length === ids.length &&
      new Set(ids).size === ids.length &&
      Object.values(baseline.items).filter((i) => i.kind.type === "Comp")
        .length === ids.length,
  );
  const bindings = records.map(({ header, layers }, i) => {
    const id = ids[i];
    requireField(id !== undefined);
    const item = baseline.items[id];
    requireField(
      item &&
        item.id === id &&
        item.kind.type === "Comp" &&
        item.kind.layers.length === layers.length &&
        item.kind.width === view(header.data).getUint16(140) &&
        item.kind.height === view(header.data).getUint16(142),
    );
    for (const [j, layer] of layers.entries()) {
      const flags = view(child(layer, "ldta").data).getUint8(39);
      requireField(item.kind.layers[j]?.switches.video === Boolean(flags & 1));
    }
    return { header, layers, id, old: item.kind };
  });
  return (encoded: Uint8Array) => {
    const next = model(encoded);
    const output = src.slice();
    const write: Write = (n, index, b) => patchField(output, xml, n, index, b);
    for (const { header, layers, id, old } of bindings) {
      const current = next.items[id]?.kind;
      requireField(
        current?.type === "Comp" && current.layers.length === layers.length,
      );
      composition(header, old, current, write);
      for (const [j, layer] of layers.entries()) {
        const a = old.layers[j],
          b = current.layers[j];
        requireField(a && b);
        if (!same(a, b)) layerChanges(layer, a, b, write);
      }
    }
    if (!same(baseline, next))
      throw Error(
        "This edit cannot be saved without changing other After Effects data.",
      );
    return output;
  };
}
