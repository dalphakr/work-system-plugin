// Keep offsets in the original UTF-8 string. DOMParser resolves namespaces
// and subjects. The small lexical pass only supplies ranges for approved edits.
export const crs = "http://ns.adobe.com/camera-raw-settings/1.0/";
export const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const photoshop = "http://ns.adobe.com/photoshop/1.0/";
const lc = "http://ns.lightcraft.app/lc/1.0/";
const limit = 1024 ** 2;
const encoder = new TextEncoder();
export function requireXmp(
  ok: unknown,
  reason = "This XMP layout cannot be changed safely.",
): asserts ok {
  if (!ok) throw new Error(reason);
}
export function xmlText(bytes: Uint8Array) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}
export function xmlDocument(text: string) {
  requireXmp(!/<!DOCTYPE|<!ENTITY/i.test(text), "Unsupported XMP declaration.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  requireXmp(
    !doc.doctype && !doc.querySelector("parsererror"),
    "Invalid XMP metadata.",
  );
  return doc;
}
export function legacyXmp(doc: Document) {
  let legacy = false,
    adobe = false;
  for (const el of doc.getElementsByTagName("*")) {
    if (
      (el.namespaceURI === lc && el.localName === "settings") ||
      el.hasAttributeNS(lc, "settings")
    )
      legacy = true;
    if (
      el.namespaceURI === crs ||
      Array.from(el.attributes).some((attr) => attr.namespaceURI === crs)
    )
      adobe = true;
  }
  requireXmp(
    !legacy || !adobe,
    "This file contains both Darkroom and Camera Raw settings. The original is protected.",
  );
  return legacy;
}

type Range = { start: number; end: number };
type Bounds = Range & { inside: number; close: number; empty: boolean };
type Edit = Range & { value: string };
type Field = Element | Attr;

function locations(text: string, doc: Document) {
  const nodes = Array.from(doc.getElementsByTagName("*"));
  requireXmp(nodes.length <= 30000);
  const elements = new Map<Element, Bounds>(),
    attrs = new Map<Attr, Range>();
  const stack: Element[] = [];
  const attr = /\s+([^\s=<>/]+)\s*=\s*(["'])([^<]*?)\2/uy;
  const name = /<(\/?)([^\s<>/]+)/uy,
    close = /\s*(\/?)>/uy;
  let pos = 0,
    n = 0;
  while (pos < text.length) {
    const at = text.indexOf("<", pos);
    if (at < 0) break;
    const skip = text.startsWith("<!--", at)
      ? "-->"
      : text.startsWith("<![CDATA[", at)
        ? "]]>"
        : text.startsWith("<?", at)
          ? "?>"
          : null;
    if (skip) {
      const end = text.indexOf(skip, at + 2);
      requireXmp(end >= 0);
      pos = end + skip.length;
      continue;
    }
    name.lastIndex = at;
    const tag = name.exec(text);
    requireXmp(tag);
    const element = tag[1] ? stack.pop() : nodes[n++];
    requireXmp(element && tag[2] === element.tagName);
    pos = name.lastIndex;
    if (!tag[1]) {
      for (;;) {
        attr.lastIndex = pos;
        const field = attr.exec(text);
        if (!field) break;
        const item = element.getAttributeNode(field[1] ?? "");
        requireXmp(item);
        pos = attr.lastIndex;
        attrs.set(item, {
          start: pos - 1 - (field[3]?.length ?? 0),
          end: pos - 1,
        });
      }
    }
    close.lastIndex = pos;
    const last = close.exec(text);
    requireXmp(last);
    pos = close.lastIndex;
    if (tag[1]) {
      const range = elements.get(element);
      requireXmp(range);
      range.close = at;
      range.end = pos;
    } else {
      elements.set(element, {
        start: at,
        inside: pos,
        close: pos,
        end: pos,
        empty: !!last[1],
      });
      if (!last[1]) stack.push(element);
      requireXmp(stack.length <= 64);
    }
  }
  requireXmp(n === nodes.length && !stack.length);
  return { elements, attrs };
}

export function fields(owner: Element, ns = crs) {
  const result = new Map<string, Field>();
  for (const node of [...owner.attributes, ...owner.children]) {
    if (node.namespaceURI !== ns) continue;
    requireXmp(
      !result.has(node.localName),
      "This XMP contains duplicate settings.",
    );
    result.set(node.localName, node);
  }
  return result;
}

export function scalarText(node?: Field) {
  if (!node) return undefined;
  requireXmp(
    !(node instanceof Element) ||
      (!node.childElementCount && !node.attributes.length),
  );
  return node.textContent ?? "";
}

export function sequence(field?: Field) {
  requireXmp(field instanceof Element && field.children.length === 1);
  const seq = field.firstElementChild;
  requireXmp(seq?.namespaceURI === rdf && seq.localName === "Seq");
  const items = Array.from(seq.children);
  requireXmp(
    items.every((item) => item.namespaceURI === rdf && item.localName === "li"),
  );
  return { seq, items };
}

export class XmpPacket {
  private readonly ranges;
  private readonly owner: Element;
  readonly props: Map<string, Field>;
  readonly extension?: string;
  readonly text: string;
  readonly blocked: boolean;
  constructor(text: string) {
    requireXmp(
      encoder.encode(text).length <= limit,
      "XMP exceeds the 1 MiB write limit.",
    );
    this.text = text;
    const doc = xmlDocument(text);
    requireXmp(!legacyXmp(doc));
    this.ranges = locations(text, doc);
    const root = doc.documentElement;
    const graph =
      root.namespaceURI === "adobe:ns:meta/" &&
      root.localName === "xmpmeta" &&
      root.childElementCount === 1
        ? root.firstElementChild
        : root;
    requireXmp(graph?.namespaceURI === rdf && graph.localName === "RDF");
    const owners: Element[] = [];
    for (const desc of graph.children) {
      requireXmp(
        desc.namespaceURI === rdf &&
          desc.localName === "Description" &&
          (desc.getAttributeNS(rdf, "about") ?? "") === "" &&
          !desc.hasAttributeNS(rdf, "nodeID") &&
          !desc.hasAttributeNS(rdf, "ID"),
      );
      if (fields(desc).size) owners.push(desc);
      const ext = scalarText(
        fields(desc, photoshop).get("SidecarForExtension"),
      );
      if (ext !== undefined) {
        requireXmp(this.extension === undefined);
        this.extension = ext;
      }
    }
    const [owner] = owners;
    requireXmp(
      owner && owners.length === 1,
      "Expected one Camera Raw settings description.",
    );
    this.owner = owner;
    this.props = fields(owner);
    const pv = this.read("ProcessVersion");
    const old = [
      "Exposure",
      "Contrast",
      "Brightness",
      "FillLight",
      "Shadows",
      "ToneCurve",
      "Clarity",
    ];
    const sparse =
      !pv &&
      this.read("RawFileName") &&
      !this.props.has("Version") &&
      !old.some((k) => this.props.has(k)) &&
      ![...this.props.keys()].some((k) => k.endsWith("2012"));
    this.blocked =
      (!sparse &&
        (!pv ||
          !/^\d+(?:\.\d+)?$/.test(pv) ||
          Number(pv) < 6.6 ||
          Number(pv) > 15.4)) ||
      /<\?xpacket\b[^?]*\bend\s*=\s*["']r["']|<\?xml\s[^?]*encoding\s*=\s*["'](?!utf-8["'])/i.test(
        text,
      ) ||
      ["PresetType", "UUID", "IncrementalTemperature", "IncrementalTint"].some(
        (k) => this.props.has(k),
      ) ||
      ["AlreadyApplied", "AutoTone", "HDREditMode"].some(
        (k) => !/^(false|0)$/i.test(this.read(k) ?? "0"),
      );
  }
  read(key: string) {
    return scalarText(this.props.get(key));
  }
  matches(name: string) {
    const base = name.slice(0, name.lastIndexOf("."));
    const ext = name.slice(base.length + 1).toLowerCase();
    const raw = this.read("RawFileName");
    return (
      (!this.extension || this.extension.toLowerCase() === ext) &&
      (raw === undefined ||
        (raw.slice(0, base.length) === base &&
          raw.slice(base.length).toLowerCase() === `.${ext}`))
    );
  }
  // Patch the original spelling, never reserialize a DOM, history, XMP packet
  // padding or opaque corrections. New fields belong only to the CRS owner.
  rewrite(
    changes: Map<string, string>,
    curves: Map<string, string[]>,
    locals: Map<Field, string>,
  ) {
    requireXmp(!this.blocked);
    const edits: Edit[] = [];
    const scalar = (field: Field, next: string) => {
      const current = scalarText(field);
      if (current === next) return;
      let span: Range | undefined;
      if (field instanceof Attr) span = this.ranges.attrs.get(field);
      else {
        const r = this.ranges.elements.get(field);
        requireXmp(r && !r.empty);
        span = { start: r.inside, end: r.close };
      }
      requireXmp(span && this.text.slice(span.start, span.end) === current);
      edits.push({ ...span, value: next });
    };
    for (const [field, v] of locals) scalar(field, v);
    const owner = this.ranges.elements.get(this.owner);
    requireXmp(owner);
    const prefix = this.owner.lookupPrefix(crs);
    let additions = "";
    for (const [k, v] of changes) {
      const node = this.props.get(k);
      if (node) scalar(node, v);
      else {
        requireXmp(prefix && this.owner.lookupNamespaceURI(prefix) === crs);
        additions += ` ${prefix}:${k}="${v}"`;
      }
    }
    if (additions) {
      const at = owner.inside - (owner.empty ? 2 : 1);
      edits.push({ start: at, end: at, value: additions });
    }
    let append = "";
    for (const [k, points] of curves) {
      const node = this.props.get(k);
      const list = points.map((p) => `<rdf:li>${p}</rdf:li>`).join("");
      if (!node) {
        requireXmp(prefix && this.owner.lookupNamespaceURI("rdf") === rdf);
        append +=
          "<" +
          prefix +
          ":" +
          k +
          "><rdf:Seq>" +
          list +
          "</rdf:Seq></" +
          prefix +
          ":" +
          k +
          ">";
        continue;
      }
      const { seq, items } = sequence(node);
      if (items.length === points.length) {
        for (const [i, p] of points.entries()) {
          const li = items[i];
          requireXmp(li);
          scalar(li, p);
        }
      } else {
        const r = this.ranges.elements.get(seq);
        requireXmp(r && !r.empty && seq.lookupNamespaceURI("rdf") === rdf);
        const body = this.text.slice(r.inside, r.close);
        requireXmp(
          /^\s*(?:<rdf:li>\s*\d+\s*,\s*\d+\s*<\/rdf:li>\s*)+$/u.test(body),
        );
        edits.push({ start: r.inside, end: r.close, value: list });
      }
    }
    if (append) {
      if (owner.empty)
        edits.push({
          start: owner.end - 2,
          end: owner.end,
          value: `>${append}</${this.owner.tagName}>`,
        });
      else edits.push({ start: owner.close, end: owner.close, value: append });
    }
    let offset = 0,
      output = "";
    for (const edit of edits.sort(
      (a, b) => a.start - b.start || a.end - b.end,
    )) {
      requireXmp(offset <= edit.start && edit.end >= edit.start);
      output += this.text.slice(offset, edit.start) + edit.value;
      offset = edit.end;
    }
    const result = new XmpPacket(output + this.text.slice(offset));
    requireXmp(!result.blocked);
    for (const [k, v] of changes) requireXmp(result.read(k) === v);
    for (const [k, points] of curves)
      requireXmp(
        JSON.stringify(sequence(result.props.get(k)).items.map(scalarText)) ===
          JSON.stringify(points),
      );
    return result.text;
  }
}

// Created only after an edit to a confirmed RAW that has no sibling XMP.
export function newPacket(name: string) {
  requireXmp(/^[^/\\\p{Cc}]+\.[a-z\d]+$/iu.test(name));
  const escaped = name
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
  const extension = name.slice(name.lastIndexOf(".") + 1).toUpperCase();
  return (
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="' +
    rdf +
    '">\n<rdf:Description rdf:about="" xmlns:crs="' +
    crs +
    '" xmlns:photoshop="' +
    photoshop +
    '" photoshop:SidecarForExtension="' +
    extension +
    '" crs:RawFileName="' +
    escaped +
    '" crs:ProcessVersion="15.4" crs:AlreadyApplied="False" crs:HasSettings="True"/>\n</rdf:RDF></x:xmpmeta>\n'
  );
}
