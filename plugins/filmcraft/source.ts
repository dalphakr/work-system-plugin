// Keep byte-equivalent UTF-8 outside the targeted scalar tokens. Never
// serialize a third-party DOM, convert a big integer or resolve a file URL.
export function requireValue(
  test: unknown,
  message = "Unsupported timeline structure.",
): asserts test {
  if (!test) throw Error(message);
}
export type Change = { at: number; before: string; after: string };
export function replace(text: string, edits: Change[]) {
  let pos = 0;
  const parts: string[] = [];
  for (const { at, before, after } of edits.sort((a, b) => a.at - b.at)) {
    requireValue(
      at >= pos && before && text.startsWith(before, at),
      "Overlapping or stale timeline changes.",
    );
    parts.push(text.slice(pos, at), after);
    pos = at + before.length;
  }
  return parts.join("") + text.slice(pos);
}

export const limit = 16 * 1024 * 1024;
async function stream(
  input: Uint8Array<ArrayBuffer>,
  codec: CompressionStream | DecompressionStream,
) {
  const reader = new Blob([input]).stream().pipeThrough(codec).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw Error("This timeline exceeds the 16 MiB editing limit.");
    }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
export async function sourceBytes(
  bytes: Uint8Array<ArrayBuffer>,
  premiere: boolean,
) {
  requireValue(
    bytes.length > 0 && bytes.length <= limit,
    "Unsupported timeline size.",
  );
  const compressed = premiere && bytes[0] === 31 && bytes[1] === 139;
  if (compressed)
    requireValue(
      bytes[2] === 8 && bytes[3] === 0,
      "Unsupported Premiere gzip header.",
    );
  const unpack = async (data: Uint8Array<ArrayBuffer>) => {
    const raw = compressed
      ? await stream(data, new DecompressionStream("gzip"))
      : data;
    if (compressed)
      requireValue(
        new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(
          data.byteLength - 4,
          true,
        ) === raw.length,
        "Unexpected gzip members.",
      );
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      raw,
    );
  };
  const text = await unpack(bytes);
  return {
    text,
    async encode(next: string) {
      if (next === text) return bytes;
      const raw = new TextEncoder().encode(next);
      requireValue(raw.length <= limit);
      if (!compressed) return raw;
      const encoded = await stream(raw, new CompressionStream("gzip"));
      encoded.set(bytes.subarray(0, 10));
      requireValue(
        (await unpack(encoded)) === next,
        "Premiere verification failed.",
      );
      return encoded;
    },
  };
}

export function one<T>(values: T[]): T {
  requireValue(values.length === 1);
  return values[0] as T;
}
export function children(e: Element, name: string) {
  return Array.from(e.children).filter((el) => el.tagName === name);
}
export function child(e: Element, path: string): Element {
  return path.split("/").reduce((node, tag) => one(children(node, tag)), e);
}
export function optional(e: Element, name: string) {
  const list = children(e, name);
  requireValue(list.length <= 1);
  return list[0];
}
export function xmlEscape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export class Xml {
  readonly root: Element;
  readonly text: string;
  private readonly tags = new WeakMap<Element, { at: number; raw: string }>();
  constructor(text: string, root: string) {
    this.text = text;
    const body =
      root === "fcpxml" ? text.replace(/<!DOCTYPE\s+fcpxml\s*>/, "") : text;
    requireValue(
      !/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|<\?xml[^>]*encoding\s*=\s*["'](?!utf-8["'])/i.test(
        body,
      ),
    );
    this.root = new DOMParser().parseFromString(
      text,
      "application/xml",
    ).documentElement;
    requireValue(
      this.root.tagName === root && !this.root.querySelector("parsererror"),
      "Invalid timeline XML.",
    );
    // Walk start tags in the same order as the DOM. Ignore markup inside
    // comments, processing instructions, CDATA, and quoted attributes.
    const nodes = [this.root, ...this.root.getElementsByTagName("*")];
    requireValue(nodes.length <= 180000);
    let index = 0;
    for (const m of text.matchAll(
      /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<([^!?/\s>]+?)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/g,
    )) {
      if (!m[1]) continue;
      const node = nodes[index++];
      requireValue(node && node.tagName === m[1] && !node.namespaceURI);
      this.tags.set(node, { at: m.index, raw: m[0] });
    }
    requireValue(index === nodes.length);
  }
  leaf(node: Element, after: string): Change {
    const tag = this.tags.get(node);
    requireValue(
      tag && node.childNodes.length === 1 && node.firstChild?.nodeType === 3,
    );
    const at = tag.at + tag.raw.length;
    const end = this.text.indexOf("<", at);
    requireValue(this.text.startsWith(`</${node.tagName}`, end));
    return { at, before: this.text.slice(at, end), after };
  }
  attr(node: Element, name: string, after: string): Change {
    const tag = this.tags.get(node);
    requireValue(tag);
    for (const m of tag.raw.matchAll(/\s+([^\s=]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
      if (m[1] === name && m[2])
        return {
          at: tag.at + m.index + m[0].length - m[2].length,
          before: m[2],
          after: `"${xmlEscape(after)}"`,
        };
    }
    throw Error("The source is missing a required attribute.");
  }
}

// Index raw JSON property values by their owning object. A repeated key
// cannot be targeted unambiguously, even when its escape spelling differs.
export class JsonSource {
  readonly root: unknown;
  private readonly tokens = new WeakMap<
    object,
    Map<string, { at: number; before: string }>
  >();
  constructor(text: string) {
    this.root = JSON.parse(text);
    const tokens = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g;
    let count = 0;
    function take() {
      const m = tokens.exec(text);
      requireValue(m && ++count < 750000);
      return { at: m.index, before: m[0] };
    }
    const walk = (v: unknown, depth: number) => {
      requireValue(depth < 80);
      const token = take();
      if (!v || typeof v !== "object") return token;
      const list = Array.isArray(v);
      const fields = new Map<string, { at: number; before: string }>();
      this.tokens.set(v, fields);
      const keys = Object.keys(v);
      for (let n = 0; n < keys.length; n++) {
        if (n) requireValue(take().before === ",");
        const k = list ? String(n) : JSON.parse(take().before);
        if (!list) requireValue(take().before === ":");
        requireValue(Object.hasOwn(v, k) && !fields.has(k));
        fields.set(k, walk(Reflect.get(v, k), depth + 1));
      }
      requireValue(
        take().before === (list ? "]" : "}"),
        "Duplicate JSON field.",
      );
      return token;
    };
    walk(this.root, 0);
  }
  change(owner: object, key: string, value: string | number): Change {
    const token = this.tokens.get(owner)?.get(key);
    requireValue(token && typeof Reflect.get(owner, key) === typeof value);
    return { ...token, after: JSON.stringify(value) };
  }
}
