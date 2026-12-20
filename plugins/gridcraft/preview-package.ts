import { unavailable } from "./preview-table.ts";

// Read only referenced XML parts in this package. Never open external links,
// macros, embedded applications or a second workbook.
export function spreadsheetParts(
  bytes: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const short = (at: number) => data.getUint16(at, true);
  const word = (at: number) => data.getUint32(at, true);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  while (
    end >= min &&
    (word(end) !== 0x06054b50 || end + 22 + short(end + 20) !== bytes.length)
  )
    end--;
  if (end < min || word(end + 4) !== 0 || short(end + 10) > 4096) unavailable();
  const directory = word(end + 16);
  const entries = new Map<string, number>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let offset = directory, i = 0; i < short(end + 10); i++) {
    if (offset + 46 > end || word(offset) !== 0x02014b50) unavailable();
    const next = offset + 46 + short(offset + 28);
    const path = decoder.decode(bytes.subarray(offset + 46, next));
    if (entries.has(path)) unavailable();
    entries.set(path, offset);
    offset = next + short(offset + 30) + short(offset + 32);
  }
  let remaining = 24 * 1024 * 1024;
  async function xml(path: string) {
    signal.throwIfAborted();
    const entry = entries.get(path);
    if (entry === undefined || short(entry + 8) & 1) unavailable();
    const method = short(entry + 10);
    const length = word(entry + 24);
    const offset = word(entry + 42);
    if (
      length > remaining ||
      offset + 30 > directory ||
      word(offset) !== 0x04034b50 ||
      short(offset + 8) !== method
    )
      unavailable();
    remaining -= length;
    const from = offset + 30 + short(offset + 26) + short(offset + 28);
    const to = from + word(entry + 20);
    if (to > directory || (method !== 0 && method !== 8)) unavailable();
    let source = bytes.subarray(from, to);
    if (method === 8) {
      const reader = new Blob([source])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"), { signal })
        .getReader();
      source = new Uint8Array(length);
      let pos = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (pos + value.length > length) {
          await reader.cancel();
          unavailable();
        }
        source.set(value, pos);
        pos += value.length;
      }
      if (pos !== length) unavailable();
    }
    if (source.length !== length) unavailable();
    const text = decoder.decode(source);
    if (/<!DOCTYPE|<\?xml-stylesheet/i.test(text)) unavailable();
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) unavailable();
    return doc.documentElement;
  }

  async function links(path: string) {
    const base = path.slice(0, path.lastIndexOf("/") + 1);
    const rels = await xml(`${base}_rels/${path.slice(base.length)}.rels`);
    const targets = new Map<string, string>();
    for (const rel of children(rels, "Relationship")) {
      const target = rel.getAttribute("Target");
      const id = rel.getAttribute("Id");
      if (
        !target ||
        !id ||
        rel.getAttribute("TargetMode") === "External" ||
        /[:?#\\]/.test(target)
      )
        continue;
      const parts: string[] = [];
      for (const part of (target.startsWith("/")
        ? target
        : base + target
      ).split("/")) {
        if (part === "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
      }
      if (targets.has(id)) unavailable();
      targets.set(id, parts.join("/"));
    }
    return (node: Element) => {
      const id = Array.from(node.attributes).find(
        (a) =>
          a.localName === "id" && a.namespaceURI?.endsWith("/relationships"),
      )?.value;
      const target = id && targets.get(id);
      if (!target?.startsWith("xl/") || !target.endsWith(".xml")) unavailable();
      return target;
    };
  }
  return { xml, links, has: (path: string) => entries.has(path) };
}

export function children(node: Element | undefined, name: string) {
  return node
    ? Array.from(node.children).filter((c) => c.localName === name)
    : [];
}
export function first(node: Element | undefined, name: string) {
  return node?.getElementsByTagNameNS("*", name)[0];
}

export function position(ref: string) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(ref);
  if (!match?.[1]) unavailable();
  let col = 0;
  for (const char of match[1].toUpperCase())
    col = col * 26 + char.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (row > 1048576 || col > 16384) unavailable();
  return { row, col };
}
