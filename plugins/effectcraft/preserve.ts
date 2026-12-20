// A private saveCopy exposes what this release would serialize, including
// its resolution of relative footage paths. Compare before editing, while
// native schema upgrades and omitted unknown fields are still detectable.
// Never serialize the user's file in JS. Its ticks and IDs may exceed 53 bits.

function xmlValue(node: Element): unknown {
  if (node.localName === "arr") return Array.from(node.children, xmlValue);
  if (node.localName === "obj") {
    return Object.fromEntries(
      Array.from(node.children, (m) => {
        const key = m.getAttribute("n");
        if (key === null || !m.firstElementChild)
          throw Error("Invalid XML project member.");
        return [key, xmlValue(m.firstElementChild)];
      }),
    );
  }
  if (node.localName === "str") return node.textContent;
  if (node.localName === "num") return Number(node.textContent);
  if (node.localName === "bool") return node.textContent === "true";
  if (node.localName === "null") return null;
  throw Error("Unknown value in the XML project.");
}

function sourceValue(text: string): unknown {
  if (!text.trimStart().startsWith("<")) return JSON.parse(text);
  if (text.includes("<!DOCTYPE"))
    throw Error("Unsupported document type declaration.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const root = doc.documentElement;
  if (root.localName !== "EffectCraftProject" || !root.firstElementChild)
    throw Error("Could not verify the XML project.");
  return xmlValue(root.firstElementChild);
}

const viewFields = new Set(["savedBy", "activeComp", "openComps", "compTimes"]);
function compare(original: unknown, encoded: unknown, root = false) {
  if (original === encoded) return;
  if (original === null || typeof original !== "object") {
    if (
      typeof original === "number" &&
      typeof encoded === "number" &&
      Math.abs(encoded - original) <= Math.max(1, Math.abs(original)) * 1e-7
    )
      return;
    throw Error(
      "The engine would change a project value. Check media paths and project compatibility before editing.",
    );
  }
  if (
    encoded === null ||
    typeof encoded !== "object" ||
    Array.isArray(original) !== Array.isArray(encoded) ||
    (Array.isArray(original) &&
      Array.isArray(encoded) &&
      original.length !== encoded.length)
  )
    throw Error("The engine would change the project structure.");
  for (const [key, value] of Object.entries(original)) {
    if (
      root &&
      (viewFields.has(key) ||
        key === "schema" ||
        key === "next_id" ||
        (key === "render_queue" && Array.isArray(value) && !value.length))
    )
      continue;
    // The engine computes availability on this device. A revoked media
    // grant must not prevent access to Replace Footage.
    if (
      key === "missing" &&
      typeof value === "boolean" &&
      typeof Reflect.get(encoded, key) === "boolean" &&
      Object.hasOwn(original, "path")
    )
      continue;
    if (!Object.hasOwn(encoded, key))
      throw Error(
        `This version of EffectCraft would drop the field “${key.slice(0, 64)}”.`,
      );
    compare(value, Reflect.get(encoded, key));
  }
}

export function verifyRoundTrip(input: Uint8Array, copy: Uint8Array) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const original = decoder.decode(input);
  const encoded = decoder.decode(copy);
  if (original !== encoded)
    compare(sourceValue(original), JSON.parse(encoded), true);
}
