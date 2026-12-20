import { z } from "zod";

// Only for a freshly serialized file.saveBytes("deckcraft") snapshot. Keep
// presentation.json (including links and large integers), chart parts and
// unrelated media byte-exact. Add/remove temporary media/<id> members only.
export type Bytes = Uint8Array<ArrayBuffer>;
const view = (b: Bytes) => new DataView(b.buffer, b.byteOffset, b.length);
const decoder = new TextDecoder();
const manifest = z.object({
  presentation: z.object({
    media: z.array(
      z.object({
        id: z.number().int().nonnegative(),
        name: z.string(),
        contentType: z.string(),
        link: z.string().nullish(),
      }),
    ),
  }),
});
type Member = {
  name: string;
  local: Bytes;
  central: Bytes;
  data: Bytes;
  method: number;
  size: number;
  crc: number;
};

function check(ok: boolean) {
  if (!ok) throw new Error("Invalid DeckCraft media package.");
}

export async function readNative(bytes: Bytes) {
  const zip = view(bytes);
  const u16 = (n: number) => zip.getUint16(n, true);
  const u32 = (n: number) => zip.getUint32(n, true);
  const end = bytes.length - 22;
  check(end >= 0 && u32(end) === 0x06054b50 && u16(end + 20) === 0);
  const directory = u32(end + 16);
  const entries = new Map<string, Member>();
  let pos = directory;
  for (let i = 0; i < u16(end + 10); i++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50);
    const next = pos + 46 + u16(pos + 28) + u16(pos + 30) + u16(pos + 32);
    const name = decoder.decode(
      bytes.subarray(pos + 46, pos + 46 + u16(pos + 28)),
    );
    const start = u32(pos + 42);
    check(
      next <= end &&
        !entries.has(name) &&
        start + 30 <= directory &&
        u32(start) === 0x04034b50 &&
        (u16(start + 6) & 9) === 0,
    );
    const data = start + 30 + u16(start + 26) + u16(start + 28);
    const stop = data + u32(pos + 20);
    check(
      stop <= directory &&
        decoder.decode(
          bytes.subarray(start + 30, start + 30 + u16(start + 26)),
        ) === name,
    );
    entries.set(name, {
      name,
      local: bytes.subarray(start, stop),
      central: bytes.subarray(pos, next),
      data: bytes.subarray(data, stop),
      method: u16(pos + 10),
      size: u32(pos + 24),
      crc: u32(pos + 16),
    });
    pos = next;
  }
  const file = entries.get("presentation.json");
  if (
    !file ||
    file.size > 64 * 1024 * 1024 ||
    ![0, 8].includes(file.method) ||
    pos !== end
  )
    throw new Error("Cannot inspect linked media in this presentation.");
  const data =
    file.method === 0
      ? file.data
      : new Uint8Array(
          await new Response(
            new Blob([file.data])
              .stream()
              .pipeThrough(new DecompressionStream("deflate-raw")),
          ).arrayBuffer(),
        );
  check(data.length === file.size);
  return {
    entries,
    media: manifest.parse(JSON.parse(decoder.decode(data))).presentation.media,
  };
}
export type Snapshot = Awaited<ReturnType<typeof readNative>>;
const table = Uint32Array.from({ length: 256 }, (_, index) => {
  let x = index;
  for (let i = 0; i < 8; i++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1;
  return x;
});
function crc32(bytes: Bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes)
    crc = (table[(crc ^ byte) & 255] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function attachMedia(snapshot: Snapshot, id: number, bytes: Bytes) {
  const name = `media/${id}`;
  check(
    snapshot.media.some((m) => m.id === id && !!m.link) &&
      !snapshot.entries.has(name),
  );
  const key = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + key.length + bytes.length);
  const central = new Uint8Array(46 + key.length);
  const crc = crc32(bytes);
  const v = view(local);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true);
  v.setUint16(12, 33, true);
  v.setUint32(14, crc, true);
  v.setUint32(18, bytes.length, true);
  v.setUint32(22, bytes.length, true);
  v.setUint16(26, key.length, true);
  local.set(key, 30);
  local.set(bytes, 30 + key.length);
  view(central).setUint32(0, 0x02014b50, true);
  view(central).setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  central.set(key, 46);
  snapshot.entries.set(name, {
    name,
    local,
    central,
    data: local.subarray(30 + key.length),
    method: 0,
    size: bytes.length,
    crc,
  });
  return crc;
}
export function packNative(snapshot: Snapshot) {
  const entries = [...snapshot.entries.values()];
  const size = entries.reduce(
    (n, f) => n + f.local.length + f.central.length,
    22,
  );
  check(size < 0xffffffff && entries.length < 0xffff);
  const out = new Uint8Array(size);
  const v = view(out);
  let cursor = 0;
  for (const f of entries) {
    out.set(f.local, cursor);
    cursor += f.local.length;
  }
  const start = cursor;
  let offset = 0;
  for (const f of entries) {
    out.set(f.central, cursor);
    v.setUint32(cursor + 42, offset, true);
    cursor += f.central.length;
    offset += f.local.length;
  }
  v.setUint32(cursor, 0x06054b50, true);
  v.setUint16(cursor + 8, entries.length, true);
  v.setUint16(cursor + 10, entries.length, true);
  v.setUint32(cursor + 12, cursor - start, true);
  v.setUint32(cursor + 16, start, true);
  return out;
}
