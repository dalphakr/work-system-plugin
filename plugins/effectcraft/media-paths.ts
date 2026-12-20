// Only rewrite footage, image sequence and proxy references. Keep all other
// tokens verbatim, including ticks that do not fit into a JS safe integer.
type MapPath = (original: string) => string;

function jsonPaths(text: string, map: MapPath) {
  type Frame = { key: string; field: string; isArray: boolean };
  // Read the discriminator independently of key order. Only path tokens
  // are replaced below, so the parsed numbers never reach the saved file.
  const items = JSON.parse(text)?.items;
  const frames: Frame[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[[\]{}:,]|[^\s,[\]{}:"]+/g;
  let key = false;
  let result = "";
  let start = 0;
  for (const token of text.matchAll(tokens)) {
    const part = token[0];
    const top = frames.at(-1);
    if (part === "{" || part === "[") {
      frames.push({ key: top?.field ?? "", field: "", isArray: part === "[" });
      key = part === "{";
      continue;
    }
    if (!top) continue;
    if (part === "}" || part === "]") {
      frames.pop();
      continue;
    }
    if (part === ",") {
      key = !top.isArray;
      continue;
    }
    if (part === ":") {
      key = false;
      continue;
    }
    if (!part.startsWith('"')) continue;
    if (key) {
      top.field = JSON.parse(part);
      continue;
    }
    if (frames[1]?.key !== "items") continue;
    const sequence = top.isArray && top.key === "sequence";
    if (!sequence && top.field !== "path") continue;
    const depth = frames.length - (sequence ? 1 : 0);
    if (
      !(
        depth === 4 &&
        frames[3]?.key === "kind" &&
        items?.[frames[2]?.key ?? ""]?.kind?.type === "Footage"
      ) &&
      !(
        depth === 5 &&
        frames[3]?.key === "proxy" &&
        frames[4]?.key === "footage"
      )
    )
      continue;
    const original: string = JSON.parse(part);
    const next = map(original);
    if (next === original) continue;
    result += text.slice(start, token.index) + JSON.stringify(next);
    start = (token.index ?? 0) + part.length;
  }
  return start ? result + text.slice(start) : text;
}

function xmlPaths(text: string, map: MapPath) {
  if (text.includes("<!DOCTYPE"))
    throw Error("Unsupported document type declaration.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const root = doc.documentElement;
  if (root.localName !== "EffectCraftProject")
    throw Error("Invalid EffectCraft XML.");
  let changed = false;
  const field = (node: Element | null | undefined, name: string) =>
    node?.querySelector(`:scope > m[n="${name}"]`)?.firstElementChild;
  const items = field(root.firstElementChild, "items");
  for (const item of Array.from(items?.children ?? [])) {
    const obj = item.firstElementChild;
    const kind = field(obj, "kind");
    for (const source of [
      field(kind, "type")?.textContent === "Footage" ? kind : null,
      field(field(obj, "proxy"), "footage"),
    ]) {
      if (!source) continue;
      for (const node of [
        field(source, "path"),
        ...Array.from(field(source, "sequence")?.children ?? []),
      ]) {
        if (node?.localName !== "str") continue;
        const original = node.textContent ?? "";
        const next = map(original);
        if (next !== original) {
          node.textContent = next;
          changed = true;
        }
      }
    }
  }
  if (!changed) return text;
  // Preserve the native XML declaration and CR escaping.
  return (
    text.slice(0, text.indexOf("<EffectCraftProject")) +
    new XMLSerializer().serializeToString(root).replaceAll("\r", "&#13;") +
    "\n"
  );
}

export function mediaPaths(bytes: Uint8Array, map: MapPath) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!text.includes('"path"') && !text.includes('"sequence"')) return bytes;
  const output = text.trimStart().startsWith("<")
    ? xmlPaths(text, map)
    : jsonPaths(text, map);
  return output === text ? bytes : new TextEncoder().encode(output);
}
