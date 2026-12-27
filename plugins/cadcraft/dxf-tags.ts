// Keep byte offsets. Legacy text can contain arbitrary code-page bytes and
// comments, proxy chunks and XRECORD values must never be decoded and re-encoded.
export type Tag = {
  code: number;
  value: string;
  start: number;
  data: number;
  end: number;
  next: number;
};
export type RecordGroup = {
  kind: string;
  section: string;
  handle: string;
  tags: Tag[];
};

const binaryPrefix = "AutoCAD Binary DXF\r\n\x1a\0";
export function requireDxf(
  test: unknown,
  reason = "The DXF structure is ambiguous.",
): asserts test {
  if (!test) throw Error(reason);
}

function octets(b: Uint8Array, start: number, end: number) {
  requireDxf(end >= start && end <= b.length && end - start <= 1024 * 1024);
  let s = "";
  for (let i = start; i < end; i += 8192)
    s += String.fromCharCode(...b.subarray(i, Math.min(end, i + 8192)));
  return s;
}

function binaryValue(
  view: DataView,
  bytes: Uint8Array,
  code: number,
  data: number,
): [number, string] {
  const range = (a: number, b: number) => code >= a && code <= b;
  if (
    range(10, 59) ||
    range(110, 149) ||
    range(210, 239) ||
    range(460, 469) ||
    range(1010, 1059)
  ) {
    const v = view.getFloat64(data, true);
    requireDxf(Number.isFinite(v));
    return [data + 8, String(v)];
  }
  if (
    range(60, 79) ||
    range(170, 179) ||
    range(270, 289) ||
    range(370, 389) ||
    range(400, 409) ||
    range(1060, 1070)
  )
    return [data + 2, String(view.getInt16(data, true))];
  if (range(90, 99) || range(420, 429) || range(440, 459) || code === 1071)
    return [data + 4, String(view.getInt32(data, true))];
  if (range(160, 169)) return [data + 8, String(view.getBigInt64(data, true))];
  if (range(290, 299)) return [data + 1, String(view.getUint8(data))];
  if (range(310, 319) || code === 1004) {
    const end = data + 1 + view.getUint8(data);
    return [end, octets(bytes, data, end)];
  }
  const end = bytes.indexOf(0, data);
  return [end + 1, octets(bytes, data, end)];
}

function* readTags(bytes: Uint8Array, binary: boolean): Generator<Tag> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lineEnd = (i: number) => (bytes[i - 1] === 13 ? i - 1 : i);
  let start = binary ? binaryPrefix.length : 0;
  let count = 0;
  while (start < bytes.length) {
    requireDxf(
      ++count <= 1_000_000,
      "This drawing exceeds the DXF preservation limit.",
    );
    let code: number, data: number, end: number, next: number, value: string;
    if (binary) {
      code = view.getUint16(start, true);
      data = start + 2;
      [end, value] = binaryValue(view, bytes, code, data);
      next = end;
      if (
        end > data &&
        bytes[end - 1] === 0 &&
        (code === 1 || code === 5 || code === 330)
      )
        end--;
    } else {
      const newline = bytes.indexOf(10, start);
      requireDxf(newline >= start && newline - start < 16);
      const field = octets(bytes, start, lineEnd(newline)).trim();
      requireDxf(/^\d{1,4}$/.test(field));
      code = Number(field);
      data = newline + 1;
      const last = bytes.indexOf(10, data);
      end = lineEnd(last < 0 ? bytes.length : last);
      next = last < 0 ? bytes.length : last + 1;
      value = octets(bytes, data, end);
    }
    requireDxf(code <= 1071 && next > start && next <= bytes.length);
    yield { code, value, start, data, end, next };
    start = next;
  }
}

export function val(group: RecordGroup, code: number) {
  return group.tags.find((t) => t.code === code)?.value.trim() ?? "";
}

export function id(s: string) {
  const key = s
    .trim()
    .toUpperCase()
    .replace(/^0+(?=.)/, "");
  requireDxf(/^[0-9A-F]{1,16}$/.test(key), "Invalid DXF handle.");
  return key;
}

export function readDxf(bytes: Uint8Array) {
  const binary =
    octets(bytes, 0, Math.min(binaryPrefix.length, bytes.length)) ===
    binaryPrefix;
  requireDxf(
    binary || !bytes.includes(0),
    "The file is not a text or binary DXF.",
  );
  let comments = false;
  const records: RecordGroup[] = [];
  const handles = new Map<string, RecordGroup>();
  const entities = new Map<string, RecordGroup>();
  const headers = new Map<string, RecordGroup>();
  const ends = new Map<string, Tag>();
  let current: RecordGroup | undefined,
    section = "",
    finished = false;
  for (const tag of readTags(bytes, binary)) {
    const { code, value } = tag;
    requireDxf(!finished);
    if (code === 999) {
      comments = true;
      if (!current) continue;
    }
    if (code === 0 || (section === "HEADER" && code === 9)) {
      const kind = value.trim().toUpperCase();
      if (code === 0 && kind === "EOF") {
        requireDxf(!section);
        finished = true;
        continue;
      }
      if (code === 0 && kind === "ENDSEC") {
        requireDxf(section && !ends.has(section));
        ends.set(section, tag);
        section = "";
        current = undefined;
        continue;
      }
      if (code === 0 && kind === "SECTION") {
        requireDxf(!section);
        section = "?";
        current = undefined;
        continue;
      }
      requireDxf(
        section && section !== "?" && (section === "HEADER") === (code === 9),
      );
      current = { section, kind, handle: "", tags: [tag] };
      if (section === "HEADER") {
        requireDxf(kind.startsWith("$"));
        if (headers.has(kind))
          requireDxf(
            kind === "$CUSTOMPROPERTYTAG" || kind === "$CUSTOMPROPERTY",
          );
        headers.set(kind, current);
      } else records.push(current);
      continue;
    }
    if (section === "?") {
      requireDxf(code === 2 && value.trim() !== "" && value.trim() !== "?");
      section = value.trim().toUpperCase();
      continue;
    }
    // THUMBNAILIMAGE and some vendor sections start with raw data.
    if (!current) {
      requireDxf(
        section &&
          !["HEADER", "ENTITIES", "BLOCKS", "TABLES", "OBJECTS"].includes(
            section,
          ),
      );
      continue;
    }
    current.tags.push(tag);
    if (
      code === (current.kind === "DIMSTYLE" ? 105 : 5) &&
      section !== "HEADER" &&
      section !== "ACDSDATA"
    ) {
      const key = id(value);
      requireDxf(
        !current.handle && key !== "0" && !handles.has(key),
        "Duplicate or invalid DXF handle.",
      );
      current.handle = key;
      handles.set(key, current);
      if (section === "ENTITIES") entities.set(key, current);
    }
  }
  requireDxf(
    finished && ends.has("HEADER") && ends.has("ENTITIES"),
    "The DXF is incomplete.",
  );
  const ver = headers.get("$ACADVER");
  requireDxf(
    ver?.tags[1]?.code === 1 && /^AC10\d{2}$/.test(ver.tags[1].value.trim()),
    "Missing DXF version.",
  );
  const version = ver.tags[1].value.trim();
  for (const record of records) {
    if (record.section === "ENTITIES")
      requireDxf(record.handle, "A drawing object has no stable handle.");
    if (
      record.kind.includes("SIGNATURE") ||
      (record.kind === "DICTIONARY" &&
        record.tags.some(
          (t) => t.code === 3 && /^(ACAD_)?(DIGITAL)?SIGNATURE/i.test(t.value),
        ))
    )
      throw Error("Signed DXF drawings are read-only.");
  }
  return {
    bytes,
    binary,
    version,
    records,
    handles,
    entities,
    headers,
    ends,
    comments,
  };
}
export type Dxf = ReturnType<typeof readDxf>;

export type Change = { start: number; end: number; data: Uint8Array };
export function apply(bytes: Uint8Array, edits: Change[]) {
  if (!edits.length) return bytes;
  edits.sort((a, b) => a.start - b.start);
  let at = 0,
    pos = 0;
  const result = new Uint8Array(
    edits.reduce((n, e) => n + e.data.length - (e.end - e.start), bytes.length),
  );
  for (const edit of edits) {
    requireDxf(
      at <= edit.start && edit.start <= edit.end && edit.end <= bytes.length,
    );
    result.set(bytes.subarray(at, edit.start), pos);
    pos += edit.start - at;
    result.set(edit.data, pos);
    pos += edit.data.length;
    at = edit.end;
  }
  result.set(bytes.subarray(at), pos);
  return result;
}
