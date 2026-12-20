// FigCraft stores a small, uncompressed thumbnail next to document.json.
// Only accept the canonical archive layout. Fall back to the engine for
// compressed thumbnails, ZIP64, damaged entries or ambiguous archives.
export function thumbnail(bytes: Uint8Array) {
  const end = bytes.length - 22;
  if (end < 30) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  if (u32(end) !== 0x06054b50 || u32(end + 4) || u16(end + 20)) return;
  const count = u16(end + 10);
  let offset = u32(end + 16);
  if (count !== u16(end + 8) || count > 4096 || offset + u32(end + 12) !== end)
    return;
  const directory = offset;
  let doc = false;
  let image: Uint8Array | undefined;
  const text = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) return;
    const size = u32(offset + 20);
    const length = u16(offset + 28);
    const start = u32(offset + 42);
    const next = offset + 46 + length + u16(offset + 30) + u16(offset + 32);
    if (
      next > end ||
      start + 30 + length > directory ||
      u32(start) !== 0x04034b50
    )
      return;
    const name = text.decode(bytes.subarray(offset + 46, offset + 46 + length));
    if (
      length !== u16(start + 26) ||
      name !== text.decode(bytes.subarray(start + 30, start + 30 + length))
    )
      return;
    if (name === "document.json") {
      if (doc || !size) return;
      doc = true;
    }
    if (name === "thumbnail.png") {
      const data = start + 30 + length + u16(start + 28);
      if (
        image ||
        u16(offset + 10) ||
        u16(start + 8) ||
        u16(start + 6) ||
        u16(offset + 8) ||
        size < 33 ||
        size > 4 * 1024 * 1024 ||
        size !== u32(start + 18) ||
        size !== u32(start + 22) ||
        size !== u32(offset + 24) ||
        data + size > directory ||
        u32(data) !== 0x474e5089 ||
        u32(data + 4) !== 0x0a1a0a0d ||
        view.getUint32(data + 16) > 4096 ||
        view.getUint32(data + 20) > 4096
      )
        return;
      image = bytes.subarray(data, data + size);
      let crc = -1;
      for (const byte of image) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++)
          crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      if (
        ~crc >>> 0 !== u32(offset + 16) ||
        u32(start + 14) !== u32(offset + 16)
      )
        return;
    }
    offset = next;
  }
  if (doc && offset === end) return image?.slice();
}
