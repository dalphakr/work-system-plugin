import type { Json } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

export type Settings = Record<string, Json>;
const settings = z.record(z.string(), z.json());
const preset = z.looseObject({
  id: z.string(),
  name: z.string(),
  group: z.string(),
  settings,
});
const bundle = z.looseObject({
  format: z.literal("lightcraft.preset"),
  version: z.literal(1),
  presets: z.array(preset).nonempty(),
});

export type Recipe = {
  id: string;
  name: string;
  settings: Settings;
};

export type Recipes = {
  items: Recipe[];
  serialize(values: Settings[]): Uint8Array<ArrayBuffer>;
};

/** Compare all bytes outside editable settings using the same serializer
 * as the save. Keep changed metadata or a different preset identity intact. */
export function sameRecipeEnvelope(opened: Recipes, target: Recipes) {
  if (opened.items.length !== target.items.length) return false;
  const empty = opened.items.map(() => ({}));
  const before = opened.serialize(empty);
  const after = target.serialize(empty);
  return (
    before.length === after.length &&
    before.every((byte, i) => after[i] === byte)
  );
}

function object(value: Json | undefined): value is Settings {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

// A preset is a partial DevelopSettings. Replacing it with develop.get would
// also reset every slider that the preset deliberately leaves to the photo.
// Apply the difference from the initial render, retaining extension fields.
export function changedSettings(
  original: Settings,
  initial: Settings,
  current: Settings,
): Settings {
  const result = { ...original };
  for (const key of new Set([
    ...Object.keys(initial),
    ...Object.keys(current),
  ])) {
    const before = initial[key];
    const after = current[key];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    const previous = original[key];
    if (after === undefined) {
      delete result[key];
    } else if (object(before) && object(after)) {
      result[key] = changedSettings(
        object(previous) ? previous : {},
        before,
        after,
      );
    } else {
      result[key] = after;
    }
  }
  return result;
}

function parse(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown) => {
    if (
      typeof value === "number" &&
      (!Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value)))
    ) {
      throw new Error("This file contains a number too large to preserve.");
    }
    return value;
  });
}

function encode(text: string) {
  return new TextEncoder().encode(text);
}

// crates/engine/src/presets.rs accepts a v1 envelope, an array or a bare preset.
export function presets(text: string): Recipes {
  const value = parse(text.replace(/^\uFEFF/, ""));
  const pack = objectWithPresets(value) ? bundle.parse(value) : undefined;
  const items =
    pack?.presets ??
    (Array.isArray(value)
      ? z.array(preset).nonempty().parse(value)
      : [preset.parse(value)]);
  return {
    items,
    serialize(values) {
      if (items.length !== values.length)
        throw new Error("Missing preset settings.");
      const updated = items.map((entry, i) => ({
        ...entry,
        settings: values[i],
      }));
      const result = pack
        ? { ...pack, presets: updated }
        : Array.isArray(value)
          ? updated
          : updated[0];
      const prefix = text.startsWith("\uFEFF") ? "\uFEFF" : "";
      return encode(`${prefix + JSON.stringify(result, null, 2)}\n`);
    },
  };
}

function objectWithPresets(value: unknown) {
  return value && typeof value === "object" && "presets" in value;
}

const namespace = "http://ns.lightcraft.app/lc/1.0/";

// Only a LightCraft sidecar has an unambiguous, complete DevelopSettings
// property. Camera Raw presets require a different mapping. Leave the rest
// of the packet (including other tools' edits and padding) byte-for-byte intact.
function property(text: string) {
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.querySelector("parsererror") || xml.doctype)
    throw new Error("Expected a valid Darkroom XMP sidecar.");
  const found: (Element | Attr)[] = [
    ...xml.getElementsByTagNameNS(namespace, "settings"),
  ];
  for (const node of xml.getElementsByTagName("*")) {
    const attr = node.getAttributeNodeNS(namespace, "settings");
    if (attr) found.push(attr);
  }
  const [field] = found;
  if (
    !field ||
    found.length !== 1 ||
    !field.prefix ||
    (field instanceof Element && field.childElementCount)
  )
    throw new Error("This XMP file needs one Darkroom settings property.");
  return field;
}

export function sidecar(text: string): Recipes {
  const field = property(text);
  const name = field.nodeName;
  const matches =
    field instanceof Attr
      ? [...text.matchAll(/([\w.-]+:settings)\s*=\s*(["'])([\s\S]*?)\2/g)]
      : [...text.matchAll(/<([\w.-]+:settings)(\s[^>]*)?>([^<]*)<\/\1\s*>/g)];
  const [match] = matches.filter((m) => m[1] === name);
  if (matches.length !== 1 || !match || match[3] === undefined)
    throw new Error(
      "Can't update this XMP layout without replacing other metadata.",
    );
  const start =
    match.index +
    (field instanceof Attr
      ? match[0].indexOf(match[2] ?? '"')
      : match[0].indexOf(">")) +
    1;
  const end = start + match[3].length;
  const value = settings.parse(parse(field.textContent ?? ""));
  return {
    items: [{ id: "xmp", name: "Darkroom XMP", settings: value }],
    serialize(values) {
      if (values.length !== 1 || !values[0])
        throw new Error("Missing XMP settings.");
      const raw = JSON.stringify(values[0]);
      const escaped = raw
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");
      const result = text.slice(0, start) + escaped + text.slice(end);
      if (property(result).textContent !== raw)
        throw new Error("The updated XMP settings couldn't be verified.");
      return encode(result);
    },
  };
}
