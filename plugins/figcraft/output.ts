import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

export const exportTypes = {
  figcraft: "FigCraft copy",
  png: "PNG",
  jpg: "JPEG",
  webp: "WebP",
  svg: "SVG",
  pdf: "PDF",
  frames: "PDF · all frames on this page",
  assets: "ZIP · design assets",
  flat: "ZIP · layer export settings",
  ios: "ZIP · iOS image sets",
  android: "ZIP · Android drawables",
  flutter: "ZIP · Flutter images",
  original: "Original image · selected layer",
  html: "HTML · offline prototype",
  xml: "Android Vector Drawable",
  md: "Markdown · selected document",
  fig: "Figma design · experimental",
  jam: "FigJam board · experimental",
  csv: "CSV · board table or notes",
} as const;
export type ExportType = keyof typeof exportTypes;

export function decode(data: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encode(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

// The host controls the destination. Even if the engine suggests the input
// name (e.g. PNG to PNG), default to a separate copy.
export function outputName(proposed: string, source: string) {
  const clean = (proposed.split(/[\\/]/).at(-1) ?? "")
    .replace(/[<>:"|?*]/g, "_")
    .trim();
  const dot = clean.lastIndexOf(".");
  if (
    dot < 1 ||
    !/^[a-z0-9]{1,18}$/i.test(clean.slice(dot + 1)) ||
    Array.from(clean).some((c) => c.charCodeAt(0) < 32)
  )
    throw new Error("FigCraft returned an invalid output name.");
  const same =
    clean.normalize().toLowerCase() === source.normalize().toLowerCase();
  return (
    clean.slice(0, dot).slice(0, 145) + (same ? "-copy" : "") + clean.slice(dot)
  );
}

const result = z.object({
  data: z.string().min(1),
  format: z.string().optional(),
  bytes: z.number().optional(),
  warnings: z.array(z.unknown()).optional(),
  files: z.array(z.unknown()).optional(),
  skipped: z.number().nonnegative().optional(),
});

export function exportCommand(type: ExportType, scale: number) {
  switch (type) {
    case "figcraft":
      return { command: "file.saveAs", params: { data: true } };
    case "frames":
      return { command: "file.exportFramesPdf", params: {} };
    case "assets":
      return {
        command: "file.exportLayers",
        params: { assets: true, zip: true },
      };
    case "ios":
    case "android":
    case "flutter":
    case "flat":
      return {
        command: "file.exportLayers",
        params: { layout: type, zip: true },
      };
    case "html":
      return { command: "file.exportPrototypeHtml", params: {} };
    case "md":
      return { command: "file.exportMarkdown", params: {} };
    case "original":
      return { command: "image.data", params: {} };
    default:
      if (!Object.hasOwn(exportTypes, type) || ![1, 2, 3, 4].includes(scale))
        throw new Error("Choose an export format and scale.");
      return {
        command: "file.export",
        params: {
          format: type,
          ...(["jpg", "png", "webp"].includes(type) ? { scale } : {}),
        },
      };
  }
}

export async function printDesign(
  page: CraftPage,
  document: number,
  ids: number[],
) {
  const pdf = result.parse(
    await page.request("engine.execute", {
      document,
      command: "file.export",
      params: { format: "pdf", ids },
    }),
  );
  const bytes = decode(pdf.data);
  if (
    (pdf.format && pdf.format !== "pdf") ||
    (pdf.bytes !== undefined && pdf.bytes !== bytes.length) ||
    pdf.skipped ||
    !pdf.data.startsWith("JVBERi")
  )
    throw new Error("FigCraft could not render the entire page for printing.");
  return bytes;
}

// The API returns memory buffers as base64. No path and no file.markSaved:
// the engine's dirty state and Work System's ETag must stay independent.
export async function exportDesign(
  page: CraftPage,
  workspace: CraftWorkspace,
  source: string,
  document: number,
  type: ExportType,
  scale: number,
  current: () => boolean,
) {
  const payload = await page.request("engine.execute", {
    document,
    ...exportCommand(type, scale),
  });
  const output = result.parse(payload);
  const bytes = decode(output.data);
  const zip = ["assets", "flat", "ios", "android", "flutter"].includes(type);
  const ext =
    type === "original"
      ? z
          .enum(["png", "gif", "jpg", "jpeg", "tiff", "webp", "bmp"])
          .parse(output.format)
      : type === "frames"
        ? "pdf"
        : zip
          ? "zip"
          : type;
  if (
    !bytes.length ||
    (output.bytes !== undefined && output.bytes !== bytes.byteLength) ||
    (output.format && output.format !== ext) ||
    (zip && !output.files?.length) ||
    ((type === "figcraft" || zip) && (bytes[0] !== 80 || bytes[1] !== 75))
  )
    throw new Error("FigCraft did not return the requested file.");
  const suffix = zip
    ? `-${type}`
    : type === "frames"
      ? "-frames"
      : type === "original"
        ? "-image"
        : "";
  const name = outputName(
    `${source.replace(/\.[^.]+$/, "") + suffix}.${ext}`,
    source,
  );
  if (!current()) throw new Error("The linked file changed.");
  const issues = (output.warnings?.length ?? 0) + (output.skipped ?? 0);
  if (issues)
    workspace.notice(
      `FigCraft reported ${issues} export warning(s) or skipped layers. Check the copy before sharing.`,
    );
  return workspace.exportFile(name, bytes);
}

// The upstream page bridge also delivers exports without an ID and with
// saveAs:false. Do not let these bytes satisfy the kit's pending source save.
const outputEvent = z.object({
  name: z.string().min(1),
  bytes: z.instanceof(ArrayBuffer),
  id: z.string().optional(),
  saveAs: z.boolean().optional(),
  export: z.boolean().optional(),
});
export function handoffOutput(
  workspace: CraftWorkspace,
  detail: unknown,
  source: string,
) {
  const parsed = outputEvent.safeParse(detail);
  if (!parsed.success || !parsed.data.bytes.byteLength) return false;
  const message = parsed.data;
  if (message.id !== undefined || message.saveAs || message.export)
    return false;
  void (async () => {
    const name = outputName(message.name, source);
    const sent = await workspace.exportFile(name, message.bytes);
    if (!sent) workspace.notice("No copy was saved.");
  })().catch(() => workspace.notice("Couldn't export this file."));
  return true;
}
