import { z } from "zod";
import { documentInfo } from "./bundle.ts";

export function isPhotoshop(name: string) {
  return /\.ps[db]$/i.test(name);
}

export function photoshopVersion(name: string, bytes: Uint8Array) {
  if (!isPhotoshop(name) || bytes.length < 40)
    throw new Error("Incomplete Photoshop document.");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = v.getUint16(4);
  if (
    v.getUint32(0) !== 0x38425053 ||
    version !== (/\.psb$/i.test(name) ? 2 : 1) ||
    v.getUint32(6) !== 0 ||
    v.getUint16(10) !== 0 ||
    !v.getUint32(14) ||
    !v.getUint32(18)
  )
    throw new Error("The Photoshop document and filename do not match.");
  return version;
}

const metadata = z.object({
  id: z.string().regex(/^\d+$/),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  writable: z.boolean(),
  info: documentInfo,
  embedded: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      blob: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});

export function checkedPhotoshop(
  name: string,
  id: string,
  input: Uint8Array,
  response: string,
  output: Uint8Array,
) {
  const value = JSON.parse(response);
  if (typeof value?.error === "string") throw new Error(value.error);
  const data = metadata.parse(value);
  if (id && (id !== data.id || !data.writable))
    throw new Error("Return to the linked Photoshop document before saving.");
  const bytes = id ? output : input;
  if (id || data.writable) photoshopVersion(name, bytes);
  return {
    ...data,
    manifest: data.digest,
    rename(target: string) {
      if (target !== name || !data.writable)
        throw new Error("The Photoshop source changed.");
      return bytes.slice();
    },
  };
}

// Preview reads only the saved RGB composite. PSD uses 16-bit PackBits row
// lengths, PSB uses 32-bit lengths. Do not display a placeholder as a photo.
export function compositePixels(name: string, bytes: Uint8Array) {
  const version = photoshopVersion(name, bytes);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = v.getUint32(18),
    height = v.getUint32(14),
    planes = v.getUint16(12);
  const size = width * height;
  function valid(ok: boolean) {
    if (!ok) throw new Error("No supported Photoshop composite is available.");
  }
  valid(
    v.getUint16(22) === 8 &&
      v.getUint16(24) === 3 &&
      planes >= 3 &&
      planes <= 56 &&
      size <= 24_000_000 &&
      width <= 300000 &&
      height <= 300000,
  );
  let pos = 26;
  function take(count: number) {
    const start = pos;
    pos += count;
    valid(Number.isSafeInteger(pos) && pos <= bytes.length);
    return start;
  }
  function length() {
    return version === 1
      ? v.getUint32(take(4))
      : Number(v.getBigUint64(take(8)));
  }
  take(v.getUint32(take(4)));
  const resources = v.getUint32(take(4)) + pos;
  valid(resources <= bytes.length);
  while (pos < resources) {
    const id = v.getUint16(take(6) + 4);
    const n = v.getUint8(take(1));
    take(n + ((n + 1) % 2));
    const len = v.getUint32(take(4));
    if (id === 1057) valid(len >= 5 && v.getUint8(pos + 4) === 1);
    take(len + (len % 2));
  }
  valid(pos === resources);
  const layers = length(),
    end = pos + layers;
  let alpha = false;
  if (layers) {
    const info = length();
    valid(pos + info <= end);
    if (info >= 2) alpha = v.getInt16(pos) < 0;
  }
  valid(end <= bytes.length && pos <= end && (!alpha || planes >= 4));
  pos = end;
  const codec = v.getUint16(take(2));
  valid(codec === 0 || codec === 1);
  const table = take(codec === 1 ? 2 * version * planes * height : 0);
  if (codec === 0) valid(bytes.length - pos >= size * planes);
  const data = new Uint8ClampedArray(size * 4);
  for (let c = 0; c < (alpha ? 4 : 3); c++) {
    for (let y = 0; y < height; y++) {
      let i = 4 * y * width + c;
      if (codec === 0) {
        const start = take(width);
        for (let x = 0; x < width; x++, i += 4) data[i] = v.getUint8(start + x);
        continue;
      }
      const offset = table + (c * height + y) * 2 * version;
      const stop =
        pos + (version === 1 ? v.getUint16(offset) : v.getUint32(offset));
      const limit = i + 4 * width;
      valid(stop <= bytes.length);
      while (pos < stop) {
        const run = v.getInt8(take(1));
        if (run === -128) continue;
        const count = Math.abs(run) + 1;
        valid(i + 4 * count <= limit);
        const start = take(run < 0 ? 1 : count);
        for (let j = 0; j < count; j++, i += 4)
          data[i] = v.getUint8(start + (run < 0 ? 0 : j));
      }
      valid(pos === stop && i === limit);
    }
  }
  for (let i = 0; i < data.length; i += 4) {
    if (!alpha) data[i + 3] = 255;
    else {
      const a = data[i + 3] ?? 0;
      for (let c = i; c < i + 3; c++)
        data[c] = a ? 255 + (((data[c] ?? 0) - 255) * 255) / a : 0;
    }
  }
  return { width, height, data };
}

export function photoshopPreview(name: string, bytes: Uint8Array) {
  const { width, height, data } = compositePixels(name, bytes);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Photo could not display the preview.");
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  canvas.style.cssText =
    "display:block;width:100%;height:100%;object-fit:contain";
  return canvas;
}
