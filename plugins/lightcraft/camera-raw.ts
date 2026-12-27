import type { CraftPage, Json } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import type { Settings } from "./recipes.ts";
import {
  fields,
  rdf,
  requireXmp,
  scalarText,
  sequence,
  type XmpPacket,
} from "./xmp.ts";

const mapped = z.object({
  settings: z.record(z.string(), z.json()),
  skipped: z.array(z.string()),
  kelvin: z.boolean(),
  relative: z.boolean(),
});
type Mapping = z.infer<typeof mapped>;
export async function cameraSettings(
  page: CraftPage,
  xmp: string,
  id?: number,
) {
  const out = mapped.parse(
    await page.execute("workSystem.cameraRaw", { xmp, id }),
  );
  // A partly mapped selection can apply a correction to the wrong pixels.
  // In particular a cached ACR patch is not an ordinary heal operation.
  if (
    out.skipped.some((k) => k.startsWith("Mask:")) ||
    /Mask\/(Image|Aggregate)/.test(xmp)
  ) {
    delete out.settings.masks;
  }
  if (
    out.skipped.some((k) => k.startsWith("Spot:")) ||
    xmp.includes("heal_patchmatch")
  )
    delete out.settings.spots;
  return out;
}

const bindings = new Map<string, string>(
  Object.entries({
    "light.exposure": "Exposure2012",
    "light.contrast": "Contrast2012",
    "light.highlights": "Highlights2012",
    "light.shadows": "Shadows2012",
    "light.whites": "Whites2012",
    "light.blacks": "Blacks2012",
    "color.vibrance": "Vibrance",
    "color.saturation": "Saturation",
    "effects.texture": "Texture",
    "effects.clarity": "Clarity2012",
    "effects.dehaze": "Dehaze",
    "curve.shadows": "ParametricShadows",
    "curve.darks": "ParametricDarks",
    "curve.lights": "ParametricLights",
    "curve.highlights": "ParametricHighlights",
    "curve.split_shadows": "ParametricShadowSplit",
    "curve.split_mid": "ParametricMidtoneSplit",
    "curve.split_highlights": "ParametricHighlightSplit",
    "curve.refine_saturation": "CurveRefineSaturation",
    "grading.shadows.hue": "SplitToningShadowHue",
    "grading.shadows.sat": "SplitToningShadowSaturation",
    "grading.shadows.lum": "ColorGradeShadowLum",
    "grading.highlights.hue": "SplitToningHighlightHue",
    "grading.highlights.sat": "SplitToningHighlightSaturation",
    "grading.highlights.lum": "ColorGradeHighlightLum",
    "grading.midtones.hue": "ColorGradeMidtoneHue",
    "grading.midtones.sat": "ColorGradeMidtoneSat",
    "grading.midtones.lum": "ColorGradeMidtoneLum",
    "grading.global.hue": "ColorGradeGlobalHue",
    "grading.global.sat": "ColorGradeGlobalSat",
    "grading.global.lum": "ColorGradeGlobalLum",
    "grading.blending": "ColorGradeBlending",
    "grading.balance": "SplitToningBalance",
    "grain.amount": "GrainAmount",
    "grain.size": "GrainSize",
    "grain.roughness": "GrainFrequency",
    "vignette.amount": "PostCropVignetteAmount",
    "vignette.midpoint": "PostCropVignetteMidpoint",
    "vignette.roundness": "PostCropVignetteRoundness",
    "vignette.feather": "PostCropVignetteFeather",
    "vignette.highlights": "PostCropVignetteHighlightContrast",
  }),
);
for (const band of [
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Aqua",
  "Blue",
  "Purple",
  "Magenta",
]) {
  const key = band.toLowerCase();
  bindings.set(`mixer.${key}.hue`, `HueAdjustment${band}`);
  bindings.set(`mixer.${key}.sat`, `SaturationAdjustment${band}`);
  bindings.set(`mixer.${key}.lum`, `LuminanceAdjustment${band}`);
  bindings.set(`bw_mix.${key}`, `GrayMixer${band}`);
}
const channels = new Map([
  ["curve.master", "ToneCurvePV2012"],
  ["curve.red", "ToneCurvePV2012Red"],
  ["curve.green", "ToneCurvePV2012Green"],
  ["curve.blue", "ToneCurvePV2012Blue"],
]);
const localNames = new Map(
  Object.entries({
    amount: "CorrectionAmount",
    exposure: "LocalExposure2012",
    contrast: "LocalContrast2012",
    highlights: "LocalHighlights2012",
    shadows: "LocalShadows2012",
    whites: "LocalWhites2012",
    blacks: "LocalBlacks2012",
    clarity: "LocalClarity2012",
    texture: "LocalTexture",
    dehaze: "LocalDehaze",
    temp: "LocalTemperature",
    tint: "LocalTint",
    saturation: "LocalSaturation",
  }),
);

function object(x?: Json): x is Settings {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function read(root: Settings, path: string) {
  let v: Json | undefined = root;
  for (const key of path.split("."))
    v = Array.isArray(v) ? v[Number(key)] : object(v) ? v[key] : undefined;
  return v;
}
function differences(
  a: Settings,
  b: Settings,
  prefix = "",
  out = new Map<string, Json | undefined>(),
) {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k],
      y = b[k];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (object(x) && object(y)) differences(x, y, `${prefix + k}.`, out);
    else out.set(prefix + k, y);
  }
  return out;
}

export function scalarValue(path: string, value: Json | undefined) {
  const ev = path === "light.exposure";
  const angle = path.startsWith("grading.") && path.endsWith(".hue");
  requireXmp(
    typeof value === "number" &&
      Number.isFinite(value) &&
      Math.abs(value) <= (ev ? 5 : angle ? 360 : 100),
  );
  const rounded = Number(value.toFixed(ev ? 2 : 0));
  requireXmp(
    Math.abs(rounded - value) < 1e-6,
    "This slider value cannot be stored at Camera Raw precision.",
  );
  return (rounded > 0 ? "+" : "") + rounded.toFixed(ev ? 2 : 0);
}
type Numbers = Map<string, number>;
function whiteBalance(
  packet: XmpPacket,
  mapping: Mapping,
  current: Settings,
  edits: Map<string, string>,
  verify: Numbers,
) {
  const wb = current.wb;
  requireXmp(object(wb));
  if (wb.mode === "asShot") {
    edits.set("WhiteBalance", "As Shot");
    return;
  }
  requireXmp(
    wb.mode === "custom" &&
      typeof wb.temp === "number" &&
      typeof wb.tint === "number",
    "Only As Shot and Custom white balance can be saved to XMP.",
  );
  let t = wb.temp,
    tint = wb.tint;
  if (mapping.relative) {
    // Inverse of crs::to_partial for cameras without an absolute Kelvin scale.
    const asShot = packet.read("WhiteBalance") === "As Shot";
    const ref = Number(
      packet.read("AsShotTemperature") ??
        (asShot ? packet.read("Temperature") : undefined),
    );
    const shift = Number(
      packet.read("AsShotTint") ?? (asShot ? packet.read("Tint") : undefined),
    );
    requireXmp(
      ref >= 2000 && ref <= 50000 && Math.abs(shift) <= 150,
      "This camera needs the original as-shot temperature and tint for XMP white balance.",
    );
    edits.set("AsShotTemperature", String(ref));
    edits.set("AsShotTint", String(shift));
    t = 1 / (1 / ref - 1 / 6500 + 1 / t);
    tint += shift;
  } else
    requireXmp(
      mapping.kelvin && wb.scale === "kelvin",
      "No absolute white balance for this photo.",
    );
  requireXmp(t >= 2000 && t <= 50000 && Math.abs(tint) <= 150);
  edits.set("WhiteBalance", "Custom");
  edits.set("Temperature", String(Math.round(t)));
  edits.set("Tint", String(Math.round(tint)));
  verify.set("wb.temp", wb.temp);
  verify.set("wb.tint", wb.tint);
}
export function points(data: Json | undefined) {
  requireXmp(Array.isArray(data) && data.length <= 64);
  if (!data.length) return ["0, 0", "255, 255"];
  let last = -1;
  const list = data.map((pt) => {
    requireXmp(
      object(pt) &&
        typeof pt.x === "number" &&
        typeof pt.y === "number" &&
        pt.x >= 0 &&
        pt.x <= 1 &&
        pt.y >= 0 &&
        pt.y <= 1,
    );
    const x = Math.round(pt.x * 255);
    requireXmp(x > last, "Two curve points overlap at Camera Raw precision.");
    last = x;
    return `${x}, ${Math.round(pt.y * 255)}`;
  });
  requireXmp(
    list.length >= 2 && list[0]?.startsWith("0, ") && last === 255,
    "The point curve needs both endpoints.",
  );
  return list;
}
function description(li: Element) {
  const d = li.firstElementChild;
  if (d?.namespaceURI === rdf && d.localName === "Description") {
    requireXmp(li.childElementCount === 1 && !fields(li).size);
    return d;
  }
  return li;
}
function maskChanges(
  packet: XmpPacket,
  before: Json | undefined,
  after: Json | undefined,
  verify: Numbers,
) {
  const message =
    "XMP can update existing gradient sliders only. Undo the unsupported mask change before saving.";
  const edits = new Map<Attr | Element, string>();
  requireXmp(
    Array.isArray(before) &&
      Array.isArray(after) &&
      before.length === after.length,
    message,
  );
  const masks = sequence(packet.props.get("MaskGroupBasedCorrections")).items;
  requireXmp(masks.length === before.length, message);
  for (const [i, m] of masks.entries()) {
    const a = before[i],
      b = after[i];
    requireXmp(
      object(a) && object(b) && a.id === i + 1 && a.id === b.id,
      message,
    );
    const attrs = fields(description(m));
    requireXmp(
      scalarText(attrs.get("CorrectionActive")) !== "false" &&
        scalarText(attrs.get("What")) === "Correction",
      message,
    );
    const delta = differences(a, b);
    if (!delta.size) continue;
    const parts = sequence(attrs.get("CorrectionMasks")).items;
    const part = parts[0];
    requireXmp(part && parts.length === 1, message);
    const props = fields(description(part));
    requireXmp(
      ["Mask/Gradient", "Mask/CircularGradient"].includes(
        scalarText(props.get("What")) ?? "",
      ) && scalarText(props.get("MaskActive")) !== "false",
      message,
    );
    for (const [key, v] of delta) {
      const path = key.slice(7);
      const f = attrs.get(localNames.get(path) ?? "");
      const scale = path === "exposure" ? 4 : 100;
      requireXmp(
        key.startsWith("adjust.") &&
          f &&
          typeof v === "number" &&
          Math.abs(v) <= scale * (path === "amount" ? 2 : 1) &&
          Math.abs(Number(scalarText(f)) * scale - Number(read(a, key))) < 1e-6,
        message,
      );
      edits.set(f, String(Number((v / scale).toFixed(8))));
      verify.set(`masks.${i}.${key}`, v);
    }
  }
  return edits;
}

// Every save is a new diff against the immutable open snapshot. Undo can
// therefore restore even the original sign, whitespace and precision.
export async function patchCamera(
  page: CraftPage,
  id: number,
  packet: XmpPacket,
  mapping: Mapping,
  initial: Settings,
  current: Settings,
) {
  const edits = new Map<string, string>(),
    curves = new Map<string, string[]>(),
    verify: Numbers = new Map();
  let locals = new Map<Element | Attr, string>();
  const changes = differences(initial, current);
  if (!changes.size) return packet.text;
  for (const [path, v] of changes) {
    const field = bindings.get(path);
    const channel = channels.get(path);
    if (field) {
      const prev = packet.read(field);
      requireXmp(
        prev === undefined ||
          (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(prev) &&
            Math.abs(Number(prev) - Number(read(initial, path))) < 1e-5),
        "The original XMP slider could not be mapped exactly.",
      );
      edits.set(field, scalarValue(path, v));
      verify.set(path, Number(v));
    } else if (channel) {
      curves.set(channel, points(v));
    } else if (path.startsWith("wb.")) {
      if (!edits.has("WhiteBalance"))
        whiteBalance(packet, mapping, current, edits, verify);
    } else if (path === "masks") {
      locals = maskChanges(packet, initial.masks, current.masks, verify);
    } else if (path === "treatment" && (v === "bw" || v === "color")) {
      edits.set("ConvertToGrayscale", v === "bw" ? "True" : "False");
    } else {
      throw new Error(
        "XMP cannot store this " +
          path.split(".")[0] +
          " edit. Undo it before saving the sidecar.",
      );
    }
  }
  if (curves.size) {
    const existing = [...channels.values()].filter((k) => packet.props.has(k));
    requireXmp(
      !existing.length || existing.length === 4,
      "This XMP contains an incomplete set of tone curves.",
    );
    if (!existing.length) {
      for (const [key, name] of channels)
        curves.set(name, points(read(current, key)));
    } else {
      for (const [key, name] of channels) {
        const previous = sequence(packet.props.get(name)).items.map(scalarText);
        requireXmp(
          JSON.stringify(previous) ===
            JSON.stringify(points(read(initial, key))),
          "The existing tone curve cannot be replaced safely.",
        );
      }
    }
    edits.set("ToneCurveName2012", "Custom");
  }
  if (!packet.read("ProcessVersion")) edits.set("ProcessVersion", "15.4");
  if (packet.read("HasSettings") !== "True") edits.set("HasSettings", "True");
  const xml = packet.rewrite(edits, curves, locals);
  const reopened = await cameraSettings(page, xml, id);
  for (const [key, n] of verify) {
    const result = read(reopened.settings, key);
    const tolerance =
      key === "wb.temp"
        ? mapping.relative
          ? 10
          : 0.51
        : key === "wb.tint"
          ? 0.51
          : 1e-5;
    requireXmp(
      typeof result === "number" && Math.abs(n - result) <= tolerance,
      "The XMP read-back did not match the adjustment.",
    );
  }
  for (const [key, field] of channels)
    if (curves.has(field))
      requireXmp(
        JSON.stringify(points(read(reopened.settings, key))) ===
          JSON.stringify(curves.get(field)),
      );
  if (edits.has("WhiteBalance"))
    requireXmp(read(reopened.settings, "wb.mode") === read(current, "wb.mode"));
  if (edits.has("ConvertToGrayscale"))
    requireXmp(reopened.settings.treatment === current.treatment);
  return xml;
}
