// TrueType subset for the pinned, static Gothic A1 Regular face. No document
// or system font ever enters this reader. Keep the original hinted outlines.
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.length);
const padded = (n: number) => (n + 3) & ~3;
const power = (n: number) => 2 ** Math.floor(Math.log2(n));

function checksum(bytes: Uint8Array) {
  let sum = 0;
  for (const [i, b] of bytes.entries())
    sum = (sum + (b << (24 - 8 * (i % 4)))) >>> 0;
  return sum;
}

function sfnt(tables: Map<string, Uint8Array>) {
  const count = tables.size;
  let offset = 12 + 16 * count;
  const out = new Uint8Array(
    offset + [...tables.values()].reduce((n, buf) => n + padded(buf.length), 0),
  );
  const v = view(out);
  v.setUint32(0, 0x10000);
  v.setUint16(4, count);
  v.setUint16(6, 16 * power(count));
  v.setUint16(8, Math.log2(power(count)));
  v.setUint16(10, 16 * (count - power(count)));
  let entry = 12;
  let adjustment = 0;
  for (const name of [...tables.keys()].sort()) {
    const data = tables.get(name);
    if (!data) throw Error("Missing font table.");
    if (name === "head") adjustment = offset + 8;
    out.set(new TextEncoder().encode(name), entry);
    v.setUint32(entry + 4, checksum(data));
    v.setUint32(entry + 8, offset);
    v.setUint32(entry + 12, data.length);
    out.set(data, offset);
    entry += 16;
    offset += padded(data.length);
  }
  v.setUint32(adjustment, 0xb1b0afba - checksum(out));
  return out;
}

// Format 4, one delta per contiguous run. The first N glyphs after .notdef
// are the N requested codepoints in sorted order.
function mapping(codes: number[]) {
  const runs: { start: number; end: number; delta: number }[] = [];
  for (const [i, cp] of codes.entries()) {
    const last = runs.at(-1);
    if (last && cp === last.end + 1) last.end = cp;
    else runs.push({ start: cp, end: cp, delta: i + 1 - cp });
  }
  runs.push({ start: 65535, end: 65535, delta: 1 });
  const n = runs.length;
  const data = new Uint8Array(28 + 8 * n);
  const v = view(data);
  v.setUint16(2, 1);
  v.setUint16(4, 3);
  v.setUint16(6, 1);
  v.setUint32(8, 12);
  v.setUint16(12, 4);
  v.setUint16(14, data.length - 12);
  v.setUint16(18, n * 2);
  v.setUint16(20, 2 * power(n));
  v.setUint16(22, Math.log2(power(n)));
  v.setUint16(24, 2 * (n - power(n)));
  for (const [i, run] of runs.entries()) {
    v.setUint16(26 + 2 * i, run.end);
    v.setUint16(28 + 2 * n + 2 * i, run.start);
    v.setUint16(28 + 4 * n + 2 * i, run.delta);
  }
  return data;
}

export function hangulSubset(font: Uint8Array, codes: number[]) {
  const input = view(font);
  const src = new Map<string, Uint8Array>();
  for (let i = 12; i < 12 + input.getUint16(4) * 16; i += 16) {
    const offset = input.getUint32(i + 8);
    src.set(
      String.fromCharCode(...font.subarray(i, i + 4)),
      font.subarray(offset, offset + input.getUint32(i + 12)),
    );
  }
  function table(name: string) {
    const data = src.get(name);
    if (!data) throw Error("Incomplete GridCraft PDF font.");
    return data;
  }
  const cmap = view(table("cmap"));
  // The first subtable in this face is Unicode BMP, format 4.
  const base = cmap.getUint32(8);
  const segments = cmap.getUint16(base + 6) / 2;
  function lookup(cp: number) {
    for (let i = 0; i < segments; i++) {
      const end = base + 14 + i * 2;
      if (cp > cmap.getUint16(end)) continue;
      const start = cmap.getUint16(end + 2 + segments * 2);
      if (cp < start) return 0;
      const delta = cmap.getInt16(end + 2 + segments * 4);
      const pos = end + 2 + segments * 6;
      const off = cmap.getUint16(pos);
      const g = off ? cmap.getUint16(pos + off + 2 * (cp - start)) : cp;
      return g ? (g + delta) & 65535 : 0;
    }
    return 0;
  }
  const ids = [0, ...codes.map(lookup)];
  if (ids.slice(1).includes(0)) throw Error("A Korean glyph is unavailable.");
  const mapped = new Map(ids.map((id, i) => [id, i]));
  const glyphs: Uint8Array[] = [];
  const loca = view(table("loca"));
  const glyf = table("glyf");
  let length = 0;
  // Hangul syllables in Gothic A1 are composites. Include their components
  // recursively and rewrite each component reference to its new glyph ID.
  for (const id of ids) {
    const glyph = new Uint8Array(
      glyf.subarray(loca.getUint32(id * 4), loca.getUint32(id * 4 + 4)),
    );
    const v = view(glyph);
    if (glyph.length && v.getInt16(0) < 0) {
      let offset = 10;
      for (;;) {
        const flags = v.getUint16(offset);
        const child = v.getUint16(offset + 2);
        let gid = mapped.get(child);
        if (gid === undefined) {
          gid = ids.length;
          ids.push(child);
          mapped.set(child, gid);
        }
        v.setUint16(offset + 2, gid);
        if (!(flags & 32)) break;
        offset +=
          4 +
          (flags & 1 ? 4 : 2) +
          (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0);
      }
    }
    glyphs.push(glyph);
    length += padded(glyph.length);
  }
  const data = new Uint8Array(length);
  const positions = new DataView(new ArrayBuffer((ids.length + 1) * 4));
  const metrics = new DataView(new ArrayBuffer(ids.length * 4));
  const original = view(table("hmtx"));
  const metricCount = view(table("hhea")).getUint16(34);
  let cursor = 0;
  for (const [i, id] of ids.entries()) {
    const glyph = glyphs[i];
    if (!glyph) throw Error("Missing Korean outline.");
    data.set(glyph, cursor);
    cursor += padded(glyph.length);
    positions.setUint32(4 * i + 4, cursor);
    metrics.setUint16(
      i * 4,
      original.getUint16(4 * Math.min(id, metricCount - 1)),
    );
    metrics.setInt16(
      i * 4 + 2,
      original.getInt16(
        id < metricCount
          ? id * 4 + 2
          : metricCount * 4 + (id - metricCount) * 2,
      ),
    );
  }
  const out = new Map<string, Uint8Array>();
  for (const key of ["name", "cvt ", "prep", "fpgm", "gasp"])
    out.set(key, table(key));
  function copy(key: string, size?: number) {
    const bytes = new Uint8Array(table(key).subarray(0, size));
    out.set(key, bytes);
    return view(bytes);
  }
  copy("head").setUint32(8, 0);
  copy("maxp").setUint16(4, ids.length);
  copy("hhea").setUint16(34, ids.length);
  copy("post", 32).setUint32(0, 0x30000);
  const os = copy("OS/2");
  os.setUint16(64, codes[0] ?? 0);
  os.setUint16(66, codes.at(-1) ?? 0);
  out.set("glyf", data);
  out.set("loca", new Uint8Array(positions.buffer));
  out.set("hmtx", new Uint8Array(metrics.buffer));
  out.set("cmap", mapping(codes));
  return sfnt(out);
}
