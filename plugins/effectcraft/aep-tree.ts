// Source coordinates for the verified subset of the pinned craft-aep reader.
// AEPX's bdata encodes the same records as RIFX. Never reserialize the tree.
export type Chunk = {
  tag: string;
  data: Uint8Array;
  offset: number;
  children: Chunk[];
};
const empty = new Uint8Array();
function group(tag: string): Chunk {
  return { tag, data: empty, offset: -1, children: [] };
}
export function requireField(ok: unknown): asserts ok {
  if (!ok)
    throw Error("Motion could not verify the After Effects source layout.");
}
export function child(parent: Chunk, tag: string) {
  const found = parent.children.filter((node) => node.tag === tag);
  const first = found[0];
  requireField(first && found.length === 1);
  return first;
}
const utf8 = new TextDecoder("utf-8", { fatal: true });
export function named(group: Chunk, match: string, kind: string) {
  let result: Chunk | undefined;
  for (const [i, node] of group.children.entries()) {
    if (node.tag !== "tdmn") continue;
    const end = node.data.indexOf(0);
    if (utf8.decode(node.data.subarray(0, end < 0 ? undefined : end)) !== match)
      continue;
    requireField(!result);
    result = group.children[i + 1];
    requireField(result?.tag === kind);
  }
  return result;
}
export function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
}
const branches = new Set([
  "Fold",
  "Item",
  "Sfdr",
  "Layr",
  "tdgp",
  "tdbs",
  "list",
]);
const records = new Set([
  "svap",
  "head",
  "idta",
  "iide",
  "cdta",
  "ldta",
  "tdmn",
  "tdsb",
  "tdb4",
  "cdat",
  "lhd3",
  "ldat",
]);
const maxNodes = 500_000;
function binaryTree(src: Uint8Array) {
  const data = view(src);
  const tag = (i: number) => String.fromCharCode(...src.subarray(i, i + 4));
  requireField(tag(0) === "RIFX" && tag(8) === "Egg!");
  const limit = data.getUint32(4) + 8;
  requireField(limit >= 12 && limit <= src.length);
  let count = 0;
  function visit(parent: Chunk, pos: number, end: number, depth: number) {
    requireField(depth <= 64);
    while (pos < end) {
      requireField(++count <= maxNodes && pos + 8 <= end);
      const id = tag(pos);
      const size = data.getUint32(pos + 4);
      const start = pos + 8;
      const stop = start + size;
      requireField(stop <= end);
      if (id === "LIST") {
        requireField(size >= 4);
        const node = group(tag(start));
        requireField(!records.has(node.tag));
        if (branches.has(node.tag)) visit(node, start + 4, stop, depth + 1);
        parent.children.push(node);
      } else {
        requireField(!branches.has(id));
        parent.children.push({
          tag: id,
          offset: start,
          data: src.subarray(start, stop),
          children: [],
        });
      }
      pos = stop + (stop < end ? size % 2 : 0);
    }
    requireField(pos === end);
  }
  const root = group("Egg!");
  visit(root, 12, limit, 1);
  return root;
}
function xmlTree(src: Uint8Array) {
  const text = utf8.decode(src);
  requireField(
    !text.includes("<!DOCTYPE") &&
      !text.includes("<!ENTITY") &&
      !text.includes("\0"),
  );
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const root = doc.documentElement;
  const ns = "http://www.adobe.com/products/aftereffects";
  requireField(
    root.tagName === "AfterEffectsProject" &&
      root.namespaceURI === ns &&
      root.getAttribute("majorVersion") === "1" &&
      root.getAttribute("minorVersion") === "0" &&
      !doc.doctype,
  );
  // One character per original byte, even before non-ASCII strings. Ignore markup
  // in CDATA, comments and processing instructions. Pair each lexical start
  // with its parsed element so an attribute or string can never redirect a patch.
  const raw = new TextDecoder("latin1").decode(src);
  const tokens = raw.matchAll(
    /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<([\w.-]+)(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
  );
  function nextTag() {
    for (const token of tokens) if (token[1]) return token;
    return undefined;
  }
  let count = 0;
  function visit(element: Element, depth: number): Chunk {
    requireField(++count <= maxNodes && depth <= 64);
    const tag = element.tagName;
    const token = nextTag();
    requireField(token && token[1] === tag && element.namespaceURI === ns);
    const node = group(tag);
    if (records.has(tag)) {
      const hex = element.getAttribute("bdata");
      requireField(
        hex !== null &&
          !element.childNodes.length &&
          element.attributes.length === 1 &&
          !(hex.length % 2) &&
          /^[0-9a-f]*$/.test(hex),
      );
      const attribute = `bdata="${hex}"`;
      const pos = token[0].indexOf(attribute);
      requireField(pos > 0 && token[0].endsWith("/>"));
      node.offset = token.index + pos + 7;
      node.data = new Uint8Array(hex.length / 2);
      for (let i = 0; i < node.data.length; i++)
        node.data[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    for (const el of element.children) node.children.push(visit(el, depth + 1));
    return node;
  }
  const result = visit(root, 1);
  requireField(!nextTag());
  return result;
}

export function layersOf(src: Uint8Array, xml: boolean) {
  requireField(src.length >= 12 && src.length <= 32 * 1024 * 1024);
  const root = xml ? xmlTree(src) : binaryTree(src);
  const head = view(child(root, "head").data);
  const version = head.getUint32(4);
  // Only layouts exercised with independent authoring fixtures.
  requireField(
    head.byteLength === 20 &&
      version === view(child(root, "svap").data).getUint32(0) &&
      ((head.getUint32(0) === 0x00610005 && version === 0x0f110e02) ||
        (!xml && head.getUint32(0) === 0x00600009 && version === 0x0f0b0665) ||
        (!xml && head.getUint32(0) === 0x0061000a && version === 0x0f128659)),
  );
  const seen = new Set<number>();
  function remember(id: number) {
    requireField(id && !seen.has(id));
    seen.add(id);
  }
  const result: { header: Chunk; layers: Chunk[] }[] = [];
  // Match import/build.rs: depth-first folder order, then Layr children
  // in file order. View layers (CLay, SLay, DLay) are never edit targets.
  function folder(parent: Chunk) {
    for (const item of parent.children) {
      if (item.tag !== "Item") continue;
      const data = view(child(item, "idta").data);
      const id = data.getUint32(16);
      remember(id);
      if (item.children.some((n) => n.tag === "iide"))
        requireField(view(child(item, "iide").data).getUint32(0, true) === id);
      if (data.getUint16(0) === 1) folder(child(item, "Sfdr"));
      if (data.getUint16(0) !== 4) continue;
      requireField(child(item, "cdta").data.length >= 176);
      const layers = item.children.filter((n) => n.tag === "Layr");
      for (const layer of layers) {
        const header = child(layer, "ldta").data;
        requireField(header.length === 164);
        remember(view(header).getUint32(0));
      }
      result.push({ header: child(item, "cdta"), layers });
    }
  }
  folder(child(root, "Fold"));
  return result;
}

export function patchField(
  output: Uint8Array,
  xml: boolean,
  node: Chunk,
  index: number,
  bytes: Uint8Array,
) {
  requireField(
    node.offset >= 0 && index >= 0 && index + bytes.length <= node.data.length,
  );
  const encode = (data: Uint8Array) =>
    xml
      ? new TextEncoder().encode(
          Array.from(data, (b) => b.toString(16).padStart(2, "0")).join(""),
        )
      : data;
  const start = node.offset + index * (xml ? 2 : 1);
  const original = encode(node.data.subarray(index, index + bytes.length));
  requireField(original.every((v, i) => output[start + i] === v));
  output.set(encode(bytes), start);
}
