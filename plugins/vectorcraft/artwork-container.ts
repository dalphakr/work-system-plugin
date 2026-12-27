import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64, toBase64 } from "../craft-kit/bytes.ts";

class RepresentationError extends Error {}

/** Apply only to displayed engine diagnostics. Never normalize the strings
 * that identify file formats or qualify an Illustrator file for writing. */
export function displayDiagnostic(message: string) {
  return message.replace(
    /`[^`]*`|“[^”]*”|\bVectorCraft(?= (?:can't read|couldn't read|doesn't (?:have|read|know)|reads|supports|opens it|reopens the)\b|'s (?:limits|PostScript reader)\b)/gu,
    (part) => (part === "VectorCraft" ? "Vector" : part),
  );
}

/** Only a failed loss check on the original path offers an Undo action. */
export async function checkedOverwrite<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (cause) {
    if (!(cause instanceof RepresentationError)) throw cause;
    const refusal = new Error(`Not saved. ${displayDiagnostic(cause.message)}`);
    refusal.name = "UnsafeOverwriteError";
    throw refusal;
  }
}

export function requireArt(
  ok: unknown,
  why = "This drawing cannot be updated without changing other artwork.",
): asserts ok {
  if (!ok) throw new RepresentationError(why);
}
// Lossless one-code-unit-per-byte view, including non-UTF8 dictionaries.
export function binary(data: Uint8Array) {
  let s = "";
  for (let i = 0; i < data.length; i += 32768)
    s += String.fromCharCode(...data.subarray(i, i + 32768));
  return s;
}
export function bytes(s: string) {
  const data = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    requireArt(c < 256);
    data[i] = c;
  }
  return data;
}
const marker = "%Artwork-SHA256: ";
async function digest(raw: string) {
  const hash = await crypto.subtle.digest("SHA-256", bytes(raw));
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
// The optional comment protects a file we generated from an accidental
// full rewrite after another editor modifies either representation. No
// model or content is stored here. Conventional readers ignore it.
export async function markArtwork(data: Uint8Array) {
  const raw = binary(data);
  const start = raw.lastIndexOf("startxref");
  requireArt(
    raw.startsWith("%PDF-") &&
      start > 0 &&
      raw.includes("/AIPrivateData1") &&
      !raw.includes("/EmbeddedFiles") &&
      !raw.includes(marker),
  );
  return bytes(
    raw.slice(0, start) +
      marker +
      (await digest(raw)) +
      "\n" +
      raw.slice(start),
  );
}
export async function generatedArtwork(raw: string) {
  const i = raw.lastIndexOf(marker);
  if (i < 0) return false;
  const end = i + marker.length + 65;
  requireArt(
    raw.startsWith("%PDF-") &&
      raw.startsWith("startxref", end) &&
      raw.includes("/AIPrivateData1") &&
      !raw.includes("/EmbeddedFiles") &&
      raw.slice(i + marker.length, end - 1) ===
        (await digest(raw.slice(0, i) + raw.slice(end))),
  );
  return true;
}

async function codec(
  page: CraftPage,
  operation: "pack" | "unpack",
  raw: string,
) {
  const result = z.object({ dataBase64: z.string().min(1) }).parse(
    await page.execute("document.illustrator", {
      operation,
      dataBase64: toBase64(bytes(raw)),
    }),
  );
  return binary(fromBase64(result.dataBase64));
}
async function flate(raw: string, inflate: boolean) {
  const stream = new Blob([bytes(raw)])
    .stream()
    .pipeThrough(
      inflate
        ? new DecompressionStream("deflate")
        : new CompressionStream("deflate"),
    );
  const reader = stream.getReader();
  let result = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return result;
      requireArt(result.length + value.length <= 12 << 20);
      result += binary(value);
    }
  } finally {
    await reader.cancel();
  }
}
function decode85(s: string) {
  const body = s.replace(/^%/gm, "").replace(/[\r\n\t ]/g, "");
  requireArt(body.endsWith("~>"));
  const out = new Uint8Array(Math.min(12 << 20, 4 * body.length));
  let n = 0,
    word = 0,
    width = 0;
  function flush(len: number) {
    requireArt(word <= 0xffffffff && n + len <= out.length);
    for (let i = 0; i < len; i++) out[n++] = word >>> (24 - 8 * i);
    word = 0;
    width = 0;
  }
  for (let i = 0; i < body.length - 2; i++) {
    const v = body.charCodeAt(i) - 33;
    if (v === 89 && width === 0) {
      flush(4);
      continue;
    }
    requireArt(v >= 0 && v < 85);
    word = word * 85 + v;
    if (++width === 5) flush(4);
  }
  requireArt(width !== 1);
  if (width) {
    for (let j = width; j < 5; j++) word = word * 85 + 84;
    flush(width - 1);
  }
  return binary(out.subarray(0, n));
}
function encode85(raw: string) {
  const b = bytes(raw);
  const v = new DataView(b.buffer);
  let out = "",
    line = "";
  for (let i = 0; i < b.length; i += 4) {
    const remain = Math.min(b.length - i, 4);
    let n = remain === 4 ? v.getUint32(i) : 0;
    if (remain !== 4)
      for (let j = 0; j < remain; j++) n += (b[i + j] ?? 0) * 2 ** (24 - j * 8);
    let word = "";
    for (let j = 0; j < 5; j++) {
      word = String.fromCharCode(33 + (n % 85)) + word;
      n = Math.floor(n / 85);
    }
    line += word.slice(0, remain + 1);
    if (line.length >= 100) {
      out += "%" + line + "\r";
      line = "";
    }
  }
  return out + "%" + line + "~>\r";
}
function one(s: string, token: string) {
  const i = s.indexOf(token);
  requireArt(i >= 0 && i === s.lastIndexOf(token));
  return i;
}
function noThumbnail(s: string) {
  // Derived caches become invalid after geometry changes.
  return s.replace(
    /^%AI7_Thumbnail:[^\r\n]*[\r\n]+%%BeginData:[^\r\n]*[\r\n]+(?:%[0-9a-fA-F]+[\r\n]+)+%%EndData[\r\n]+/gm,
    "",
  );
}
function xmp(s: string) {
  return s.replace(/<xmp:Thumbnails>[\s\S]*?<\/xmp:Thumbnails>/g, (t) =>
    " ".repeat(t.length),
  );
}
export type Paired = {
  program: string;
  display: string;
  write: (program: string, display: string) => Promise<Uint8Array>;
};
async function eps(page: CraftPage, raw: string): Promise<Paired> {
  // Refuse plates, embedded documents, WMF and unaccounted binary sections.
  let header: Uint8Array<ArrayBuffer> | undefined;
  if (raw.startsWith("\xc5\xd0\xd3\xc6")) {
    const h = new DataView(bytes(raw.slice(0, 30)).buffer);
    const offset = h.getUint32(4, true),
      end = offset + h.getUint32(8, true);
    requireArt(
      offset >= 30 &&
        offset <= 32 &&
        h.getUint32(12, true) === 0 &&
        h.getUint32(16, true) === 0 &&
        h.getUint32(20, true) === end &&
        end + h.getUint32(24, true) === raw.length,
    );
    requireArt(h.getUint16(28, true) === 65535);
    header = bytes(raw.slice(0, offset));
    raw = raw.slice(offset, end);
  }
  requireArt(
    /^%!PS-Adobe-\d\.\d EPSF-/.test(raw) &&
      !/(%%PlateFile|%%BeginDocument|%VectorCraft_BeginData: native|%%BeginBinary)/.test(
        raw,
      ),
  );
  const mark = one(raw, "%AI9_PrivateDataBegin");
  const p = raw.indexOf("%AI24_DataStream\r", mark);
  const end = raw.indexOf("%AI9_PrivateDataEnd", mark);
  requireArt(
    p > mark && end > p && raw.slice(end).trim() === "%AI9_PrivateDataEnd",
  );
  const start = p + "%AI24_DataStream\r".length;
  const packed = decode85(raw.slice(start, end));
  requireArt(packed.startsWith("\x28\xb5\x2f\xfd"));
  const program = await codec(page, "unpack", "%AI24_ZStandard_Data" + packed);
  const display = raw.slice(0, mark);
  requireArt(
    display.includes("%AI9_PrintingDataEnd") &&
      display.includes("%%EndPageSetup") &&
      display.includes("%%PageTrailer"),
  );
  return {
    program,
    display,
    async write(changed, print) {
      const data = await codec(page, "pack", noThumbnail(changed));
      const ps = bytes(
        xmp(print) + raw.slice(mark, start) + encode85(data) + raw.slice(end),
      );
      if (!header) return ps;
      // Preserve the binary container, regenerating only its derived TIFF
      // preview. No EPS programs or payloads from this export are copied.
      const out = z.object({ dataBase64: z.string() }).parse(
        await page.execute("document.export", {
          format: "eps",
          previewFormat: "tiffColor",
          useArtboards: true,
          editableEps: false,
          thumbnails: false,
        }),
      );
      const preview = fromBase64(out.dataBase64);
      const h = new DataView(
        preview.buffer,
        preview.byteOffset,
        preview.byteLength,
      );
      const startTiff = h.getUint32(20, true);
      requireArt(
        h.getUint32(0) === 0xc5d0d3c6 &&
          startTiff + h.getUint32(24, true) === preview.length &&
          h.getUint32(startTiff) === 0x49492a00,
      );
      const tiff = preview.subarray(startTiff);
      const result = new Uint8Array(header.length + ps.length + tiff.length);
      result.set(header);
      const table = new DataView(result.buffer);
      table.setUint32(8, ps.length, true);
      table.setUint32(20, header.length + ps.length, true);
      table.setUint32(24, tiff.length, true);
      result.set(ps, header.length);
      result.set(tiff, header.length + ps.length);
      return result;
    },
  };
}

type Entry = { id: number; offset: number; raw: string };
function indexPdf(raw: string) {
  // Only classic, single-section xrefs with direct lengths and generation 0.
  // Never search arbitrary binary streams for object boundaries.
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(raw);
  requireArt(sx && raw.indexOf("startxref") === sx.index);
  const offset = Number(sx[1]);
  const table = raw.slice(offset, sx.index);
  const header = /^xref\s+0\s+(\d+)(?:\r\n?|\n)/.exec(table);
  requireArt(header && Number(header[1]) <= 20000);
  const count = Number(header[1]),
    base = header[0].length;
  const trailer = table.slice(base + count * 20);
  requireArt(
    /^\s*trailer\s*<</.test(trailer) &&
      !/\/(?:Encrypt|Prev|XRefStm|Perms)/.test(trailer),
  );
  const list: Entry[] = [];
  for (let id = 0; id < count; id++) {
    const row = table.slice(base + 20 * id, base + 20 * (id + 1));
    requireArt(/^\d{10} \d{5} [fn](?:\r\n| [\r\n])$/.test(row));
    if (row[17] === "f") continue;
    const start = Number(row.slice(0, 10));
    requireArt(
      id &&
        row.slice(11, 16) === "00000" &&
        start < offset &&
        raw.startsWith(id + " 0 obj", start),
    );
    list.push({ id, offset: start, raw: "" });
  }
  list.sort((a, b) => a.offset - b.offset);
  for (const [i, e] of list.entries()) {
    e.raw = raw.slice(e.offset, list[i + 1]?.offset ?? offset);
    requireArt(/endobj\s*$/.test(e.raw));
    const dict = e.raw.split("stream", 1)[0] ?? "";
    requireArt(
      !/\/(?:ByteRange|Sig|EmbeddedFiles|AcroForm|Encrypt|Annots|XRef|ObjStm|OpenAction|JavaScript|AA\b|Filespec|Perms|Linearized)/.test(
        dict,
      ),
    );
  }
  function unique(re: RegExp) {
    const entries = list.filter((e) =>
      re.test(e.raw.split("stream", 1)[0] ?? ""),
    );
    requireArt(entries.length === 1 && entries[0]);
    return entries[0];
  }
  function ref(e: Entry, key: string) {
    const ids = Array.from(
      e.raw.matchAll(new RegExp("/" + key + "\\s+(\\d+) 0 R", "g")),
    );
    const child = list.find((c) => c.id === Number(ids[0]?.[1]));
    requireArt(ids.length === 1 && child);
    return child;
  }
  function stream(e: Entry) {
    const m =
      /^(\d+ 0 obj\s*<<[^<>]*?\/Length\s+)(\d+)((?:\/Subtype\/XML\/Type\/Metadata)?\s*>>\s*stream(?:\r\n|\n))/.exec(
        e.raw,
      );
    requireArt(m && m[0].length < 1024);
    const body = e.raw.slice(m[0].length, m[0].length + Number(m[2]));
    const rest = e.raw.slice(m[0].length + body.length);
    requireArt(/^\s*endstream\s*endobj\s*$/.test(rest));
    return {
      body,
      header: m[1] ?? "",
      replace: (data: string) =>
        m[1] + String(data.length) + m[3] + data + rest,
    };
  }
  function rebuild(changes: Map<Entry, string>) {
    const rows = table.split("");
    let out = raw.slice(0, list[0]?.offset);
    for (const e of list) {
      const loc = String(out.length).padStart(10, "0");
      for (let j = 0; j < 10; j++) rows[base + 20 * e.id + j] = loc[j] ?? "";
      out += changes.get(e) ?? e.raw;
    }
    return bytes(
      out + rows.join("") + "startxref\n" + out.length + "\n%%EOF\n",
    );
  }
  return { ref, unique, stream, rebuild };
}
async function pdf(page: CraftPage, raw: string): Promise<Paired> {
  const { unique, ref, stream, rebuild } = indexPdf(raw);
  const leaf = unique(/\/Type\s*\/Page\b/);
  requireArt(
    !/\/(Rotate|UserUnit|Group)\b/.test(leaf.raw) &&
      /\/PieceInfo\s*<<\s*\/Illustrator\s+\d+ 0 R\s*>>/.test(leaf.raw),
  );
  const owner = ref(leaf, "Illustrator"),
    priv = ref(owner, "Private"),
    content = ref(leaf, "Contents");
  const date = /\/LastModified\s*\(D:[^()]+\)/;
  requireArt(
    leaf.raw.match(date)?.[0] &&
      leaf.raw.match(date)?.[0] === owner.raw.match(date)?.[0],
  );
  const num = Number(/\/NumBlock\s+(\d+)/.exec(priv.raw)?.[1]);
  requireArt(
    num >= 1 &&
      num <= 192 &&
      priv.raw.match(/\/AIPrivateData\d+/g)?.length === num,
  );
  const chunks = Array.from({ length: num }, (_, i) =>
    ref(priv, "AIPrivateData" + (i + 1)),
  );
  requireArt(
    new Set(chunks).size === num &&
      chunks.every((e) => !stream(e).header.includes("/Filter")),
  );
  const start = chunks.findIndex((e) =>
    /^%AI(?:12_CompressedData|24_ZStandard_Data)/.test(stream(e).body),
  );
  requireArt(start === 0 || start === 1);
  const body = chunks
    .slice(start)
    .map((e) => stream(e).body)
    .join("");
  const zstd = body.startsWith("%AI24_ZStandard_Data");
  const tag = zstd ? "%AI24_ZStandard_Data" : "%AI12_CompressedData";
  const program = zstd
    ? await codec(page, "unpack", body)
    : await flate(body.slice(tag.length), true);
  requireArt(
    program.startsWith("%!PS-Adobe-") &&
      program.includes("%%Creator: Adobe Illustrator"),
  );
  const c = stream(content);
  requireArt(/<<\s*\/Filter\s*\/FlateDecode\s*\/Length\s*$/.test(c.header));
  const display = await flate(c.body, true);
  const meta = ref(priv, "AIMetaData");
  const catalog = unique(/\/Type\s*\/Catalog\b/);
  const xml = catalog.raw.includes("/Metadata")
    ? ref(catalog, "Metadata")
    : undefined;
  return {
    program,
    display,
    async write(changed, print) {
      const data =
        tag +
        (zstd
          ? await codec(page, "pack", changed)
          : await flate(changed, false));
      const count = chunks.length - start;
      requireArt(
        data.length > (count - 1) * 65536 && data.length <= count * 65536,
      );
      const changes = new Map<Entry, string>();
      for (const [i, e] of chunks.entries()) {
        const part = stream(e);
        changes.set(
          e,
          part.replace(
            i < start
              ? noThumbnail(part.body)
              : data.slice((i - start) * 65536, (i - start + 1) * 65536),
          ),
        );
      }
      changes.set(meta, stream(meta).replace(noThumbnail(stream(meta).body)));
      if (xml) changes.set(xml, stream(xml).replace(xmp(stream(xml).body)));
      changes.set(content, c.replace(await flate(print, false)));
      const stamp =
        "/LastModified(D:" +
        new Date().toISOString().slice(0, 19).replace(/\D/g, "") +
        "Z)";
      changes.set(
        leaf,
        leaf.raw.replace(date, stamp).replace(/\/Thumb\s+\d+ 0 R/, ""),
      );
      changes.set(owner, owner.raw.replace(date, stamp));
      return rebuild(changes);
    },
  };
}
export async function container(page: CraftPage, format: string, raw: string) {
  requireArt(raw.length <= 12 << 20);
  return format === "ai" ? pdf(page, raw) : eps(page, raw);
}
