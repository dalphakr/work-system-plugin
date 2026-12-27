// Source-backed classic ZIPs only. Never resolve targets or regenerate an OPC
// graph here. The adapter owns the format and every part it chooses to replace.
const mib = 1024 * 1024;
const archiveLimit = 100 * mib;
const partLimit = 64 * mib;
const expandedLimit = 128 * mib;
const countLimit = 4096;
const localHeader = 0x04034b50;
const centralHeader = 0x02014b50;
const endHeader = 0x06054b50;
const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

type Bytes = Uint8Array<ArrayBuffer>;
type RecordBytes = { local: Bytes; central: Bytes };
type Entry = RecordBytes & {
  name: string;
  body: Bytes;
  length: number;
  deflated: boolean;
  checksum: number;
};

function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("Invalid or unsupported ZIP package.");
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes)
    crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 255] ?? 0);
  return ~crc >>> 0;
}

function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => b[i] === v);
}

function validateNames(names: Iterable<string>) {
  const seen = new Set<string>();
  const files = new Set<string>();
  const folders = new Set<string>();
  for (const name of names) {
    // Refuse alternate URI spellings instead of guessing which part a link uses.
    check(name.length <= 1024 && encoder.encode(name).length <= 1024);
    check(!/[\\%?#:\uFEFF\p{Cc}\p{Cs}]/u.test(name));
    const dir = name.endsWith("/");
    const path = (dir ? name.slice(0, -1) : name)
      .normalize("NFC")
      .toUpperCase();
    check(!seen.has(path) && (dir || !folders.has(path)));
    seen.add(path);
    const parts = path.split("/");
    check(parts.length <= 64);
    let parent = "";
    for (const part of parts) {
      check(!!part && part === part.trim() && !part.endsWith("."));
      if (parent) {
        check(!files.has(parent));
        folders.add(parent);
      }
      parent = parent ? `${parent}/${part}` : part;
    }
    if (!dir) files.add(path);
    if (
      /(^|\/)(_xmlsignatures(?:\/|$)|[^/]*\.sigs$|vbaProjectSignature[^/]*\.bin$)/i.test(
        path,
      )
    )
      throw new Error("Signed packages cannot be rewritten.");
  }
}

function validatePart(name: string, data: Bytes) {
  if (name.endsWith("/")) check(!data.length);
  if (!/\.(xml|rels|vml)$/i.test(name)) return;
  const xml = utf8.decode(data);
  check(!xml.includes("\0") && !/<!DOCTYPE/i.test(xml));
  if (name.toLowerCase() !== "[content_types].xml" && !/\.rels$/i.test(name))
    return;
  // Check signature declarations even when the origin has a custom location.
  const declarations = xml
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n: string) =>
      String.fromCodePoint(Number(n[0]?.toLowerCase() === "x" ? `0${n}` : n)),
    )
    .replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  if (
    /digital-signature|xmlsignature|vbaProjectSignature|_xmlsignatures/i.test(
      declarations,
    )
  )
    throw new Error("Signed packages cannot be rewritten.");
}

function directory(source: Bytes) {
  const view = new DataView(source.buffer);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = -1;
  for (
    let p = source.length - 22;
    p >= Math.max(0, source.length - 22 - 65535);
    p--
  ) {
    if (u32(p) === endHeader && p + 22 + u16(p + 20) === source.length) {
      check(end < 0);
      end = p;
    }
  }
  check(end >= 0 && u32(end + 4) === 0);
  const count = u16(end + 10);
  const start = u32(end + 16);
  check(
    count > 0 &&
      count <= countLimit &&
      u16(end + 8) === count &&
      start + u32(end + 12) === end,
  );

  function extras(p: number, stop: number) {
    while (p < stop) {
      check(p + 4 <= stop);
      const field = u16(p);
      // ZIP64, alternate Unicode paths and AES change how readers interpret this record.
      check(field !== 1 && field !== 0x7075 && field !== 0x9901);
      p += 4 + u16(p + 2);
    }
    check(p === stop);
  }

  const entries: Entry[] = [];
  let p = start;
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && u32(p) === centralHeader && u16(p + 34) === 0);
    const flags = u16(p + 8);
    const method = u16(p + 10);
    const checksum = u32(p + 16);
    const packed = u32(p + 20);
    const length = u32(p + 24);
    const nameSize = u16(p + 28);
    const local = u32(p + 42);
    const nameEnd = p + 46 + nameSize;
    const extraEnd = nameEnd + u16(p + 30);
    const next = extraEnd + u16(p + 32);
    expanded += length;
    check(
      next <= end &&
        nameSize <= 1024 &&
        length <= partLimit &&
        expanded <= expandedLimit,
    );
    check(
      (flags & ~0x080e) === 0 &&
        (method === 8 || (method === 0 && packed === length)),
    );
    check((u16(p + 40) & 0xf000) !== 0xa000);
    const rawName = source.subarray(p + 46, nameEnd);
    check(!!(flags & 0x800) || rawName.every((byte) => byte < 128));
    const name = utf8.decode(rawName);
    extras(nameEnd, extraEnd);

    check(local + 30 <= start && u32(local) === localHeader);
    check(
      u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === nameSize,
    );
    const localNameEnd = local + 30 + nameSize;
    const data = localNameEnd + u16(local + 28);
    const stop = data + packed;
    check(
      stop <= start && same(rawName, source.subarray(local + 30, localNameEnd)),
    );
    extras(localNameEnd, data);
    const descriptor = !!(flags & 8);
    for (const [index, value] of [checksum, packed, length].entries()) {
      const actual = u32(local + 14 + index * 4);
      check(actual === value || (descriptor && actual === 0));
    }
    let recordEnd = stop;
    if (descriptor) {
      const fields = u32(stop) === 0x08074b50 ? stop + 4 : stop;
      recordEnd = fields + 12;
      check(
        recordEnd <= start &&
          same(
            source.subarray(fields, recordEnd),
            source.subarray(p + 16, p + 28),
          ),
      );
    }
    entries.push({
      name,
      length,
      checksum,
      deflated: method === 8,
      body: source.subarray(data, stop),
      local: source.subarray(local, recordEnd),
      central: source.subarray(p, next),
    });
    p = next;
  }
  check(p === end);
  // No alias, overlap or unindexed local records, even with a reordered directory.
  let offset = 0;
  for (const entry of [...entries].sort(
    (a, b) => a.local.byteOffset - b.local.byteOffset,
  )) {
    check(entry.local.byteOffset === offset);
    offset += entry.local.length;
  }
  check(offset === start);
  validateNames(entries.map((entry) => entry.name));
  return { entries, footer: source.subarray(end) };
}

async function unpack(entry: Entry) {
  const { body, length } = entry;
  if (!entry.deflated) return body;
  // Limit input per pull as well as actual output. A lying size must not cause
  // a single huge inflate before we get a chance to cancel the reader.
  let sent = 0;
  const stream = new ReadableStream<Bytes>({
    pull(controller) {
      if (sent === body.length) return controller.close();
      const chunk = body.subarray(sent, sent + 4096);
      sent += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const reader = stream
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const output = new Uint8Array(length);
  let used = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (used + value.length > length) {
      await reader.cancel();
      throw new Error("ZIP member exceeds its declared size.");
    }
    output.set(value, used);
    used += value.length;
  }
  check(used === length);
  return output;
}

async function pack(name: string, bytes: Bytes): Promise<RecordBytes> {
  const path = encoder.encode(name);
  const compressed = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const deflated = new Uint8Array(await new Response(compressed).arrayBuffer());
  const body = deflated.length < bytes.length ? deflated : bytes;
  const local = new Uint8Array(30 + path.length + body.length);
  const header = new DataView(local.buffer);
  header.setUint32(0, localHeader, true);
  header.setUint16(4, 20, true);
  header.setUint16(6, 0x800, true);
  header.setUint16(8, body === bytes ? 0 : 8, true);
  header.setUint16(12, 33, true); // 1980-01-01
  header.setUint32(14, crc32(bytes), true);
  header.setUint32(18, body.length, true);
  header.setUint32(22, bytes.length, true);
  header.setUint16(26, path.length, true);
  local.set(path, 30);
  local.set(body, 30 + path.length);
  const central = new Uint8Array(46 + path.length);
  const record = new DataView(central.buffer);
  record.setUint32(0, centralHeader, true);
  record.setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  central.set(path, 46);
  return { local, central };
}

function assemble(records: RecordBytes[], footer: Bytes) {
  let start = 0;
  let size = 0;
  for (const { local, central } of records) {
    start += local.length;
    size += central.length;
  }
  check(start + size + footer.length <= archiveLimit);
  const result = new Uint8Array(start + size + footer.length);
  const view = new DataView(result.buffer);
  let offset = 0;
  let p = start;
  for (const { local, central } of records) {
    result.set(local, offset);
    result.set(central, p);
    view.setUint32(p + 42, offset, true);
    offset += local.length;
    p += central.length;
  }
  result.set(footer, p);
  view.setUint16(p + 8, records.length, true);
  view.setUint16(p + 10, records.length, true);
  view.setUint32(p + 12, size, true);
  view.setUint32(p + 16, start, true);
  return result;
}

/** Validate every member, including opaque ones, before allowing a source save. */
export async function openOpc(bytes: Uint8Array) {
  check(bytes.length <= archiveLimit);
  const source = new Uint8Array(bytes);
  const { entries, footer } = directory(source);
  const parts = new Map<string, Bytes>();
  for (const entry of entries) {
    const data = await unpack(entry);
    check(crc32(data) === entry.checksum);
    validatePart(entry.name, data);
    parts.set(entry.name, data);
  }
  const originals = new Map(entries.map((entry) => [entry.name, entry]));
  function get(name: string) {
    const data = parts.get(name);
    if (!data) throw new Error("Missing package part.");
    return data;
  }
  return {
    names: Object.freeze([...parts.keys()]),
    has: (name: string) => parts.has(name),
    read: async (name: string) => get(name).slice(),
    text: async (name: string) => utf8.decode(get(name)),
    async rewrite(changes: ReadonlyMap<string, Uint8Array | string | null>) {
      check(changes.size <= countLimit * 2);
      const next = new Map(parts);
      let total = 0;
      for (const [name, value] of changes) {
        if (value === null) {
          check(next.delete(name));
          continue;
        }
        check(value.length <= partLimit);
        if (typeof value === "string") check(!/\p{Cs}/u.test(value));
        const data =
          typeof value === "string"
            ? encoder.encode(value)
            : new Uint8Array(value);
        total += data.length;
        check(data.length <= partLimit && total <= expandedLimit);
        validatePart(name, data);
        if (!parts.has(name) || !same(get(name), data)) next.set(name, data);
      }
      check(next.size > 0 && next.size <= countLimit);
      validateNames(next.keys());
      let size = 0;
      for (const data of next.values()) size += data.length;
      check(size <= expandedLimit);
      const records: RecordBytes[] = [];
      let changed = next.size !== parts.size;
      for (const [name, data] of next) {
        const original = originals.get(name);
        if (original && parts.get(name) === data) records.push(original);
        else {
          records.push(await pack(name, data));
          changed = true;
        }
      }
      return changed ? assemble(records, footer) : source.slice();
    },
  };
}
