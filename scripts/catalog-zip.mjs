import { crc32, inflateRawSync } from "node:zlib";
import { relativeFilePath } from "../packages/protocol/src/projects.ts";

export const packageLimit = 100 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function requireZip(condition, message = "Invalid ZIP structure.") {
  if (!condition) throw Error(message);
}

// Read classic, single-disk ZIPs only. Never extract a contributor's paths.
// Check both headers so the catalog and the installer see the same files.
function checkExtra(data) {
  for (let i = 0; i < data.length; ) {
    const type = data.readUInt16LE(i);
    const size = data.readUInt16LE(i + 2);
    // ZIP64 and Unicode path overrides can replace header sizes or names.
    requireZip(type !== 1 && type !== 0x7075, "Unsupported ZIP extra field.");
    i += 4 + size;
    requireZip(i <= data.length);
  }
}

function register(paths, path, directory) {
  requireZip(
    relativeFilePath.safeParse(path).success && !path.includes(":"),
    "Invalid ZIP path.",
  );
  const components = path.split("/");
  for (const [i, part] of components.entries()) {
    const key = part.normalize("NFC").toLowerCase();
    const final = i === components.length - 1;
    const previous = paths.get(key);
    requireZip(
      !previous ||
        (previous.name === part &&
          previous.children &&
          (!final || (directory && !previous.explicit))),
      "Duplicate or conflicting ZIP path.",
    );
    const node = previous ?? {
      name: part,
      children: !final || directory ? new Map() : null,
    };
    if (final) node.explicit = true;
    paths.set(key, node);
    paths = node.children;
  }
}

function localRecord(zip, entry, end) {
  const { offset, flags, method, compressed, size, checksum, name } = entry;
  requireZip(
    offset + 30 <= end &&
      zip.readUInt32LE(offset) === 0x04034b50 &&
      zip.readUInt16LE(offset + 6) === flags &&
      zip.readUInt16LE(offset + 8) === method,
  );
  const start = offset + 30;
  const split = start + zip.readUInt16LE(offset + 26);
  const data = split + zip.readUInt16LE(offset + 28);
  const after = data + compressed;
  requireZip(after <= end && zip.subarray(start, split).equals(name));
  checkExtra(zip.subarray(split, data));

  // Streamed ZIPs carry sizes and CRC in a data descriptor after the payload.
  let fields = offset + 14;
  if (flags & 8) {
    fields = after;
    if (end - after === 16 && zip.readUInt32LE(after) === 0x08074b50)
      fields += 4;
    requireZip(fields + 12 === end);
  } else requireZip(after === end);
  requireZip(
    zip.readUInt32LE(fields) === checksum &&
      zip.readUInt32LE(fields + 4) === compressed &&
      zip.readUInt32LE(fields + 8) === size,
    "Conflicting ZIP size or checksum.",
  );
  let bytes = zip.subarray(data, after);
  if (method === 8) {
    const result = inflateRawSync(bytes, {
      maxOutputLength: Math.max(1, size),
      info: true,
    });
    requireZip(result.engine.bytesWritten === compressed);
    bytes = result.buffer;
  }
  requireZip(
    bytes.length === size && crc32(bytes) === checksum,
    "Invalid ZIP contents.",
  );
  return bytes;
}

export function unpack(zip) {
  requireZip(
    zip.length >= 22 && zip.length <= packageLimit,
    "Invalid ZIP size.",
  );
  const end = zip.lastIndexOf(Buffer.from("504b0506", "hex"), zip.length - 22);
  requireZip(
    end >= 0 &&
      end + 22 + zip.readUInt16LE(end + 20) === zip.length &&
      zip.readUInt32LE(end + 4) === 0,
  );
  const count = zip.readUInt16LE(end + 10);
  const directory = zip.readUInt32LE(end + 16);
  requireZip(
    count &&
      count === zip.readUInt16LE(end + 8) &&
      directory + zip.readUInt32LE(end + 12) === end,
  );
  const entries = [];
  const paths = new Map();
  let total = 0;
  let pos = directory;
  for (let i = 0; i < count; i++) {
    requireZip(pos + 46 <= end && zip.readUInt32LE(pos) === 0x02014b50);
    const flags = zip.readUInt16LE(pos + 8);
    const method = zip.readUInt16LE(pos + 10);
    const checksum = zip.readUInt32LE(pos + 16);
    const compressed = zip.readUInt32LE(pos + 20);
    const size = zip.readUInt32LE(pos + 24);
    const offset = zip.readUInt32LE(pos + 42);
    const start = pos + 46;
    const split = start + zip.readUInt16LE(pos + 28);
    const extraEnd = split + zip.readUInt16LE(pos + 30);
    const next = extraEnd + zip.readUInt16LE(pos + 32);
    requireZip(
      next <= end &&
        zip.readUInt16LE(pos + 34) === 0 &&
        !(flags & ~0x080e) &&
        (method === 0 || method === 8),
      "Unsupported or encrypted ZIP entry.",
    );
    checkExtra(zip.subarray(split, extraEnd));
    const name = zip.subarray(start, split);
    requireZip(
      flags & 0x800 || name.every((byte) => byte < 128),
      "Use UTF-8 ZIP paths.",
    );
    const filename = utf8.decode(name);
    const folder = filename.endsWith("/");
    const path = folder ? filename.slice(0, -1) : filename;
    const mode = zip.readUInt16LE(pos + 40) & 0o170000;
    requireZip(
      (!mode || mode === (folder ? 0o040000 : 0o100000)) && (!folder || !size),
      "ZIP entries must be ordinary files or directories.",
    );
    register(paths, path, folder);
    total += size;
    requireZip(total <= packageLimit, "Expanded package exceeds 100 MiB.");
    entries.push({
      offset,
      flags,
      method,
      compressed,
      size,
      checksum,
      name,
      path,
      folder,
    });
    pos = next;
  }
  requireZip(pos === end);
  entries.sort((a, b) => a.offset - b.offset);
  requireZip(entries[0].offset === 0);
  const files = [];
  for (const [i, entry] of entries.entries()) {
    const bytes = localRecord(zip, entry, entries[i + 1]?.offset ?? directory);
    if (!entry.folder) files.push({ path: entry.path, bytes });
  }
  return files;
}
