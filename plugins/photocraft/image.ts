export type Size = { width: number; height: number };

// Read the encoded dimensions for comments and context, without decoding
// another copy of the pixels. The engine handles orientation and rendering.
export function imageSize(bytes: Uint8Array): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12) return null;
  const format = view.getUint32(0);
  function size(width: number, height: number) {
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (
    format === 0x89504e47 &&
    bytes.length >= 24 &&
    view.getUint32(12) === 0x49484452
  )
    return size(view.getUint32(16), view.getUint32(20));
  if (format === 0x38425053 && bytes.length >= 22)
    return size(view.getUint32(18), view.getUint32(14));
  if (format === 0x716f6966) return size(view.getUint32(4), view.getUint32(8));
  if (format === 0x47494638)
    return size(view.getUint16(6, true), view.getUint16(8, true));
  if (
    view.getUint16(0) === 0x424d &&
    bytes.length >= 26 &&
    view.getUint32(14, true) >= 40
  )
    return size(view.getInt32(18, true), Math.abs(view.getInt32(22, true)));
  if (view.getUint16(0) !== 0xffd8) return null;
  // Stop at the first JPEG start-of-frame marker, before scan data.
  let cursor = 2;
  while (cursor + 9 <= bytes.length && bytes[cursor] === 0xff) {
    const marker = view.getUint8(cursor + 1);
    if (marker === 0xff) {
      cursor++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break;
    const length = view.getUint16(cursor + 2);
    if (length < 2 || cursor + 2 + length > bytes.length) break;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker) &&
      length >= 8
    )
      return size(view.getUint16(cursor + 7), view.getUint16(cursor + 5));
    cursor += length + 2;
  }
  return null;
}
