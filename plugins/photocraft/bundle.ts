import { z } from "zod";
import type { Embedded } from "./workspace.ts";

const smartSource = z.object({
  id: z.number().int(),
  content: z.object({
    kind: z.literal("smart"),
    source: z.object({
      kind: z.literal("embedded"),
      file_name: z.string(),
      blob: z.string(),
    }),
  }),
});
function embeddedImages(layers: unknown[]) {
  const stack = layers.slice();
  const images: Embedded[] = [];
  while (stack.length) {
    const layer = stack.pop();
    if (!layer || typeof layer !== "object" || !("content" in layer)) continue;
    const content = layer.content;
    if (!content || typeof content !== "object" || !("kind" in content))
      continue;
    if (
      content.kind === "group" &&
      "children" in content &&
      Array.isArray(content.children)
    ) {
      for (const child of content.children) stack.push(child);
    }
    if (content?.kind !== "smart") continue;
    const item = smartSource.safeParse(layer);
    if (item.success) {
      const {
        id,
        content: { source },
      } = item.data;
      images.push({ id, name: source.file_name, blob: source.blob });
    }
  }
  return images;
}

const documentInfo = z.object({
  name: z.string(),
  size: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  depth: z.string(),
  mode: z.string(),
  layers: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      visible: z.boolean(),
      opacity: z.number(),
      blend: z.string(),
    }),
  ),
});

export type PhotoDocument = z.output<typeof documentInfo>;

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let i = 0; i < 8; i++)
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function checksum(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes)
    value = (value >>> 8) ^ (crcTable[(value ^ byte) & 255] ?? 0);
  return (value ^ 0xffffffff) >>> 0;
}

function requireBundle(ok: boolean): asserts ok {
  if (!ok)
    throw new Error("Invalid or unsupported PhotoCraft document bundle.");
}

// .pcraft stores manifest.json uncompressed. Keep all other entries and the
// original JSON tokens, including 64-bit ids, intact when binding a filename.
export function bundle(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const nameAt = (start: number, length: number) =>
    decoder.decode(bytes.subarray(start, start + length));
  const end = bytes.length - 22;
  requireBundle(
    end > 0 && u32(end) === 0x06054b50 && !u16(end + 20) && !u32(end + 4),
  );
  const count = u16(end + 10);
  const directory = u32(end + 16);
  requireBundle(count === u16(end + 8) && directory + u32(end + 12) === end);
  const entries: number[] = [];
  let header = -1;
  let cursor = directory;
  for (let i = 0; i < count; i++) {
    requireBundle(
      cursor + 46 <= end &&
        u32(cursor) === 0x02014b50 &&
        u32(cursor + 42) < directory,
    );
    entries.push(cursor);
    const length = u16(cursor + 28);
    if (nameAt(cursor + 46, length) === "manifest.json") {
      requireBundle(header < 0);
      header = cursor;
    }
    cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32);
  }
  requireBundle(header >= 0 && cursor === end);
  function stored(entry: number, name: string) {
    const local = u32(entry + 42);
    const length = u32(entry + 24);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const stop = start + length;
    requireBundle(
      u32(local) === 0x04034b50 &&
        stop <= directory &&
        !u16(entry + 10) &&
        !u16(local + 8) &&
        ((u16(local + 6) | u16(entry + 8)) & 9) === 0 &&
        u32(entry + 20) === length &&
        u32(local + 18) === length &&
        u32(local + 22) === length &&
        nameAt(local + 30, u16(local + 26)) === name,
    );
    const data = bytes.subarray(start, stop);
    requireBundle(
      checksum(data) === u32(entry + 16) && u32(local + 14) === u32(entry + 16),
    );
    return { local, start, stop, data };
  }
  const { local, start, stop, data } = stored(header, "manifest.json");
  const manifest = decoder.decode(data);
  const record = JSON.parse(manifest);
  const info = documentInfo.parse(record.document);
  const embedded = embeddedImages(record.document.layers);
  // The pinned writer places document.id and document.name before any children.
  const field =
    /"document"\s*:\s*\{\s*"id"\s*:\s*(\d+)\s*,\s*"name"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(
      manifest,
    );
  requireBundle(
    !!field?.[1] && !!field[2] && JSON.parse(field[2]) === info.name,
  );
  const right = field.index + field[0].length;
  const left = right - field[2].length;
  function rename(name: string) {
    if (name === info.name) return bytes.slice();
    const updated = encoder.encode(
      manifest.slice(0, left) + JSON.stringify(name) + manifest.slice(right),
    );
    const delta = updated.length - data.length;
    const result = new Uint8Array(bytes.length + delta);
    result.set(bytes.subarray(0, start));
    result.set(updated, start);
    result.set(bytes.subarray(stop), stop + delta);
    const target = new DataView(result.buffer);
    const set = (offset: number, value: number) =>
      target.setUint32(offset, value, true);
    const crc = checksum(updated);
    for (const base of [local + 14, header + delta + 16]) {
      set(base, crc);
      set(base + 4, updated.length);
      set(base + 8, updated.length);
    }
    for (const entry of entries) {
      const offset = u32(entry + 42);
      if (offset !== local) requireBundle(offset < local || offset >= stop);
      if (offset >= stop) set(entry + delta + 42, offset + delta);
    }
    set(end + delta + 16, directory + delta);
    return result;
  }
  // A successful open can still change content during migration. Only
  // authorize in-place writes after a native round trip keeps the entire
  // document tree. The UI filename and the generator identify the session.
  function comparable(text: string) {
    const record = JSON.parse(text);
    delete record.generator;
    delete record.document.name;
    return JSON.stringify(record);
  }
  function equivalent(other: string) {
    return comparable(manifest) === comparable(other);
  }
  // Read only the composite belonging to this saved revision. Never use a
  // layer, a placed asset or the editor's current canvas as a substitute.
  function preview() {
    requireBundle(record.format_version === 1);
    for (const name of ["composite/preview.png", "thumb.png"]) {
      const matches = entries.filter(
        (entry) => nameAt(entry + 46, u16(entry + 28)) === name,
      );
      const [entry] = matches;
      if (entry === undefined) continue;
      requireBundle(matches.length === 1);
      const image = stored(entry, name).data;
      const png = new DataView(image.buffer, image.byteOffset, image.length);
      requireBundle(
        image.length >= 45 &&
          png.getUint32(0) === 0x89504e47 &&
          png.getUint32(4) === 0x0d0a1a0a &&
          png.getUint32(8) === 13 &&
          png.getUint32(12) === 0x49484452 &&
          png.getUint32(16) > 0 &&
          png.getUint32(20) > 0 &&
          png.getUint32(image.length - 8) === 0x49454e44,
      );
      return image;
    }
    throw new Error("The document has no saved preview.");
  }
  return {
    id: field[1],
    info,
    embedded,
    manifest,
    rename,
    equivalent,
    preview,
  };
}
