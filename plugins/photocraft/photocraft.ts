import type {
  CraftAdapter,
  CraftFormat,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { bundle, type PhotoDocument } from "./bundle.ts";
import type { Editor } from "./editor.ts";
import { originalImage, type Size } from "./image.ts";
import { isPhotoshop, photoshopPreview } from "./photoshop.ts";
import manifest from "./plugin.json" with { type: "json" };
import type { ProjectHost } from "./workspace.ts";

declare global {
  interface Window {
    photocraft: Editor;
  }
}

export const formats: Record<string, CraftFormat> = Object.fromEntries(
  manifest.extensions["work-system"].fileTypes.map(({ extension }) => [
    extension,
    ["psd", "psb", "pcraft"].includes(extension) ? { save: "app" } : {},
  ]),
);
const anchor = z.strictObject({
  canvas: z.literal(true),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export function place(info: { size: Size }) {
  return {
    data: { canvas: true, ...info.size },
    label: `Canvas · ${info.size.width} × ${info.size.height}`,
  };
}

export function missing(info: { size: Size } | null, data: Json) {
  const parsed = anchor.safeParse(data);
  return (
    !info ||
    !parsed.success ||
    parsed.data.width !== info.size.width ||
    parsed.data.height !== info.size.height
  );
}

export function context(
  info: PhotoDocument | null,
  name: string,
  dirty: boolean,
  dimensions?: Size,
) {
  const file = name.slice(0, 300);
  const structured: Record<string, Json> = { file, dirty };
  const lines = [`${file} is open in Photo.`];
  if (info) {
    const layers = info.layers
      .slice(-24)
      .reverse()
      .map((layer) => ({ ...layer, name: layer.name.slice(0, 96) }));
    Object.assign(structured, {
      ...info.size,
      depth: info.depth,
      mode: info.mode,
      layerCount: info.layers.length,
      layers,
    });
    lines.push(`${place(info).label} px · ${info.mode} ${info.depth}.`);
    lines.push(`${info.layers.length} top-level layers. Top to bottom:`);
    for (const layer of layers)
      lines.push(
        `#${layer.id} ${layer.name} · ${layer.visible ? "visible" : "hidden"} · ${layer.blend} · ${Math.round(layer.opacity * 100)}%`,
      );
  } else {
    lines.push("Imported image, read-only.");
    if (dimensions) {
      Object.assign(structured, dimensions);
      lines.push(
        `Encoded size: ${dimensions.width} × ${dimensions.height} px.`,
      );
    }
  }
  return { text: lines.join("\n"), structured };
}

function currentCanvas() {
  const size = window.photocraft.dimensions();
  return size ? { size } : null;
}

let preview = false;
let projectHost: ProjectHost | undefined;
export const photocraft: CraftAdapter = {
  id: "photocraft",
  title: "Photo",
  emptyTitle: "No images yet",
  formats,
  query: () => "",
  async preview({ name, bytes, signal }) {
    signal.throwIfAborted();
    if (isPhotoshop(name)) return photoshopPreview(name, bytes);
    if (/\.pcraft$/i.test(name)) {
      try {
        return bundle(bytes).preview();
      } catch {
        throw new Error("No valid saved Photo preview is available.");
      }
    }
    return originalImage(name, bytes, signal);
  },
  bindHost(host) {
    projectHost = host;
  },
  async ready(_page, start) {
    preview = start.preview;
  },
  async theme(_page, theme) {
    document.documentElement.style.colorScheme = theme;
    window.photocraft?.theme(theme === "dark");
  },
  async open(_page, name, base64) {
    await window.photocraft.open(name, base64, preview, projectHost);
  },
  async print(_page, name) {
    return window.photocraft.print(name);
  },
  async save() {
    await window.photocraft.save();
  },
  async encode() {
    throw new Error("Photo only saves native documents in place.");
  },
  async inspect() {
    return window.photocraft.inspect();
  },
  canSaveOpened(name) {
    return window.photocraft?.canSaveOpened(name) ?? false;
  },
  readOnly(active) {
    window.photocraft?.readOnly(active);
  },
  async holdsSave() {
    return false;
  },
  async undo() {
    window.photocraft.undo();
  },
  async redo() {
    window.photocraft.redo();
  },
  async fileShortcuts() {
    return window.photocraft.commands();
  },
  async selection() {
    const info = currentCanvas();
    return info ? place(info) : null;
  },
  async reveal(_page, data) {
    if (!missing(currentCanvas(), data)) window.photocraft.fit();
  },
  async missing(_page, places) {
    const info = currentCanvas();
    return places.map((data) => missing(info, data));
  },
  async context(_page, name) {
    return context(
      window.photocraft.docInspect(),
      name,
      window.photocraft.uiInspect().dirty,
      window.photocraft.dimensions(),
    );
  },
};
