// Three trees take part in a save. Only changes between the two engine
// serializations are edits. Everything else belongs to the source document.
export const office =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const slides =
  "http://schemas.openxmlformats.org/presentationml/2006/main";
export const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
const xmlns = "http://www.w3.org/2000/xmlns/";

export function guard(
  value: unknown,
  reason = "Slides couldn't match the edited content to the original presentation.",
): asserts value {
  if (!value) throw new Error(reason);
}

export function parse(xml: string) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  guard(!doc.doctype && !doc.getElementsByTagName("parsererror").length);
  return doc.documentElement;
}

export function render(node: Element) {
  const xml = new XMLSerializer().serializeToString(node);
  parse(xml);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`;
}

export function child(el: Element, name: string, ns = slides) {
  return [...el.children].find(
    (e) => e.localName === name && e.namespaceURI === ns,
  );
}

// Shape names can repeat, and a z-order change must move the real element,
// including its original extension list, not assign another object's payload.
function children(el: Element) {
  const byKey = new Map<string, Element>();
  const offsets = new Map<string, number>();
  for (const e of el.children) {
    const tag = e.localName;
    let key = `${e.namespaceURI}/${tag}`;
    if (
      e.namespaceURI === slides &&
      ["sp", "pic", "cxnSp", "graphicFrame", "grpSp"].includes(tag)
    ) {
      const nv = e.firstElementChild;
      const id = nv && child(nv, "cNvPr")?.getAttribute("id");
      guard(id);
      key += `#${id}`;
    } else if (tag === "sldId" && e.namespaceURI === slides) {
      key += `#${e.getAttributeNS(office, "id")}`;
    } else if (tag === "ext" && e.hasAttribute("uri")) {
      key += `#${e.getAttribute("uri")}`;
    } else {
      const i = offsets.get(key) ?? 0;
      offsets.set(key, i + 1);
      key += `:${i}`;
    }
    guard(!byKey.has(key));
    byKey.set(key, e);
  }
  return byKey;
}

function updateAttributes(source: Element, before: Element, after: Element) {
  for (const attr of before.attributes) {
    if (
      attr.namespaceURI !== xmlns &&
      !after.hasAttributeNS(attr.namespaceURI, attr.localName)
    )
      source.removeAttributeNS(attr.namespaceURI, attr.localName);
  }
  for (const attr of after.attributes) {
    if (
      attr.namespaceURI === xmlns ||
      before.getAttributeNS(attr.namespaceURI, attr.localName) === attr.value
    )
      continue;
    source.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  }
}

function order(el: Element, keys: string[]) {
  const known = children(el);
  const current = [...known.keys()].filter((k) => keys.includes(k));
  if (current.every((k, i) => k === keys[i])) return;
  // Don't move a shape past an unmodelled drawing or AlternateContent.
  guard(known.size === keys.length);
  for (const key of keys) {
    const node = known.get(key);
    guard(node);
    el.append(node);
  }
}

function applyEdit(
  source: Element,
  before: Element,
  after: Element,
  depth = 0,
) {
  guard(
    depth < 100 &&
      source.namespaceURI === before.namespaceURI &&
      source.localName === before.localName &&
      after.namespaceURI === before.namespaceURI &&
      after.localName === before.localName,
  );
  if (before.isEqualNode(after)) return;
  updateAttributes(source, before, after);
  if (!before.childElementCount && !after.childElementCount) {
    if (before.textContent !== after.textContent) {
      guard(
        !source.childElementCount && source.textContent === before.textContent,
      );
      source.textContent = after.textContent;
    }
    return;
  }
  const original = children(source),
    base = children(before),
    next = children(after);
  for (const [key, prior] of base) {
    if (next.has(key)) continue;
    const node = original.get(key);
    // text.set retains run styling but discards the paragraph terminator.
    if (
      !node ||
      (prior.namespaceURI === drawing && prior.localName === "endParaRPr")
    )
      continue;
    guard(
      !node.getElementsByTagNameNS("*", "extLst").length &&
        !node.getElementsByTagNameNS("*", "AlternateContent").length,
      "This edit would remove an Office extension. The original is unchanged.",
    );
    node.remove();
  }
  // Insert relative to the following sibling, so schema order and original
  // trailing extensions survive, including when a placeholder starts empty.
  let anchor: Element | undefined;
  for (const [key, node] of [...next].reverse()) {
    const prior = base.get(key);
    let target = original.get(key);
    if (!prior) {
      guard(!target);
      target = source.ownerDocument.importNode(node, true);
      const tail = [...source.children].find(
        (e) => e.localName === "extLst" || e.localName === "endParaRPr",
      );
      source.insertBefore(target, anchor ?? tail ?? null);
    } else if (!prior.isEqualNode(node)) {
      guard(target);
      applyEdit(target, prior, node, depth + 1);
    }
    if (target) anchor = target;
  }
  if (
    source.localName === "spTree" ||
    source.localName === "sldIdLst" ||
    source.localName === "grpSp"
  )
    order(source, [...next.keys()]);
}

// Editing a placeholder materializes layout geometry even on a text-only
// change. Keep inheritance when that geometry is exactly the layout's.
function inheritLayout(before: Element, after: Element, layout: Element) {
  const original = child(before, "cSld"),
    edited = child(after, "cSld"),
    layoutContent = child(layout, "cSld");
  const left = original && child(original, "spTree"),
    right = edited && child(edited, "spTree");
  const master = layoutContent && child(layoutContent, "spTree");
  if (!left || !right || !master) return;
  const shapes = children(left);
  for (const [key, shape] of children(right)) {
    const old = shapes.get(key);
    if (!old || shape.localName !== "sp") continue;
    const ph = shape.getElementsByTagNameNS(slides, "ph")[0];
    const from = child(old, "spPr"),
      to = child(shape, "spPr");
    if (
      !ph ||
      !from ||
      from.childElementCount ||
      !to?.childElementCount ||
      to.attributes.length
    )
      continue;
    const idx = ph.getAttribute("idx") ?? "0";
    const candidates = [...master.children].filter((e) => {
      const slot = e.getElementsByTagNameNS(slides, "ph")[0];
      return slot && (slot.getAttribute("idx") ?? "0") === idx;
    });
    const match =
      candidates.length === 1 && candidates[0] && child(candidates[0], "spPr");
    if (match && to.isEqualNode(match)) to.replaceChildren();
  }
}

export function editXml(
  sourceText: string,
  before: Element,
  after: Element,
  layout?: Element,
) {
  if (layout) inheritLayout(before, after, layout);
  if (before.isEqualNode(after)) return sourceText;
  const source = parse(sourceText);
  applyEdit(source, before, after);
  // A plain text edit can usually retain even the XML's original spelling.
  // Use this only when reparsing proves it yields the exact merged DOM.
  const runs = [...source.getElementsByTagNameNS(drawing, "t")];
  let i = 0;
  const text = sourceText.replace(/<a:t>([^<]*)<\/a:t>/gu, (s) => {
    const run = runs[i++];
    return run
      ? new XMLSerializer()
          .serializeToString(run.cloneNode(true))
          .replace(/ xmlns:a="[^"]+"/u, "")
      : s;
  });
  if (i && i === runs.length && parse(text).isEqualNode(source)) return text;
  return render(source);
}
