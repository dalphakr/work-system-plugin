// A Word file has two different baselines. The source is the file as received.
// The projection is what the engine writes before any edit. Never infer a
// deletion from something absent in the projection.
export const word =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const office =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const space = "http://www.w3.org/XML/1998/namespace";
const xmlns = "http://www.w3.org/2000/xmlns/";

export function requireSafe(ok: unknown): asserts ok {
  if (!ok)
    throw new Error(
      "Docs can't preserve this Word document through that change.",
    );
}

export function xml(text: string) {
  requireSafe(!/<!DOCTYPE/i.test(text));
  const doc = new DOMParser().parseFromString(text, "application/xml");
  requireSafe(!doc.doctype && !doc.getElementsByTagName("parsererror").length);
  return doc.documentElement;
}

export function serialize(root: Element) {
  const result = new XMLSerializer().serializeToString(root.ownerDocument);
  requireSafe(xml(result).isEqualNode(root));
  return result;
}

function sameName(a: Element, b: Element) {
  return a.namespaceURI === b.namespaceURI && a.localName === b.localName;
}

function isWord(e: Element, name: string) {
  return e.namespaceURI === word && e.localName === name;
}

function attribute(element: Element, attr: Attr) {
  return element.getAttributeNS(attr.namespaceURI, attr.localName);
}

function mergeAttributes(target: Element, before: Element, after: Element) {
  for (const attr of before.attributes) {
    if (attr.namespaceURI === xmlns || attribute(after, attr) !== null)
      continue;
    requireSafe(attribute(target, attr) === attr.value);
    target.removeAttributeNS(attr.namespaceURI, attr.localName);
  }
  for (const attr of after.attributes) {
    const old = attribute(before, attr);
    if (old === attr.value || attr.namespaceURI === xmlns) continue;
    requireSafe(attribute(target, attr) === old);
    target.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  }
}

// Keep the original markup surrounding a text change, including whitespace,
// prefixes and entities outside the edited nodes. The XML parser has already
// validated the tree. Check the correspondence again after splicing.
function spliceText(
  source: string,
  target: Element,
  updates: Map<Element, string>,
) {
  const elements = target.getElementsByTagName("*");
  let index = -1;
  let offset = 0;
  const result: string[] = [];
  const tags =
    /<(?:!--[\s\S]*?--|!\[CDATA\[[\s\S]*?\]\]|\?[\s\S]*?\?|(?:[^"'>]|"[^"]*"|'[^']*')*)>/g;
  for (const match of source.matchAll(tags)) {
    const tag = match[0];
    if (tag.startsWith("</") || tag.startsWith("<!") || tag.startsWith("<?"))
      continue;
    const e = index === -1 ? target : elements[index];
    index++;
    requireSafe(e && tag.slice(1).split(/[\s/>]/, 1)[0] === e.tagName);
    const value = updates.get(e);
    if (value === undefined) continue;
    const start = match.index + tag.length;
    const end = source.indexOf("<", start);
    requireSafe(
      !tag.endsWith("/>") && end >= start && source.startsWith("</", end),
    );
    result.push(
      source.slice(offset, start),
      value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;"),
    );
    offset = end;
  }
  requireSafe(index === elements.length);
  const patched = result.join("") + source.slice(offset);
  requireSafe(xml(patched).isEqualNode(target));
  return patched;
}

function at(list: Element[], index: number) {
  const item = list[index];
  requireSafe(item);
  return item;
}

function changedRange(old: Element[], next: Element[]) {
  let first = 0;
  while (first < old.length && old[first]?.isEqualNode(next[first] ?? null))
    first++;
  let end = old.length,
    until = next.length;
  while (
    end > first &&
    until > first &&
    old[end - 1]?.isEqualNode(next[until - 1] ?? null)
  ) {
    end--;
    until--;
  }
  return { first, end, until };
}

// Replace a simple run by split runs (e.g. applying bold to one word) only
// when the old run has no extra source markup that would be lost.
function canReplace(actual: Element, old: Element) {
  if (actual.isEqualNode(old)) return true;
  if (!isWord(old, "r") || !isWord(actual, "r")) return false;
  const a = actual.cloneNode(true) as Element;
  const b = old.cloneNode(true) as Element;
  for (const run of [a, b]) {
    for (const text of run.getElementsByTagNameNS(word, "t")) {
      if (text.textContent?.trim() === text.textContent)
        text.removeAttributeNS(space, "space");
    }
  }
  return a.isEqualNode(b);
}

// Adjacent runs with identical properties may be coalesced by the reader.
// Keep source run boundaries and revision attributes. Diff Unicode scalars
// rather than narrowing a change to half of a surrogate pair.
export function editFragments(parts: string[], before: string, after: string) {
  requireSafe(parts.length && parts.join("") === before);
  const a = Array.from(before),
    b = Array.from(after);
  let left = 0,
    right = a.length,
    end = b.length;
  while (left < right && a[left] === b[left]) left++;
  while (right > left && end > left && a[right - 1] === b[end - 1]) {
    right--;
    end--;
  }
  const inserted = b.slice(left, end).join("");
  let offset = 0;
  const updated = parts.map((part, i) => {
    const from = offset;
    offset += Array.from(part).length;
    const owns =
      from <= left &&
      (offset > left || (i === parts.length - 1 && left === offset));
    if (!owns && (offset <= left || from >= right)) return part;
    return (
      a.slice(from, Math.min(left, offset)).join("") +
      (owns ? inserted : "") +
      a.slice(Math.max(from, right), offset).join("")
    );
  });
  requireSafe(updated.join("") === after);
  return updated;
}

function textRun(run: Element) {
  const children = [...run.children];
  const t = children.pop();
  requireSafe(
    isWord(run, "r") &&
      t &&
      isWord(t, "t") &&
      (children.length === 0 ||
        (children.length === 1 && isWord(at(children, 0), "rPr"))),
  );
  return { text: t, properties: children[0] };
}

export function applyXmlDelta(
  source: string,
  baseline: string,
  candidate: string,
) {
  const root = xml(source),
    before = xml(baseline),
    after = xml(candidate);
  let textOnly = true;
  const values = new Map<Element, string>();
  function writeText(target: Element, text: string) {
    requireSafe(
      target.childNodes.length <= 1 &&
        (!target.firstChild || target.firstChild.nodeType === 3),
    );
    if (target.textContent === text) return;
    if (!text || !target.firstChild) textOnly = false;
    if (
      text !== text.trim() &&
      target.getAttributeNS(space, "space") !== "preserve"
    ) {
      target.setAttributeNS(space, "xml:space", "preserve");
      textOnly = false;
    }
    values.set(target, text);
    target.textContent = text;
  }
  function merge(target: Element, old: Element, next: Element, depth: number) {
    if (old.isEqualNode(next)) return;
    requireSafe(depth < 96 && sameName(target, old) && sameName(old, next));
    if (isWord(old, "t")) {
      requireSafe(
        target.textContent === old.textContent && !next.children.length,
      );
      writeText(target, next.textContent ?? "");
      return;
    }
    // An unmodelled child, range, or alternate branch must never be
    // substituted by a coincidentally similar projected node.
    requireSafe(
      old.namespaceURI === word &&
        !["object", "drawing", "pict", "altChunk", "sdt", "fldSimple"].includes(
          old.localName,
        ),
    );
    const prev = [...old.children],
      later = [...next.children];
    if (
      [...old.attributes].some((a) => attribute(next, a) !== a.value) ||
      [...next.attributes].some((a) => attribute(old, a) !== a.value)
    ) {
      textOnly = false;
      mergeAttributes(target, old, next);
    }
    if (!prev.length && !later.length) {
      if (old.textContent !== next.textContent) {
        requireSafe(
          !target.childElementCount && target.textContent === old.textContent,
        );
        textOnly = false;
        target.textContent = next.textContent;
      }
      return;
    }
    const actual = [...target.children];
    // Word sometimes writes an extra empty properties element.
    const prop = isWord(old, "r") ? "rPr" : isWord(old, "p") ? "pPr" : null;
    if (
      prop &&
      actual[0] &&
      isWord(actual[0], prop) &&
      (!prev[0] || !isWord(prev[0], prop)) &&
      (!later[0] || !isWord(later[0], prop))
    )
      actual.shift();
    if (
      isWord(old, "p") &&
      actual.length > prev.length &&
      prev.length === later.length
    ) {
      const offset = prev[0] && isWord(prev[0], "pPr") ? 1 : 0;
      requireSafe(
        prev.length === offset + 1 &&
          (!offset ||
            (at(prev, 0).isEqualNode(at(later, 0)) &&
              isWord(at(actual, 0), "pPr"))),
      );
      const from = textRun(at(prev, offset)),
        to = textRun(at(later, offset));
      requireSafe(
        from.properties?.isEqualNode(to.properties ?? null) ?? !to.properties,
      );
      const runs = actual.slice(offset).map(textRun);
      const style = runs[0]?.properties;
      requireSafe(
        runs.every(
          (r) => style?.isEqualNode(r.properties ?? null) ?? !r.properties,
        ),
      );
      const changed = editFragments(
        runs.map((r) => r.text.textContent ?? ""),
        from.text.textContent ?? "",
        to.text.textContent ?? "",
      );
      for (const [i, run] of runs.entries())
        writeText(run.text, changed[i] ?? "");
      return;
    }
    requireSafe(
      actual.length === prev.length &&
        actual.every((el, i) => sameName(el, at(prev, i))),
    );
    const { first, end, until } = changedRange(prev, later);
    // Several edits can precede a split in the same autosave. Keep the
    // intervening paragraphs and their identities rather than replacing them.
    if (
      isWord(old, "body") &&
      until > end &&
      end > first &&
      prev.slice(first, end).every((e) => isWord(e, "p")) &&
      later.slice(first, until).every((e) => isWord(e, "p")) &&
      prev.slice(first, end).every((e, i) => {
        const text = e.textContent ?? "";
        return text && at(later, first + i).textContent?.includes(text);
      })
    ) {
      for (let i = first; i < end; i++)
        merge(at(actual, i), at(prev, i), at(later, i), depth + 1);
      for (let i = end; i < until; i++)
        target.insertBefore(
          target.ownerDocument.importNode(at(later, i), true),
          actual[end] ?? null,
        );
      textOnly = false;
      return;
    }
    const pairs = end - first === until - first;
    if (
      pairs &&
      prev.slice(first, end).every((e, i) => sameName(e, at(later, first + i)))
    ) {
      for (let i = first; i < end; i++)
        merge(at(actual, i), at(prev, i), at(later, i), depth + 1);
      return;
    }
    textOnly = false;
    // Insertions leave their original neighbours untouched. For a paragraph
    // split, retain the existing paragraph (including its IDs) at the start.
    let start = first;
    if (
      start < end &&
      start < until &&
      isWord(at(prev, start), "p") &&
      isWord(at(later, start), "p")
    ) {
      merge(at(actual, start), at(prev, start), at(later, start), depth + 1);
      start++;
    }
    for (let i = start; i < end; i++) {
      requireSafe(canReplace(at(actual, i), at(prev, i)));
      at(actual, i).remove();
    }
    for (let i = start; i < until; i++) {
      target.insertBefore(
        target.ownerDocument.importNode(at(later, i), true),
        actual[end] ?? null,
      );
    }
  }
  merge(root, before, after, 0);
  if (textOnly && values.size) return spliceText(source, root, values);
  return serialize(root);
}
