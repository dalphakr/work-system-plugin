// The engine sniffs the input but chooses the writer by file name. Check the
// package identity first so a renamed presentation cannot be silently converted.
const kinds: Record<string, string> = {
  pptx: "presentation",
  potx: "template",
  ppsx: "slideshow",
};
const invalid = () =>
  new Error("The file contents do not match this presentation format.");
const decoder = new TextDecoder();
const maxTypes = 8 * 1024 * 1024;

async function readTypes(data: Uint8Array<ArrayBuffer>, method: number) {
  if (method === 0) return decoder.decode(data);
  if (method !== 8) throw invalid();
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxTypes) {
      await reader.cancel();
      throw invalid();
    }
    chunks.push(value);
  }
  return new Blob(chunks).text();
}

export async function checkPackage(
  bytes: Uint8Array<ArrayBuffer>,
  extension: string,
) {
  const zip = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const short = (i: number) => zip.getUint16(i, true);
  const word = (i: number) => zip.getUint32(i, true);
  let end = bytes.length - 22;
  const first = Math.max(0, end - 65535);
  while (
    end >= first &&
    (word(end) !== 0x06054b50 || end + 22 + short(end + 20) !== bytes.length)
  )
    --end;
  if (end < first) throw invalid();
  let offset = word(end + 16);
  const count = short(end + 10);
  let native = false,
    office = false,
    types: string | undefined;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || word(offset) !== 0x02014b50) throw invalid();
    const start = offset + 46;
    const name = decoder.decode(
      bytes.subarray(start, start + short(offset + 28)),
    );
    if (name === "presentation.json") native = true;
    if (name === "ppt/presentation.xml") office = true;
    if (/\/vbaProject\.bin$/i.test(name))
      throw new Error("Macro-enabled decks cannot be saved safely.");
    if (name === "[Content_Types].xml") {
      const local = word(offset + 42);
      if (types != null || local + 30 > end || word(local) !== 0x04034b50)
        throw invalid();
      const pos = local + 30 + short(local + 26) + short(local + 28);
      const size = word(offset + 20);
      if (size > maxTypes || word(offset + 24) > maxTypes || pos + size > end)
        throw invalid();
      types = await readTypes(
        bytes.subarray(pos, pos + size),
        short(offset + 10),
      );
    }
    offset =
      start + short(offset + 28) + short(offset + 30) + short(offset + 32);
  }
  if (native && !office && extension === "deckcraft") return;
  const kind = kinds[extension];
  if (
    !office ||
    native ||
    !kind ||
    !types?.includes(
      `application/vnd.openxmlformats-officedocument.presentationml.${kind}.main+xml`,
    ) ||
    /macroEnabled/i.test(types)
  )
    throw invalid();
}
