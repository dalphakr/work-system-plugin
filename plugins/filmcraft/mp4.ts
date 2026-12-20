// FilmCraft's web build writes AAC with the correct sample entry, encoder
// delay edit list and chunk offsets. Keep that track byte-for-byte and add a
// WebCodecs AVC track. Only consume the engine's own single-track M4A output.
type Bytes = Uint8Array<ArrayBuffer>;
const tag = (s: string) => new TextEncoder().encode(s);
const zero = (n: number) => new Uint8Array(n);
const matrix = () => words(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824);

function words(...values: number[]) {
  const data = zero(4 * values.length);
  const view = new DataView(data.buffer);
  values.forEach((value, i) => {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff)
      throw new Error("This movie exceeds the MP4 size or duration limit.");
    view.setUint32(i * 4, value);
  });
  return data;
}

function join(...chunks: Bytes[]) {
  const bytes = zero(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
function box(type: string, ...contents: Bytes[]) {
  return join(
    words(8 + contents.reduce((n, b) => n + b.length, 0)),
    tag(type),
    ...contents,
  );
}
function full(type: string, ...contents: Bytes[]) {
  return box(type, words(0), ...contents);
}
function table(type: string, values: number[]) {
  const data = zero(4 * values.length);
  const view = new DataView(data.buffer);
  values.forEach((v, i) => {
    view.setUint32(i * 4, v);
  });
  return full(
    type,
    ...(type === "stsz" ? [words(0)] : []),
    words(values.length),
    data,
  );
}

function child(bytes: Bytes, type: string, start = 8) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decode = new TextDecoder();
  let at = start;
  while (at + 8 <= bytes.length) {
    let size = view.getUint32(at);
    if (size === 1) size = Number(view.getBigUint64(at + 8));
    if (size < 8 || at + size > bytes.length) break;
    if (decode.decode(bytes.subarray(at + 4, at + 8)) === type)
      return bytes.subarray(at, at + size);
    at += size;
  }
  throw new Error("FilmCraft returned an incomplete audio track.");
}

export type Avc = {
  config: Bytes;
  samples: Bytes[];
  keys: number[];
  width: number;
  height: number;
  num: number;
  den: number;
};

export function movie(audio: Bytes, avc: Avc) {
  const { config, samples, keys, width, height, num, den } = avc;
  if (keys[0] !== 1 || !samples.length || config[0] !== 1)
    throw new Error("Couldn’t encode the first video frame.");
  const moov = child(audio, "moov", 0);
  const header = child(moov, "mvhd").slice();
  const hv = new DataView(header.buffer);
  const v1 = header[8] === 1;
  const scale = hv.getUint32(v1 ? 28 : 20);
  const duration = Math.round((samples.length * den * scale) / num);
  const trak = child(moov, "trak");
  const tkhd = child(trak, "tkhd");
  const id =
    new DataView(tkhd.buffer, tkhd.byteOffset, tkhd.length).getUint32(
      tkhd[8] === 1 ? 28 : 20,
    ) + 1;
  const previous = v1 ? Number(hv.getBigUint64(32)) : hv.getUint32(24);
  if (v1) hv.setBigUint64(32, BigInt(Math.max(duration, previous)));
  else hv.setUint32(24, Math.max(duration, previous));
  hv.setUint32(header.length - 4, id + 1);
  const offset = moov.byteOffset - audio.byteOffset;
  let base = audio.subarray(0, offset);
  if (offset + moov.length !== audio.length) {
    // A front-loaded moov must retain its space to preserve all audio offsets.
    audio.set(tag("free"), offset + 4);
    base = audio;
  }
  const sizes = samples.map((s) => s.length);
  const mdat = join(words(8 + sizes.reduce((a, b) => a + b, 0)), tag("mdat"));
  const desc = box(
    "avc1",
    zero(6),
    new Uint8Array([0, 1]),
    zero(16),
    words(width * 65536 + height, 72 * 65536, 72 * 65536, 0),
    new Uint8Array([0, 1]),
    zero(32),
    new Uint8Array([0, 24, 255, 255]),
    box("avcC", config),
  );
  const stbl = box(
    "stbl",
    full("stsd", words(1), desc),
    full("stts", words(1, samples.length, den)),
    table("stss", keys),
    full("stsc", words(1, 1, samples.length, 1)),
    table("stsz", sizes),
    full("stco", words(1, base.length + mdat.length)),
  );
  const minf = box(
    "minf",
    box("vmhd", words(1, 0, 0)),
    box("dinf", full("dref", words(1), box("url ", words(1)))),
    stbl,
  );
  const mdia = box(
    "mdia",
    full("mdhd", words(0, 0, num, samples.length * den, 0x55c40000)),
    full("hdlr", words(0), tag("vide"), zero(12), tag("FilmCraft\0")),
    minf,
  );
  const video = box(
    "trak",
    box(
      "tkhd",
      words(7, 0, 0, id, 0, duration),
      zero(16),
      matrix(),
      words(width * 65536, height * 65536),
    ),
    mdia,
  );
  return new Blob([base, mdat, ...samples, box("moov", header, video, trak)], {
    type: "video/mp4",
  });
}
