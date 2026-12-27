import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { rawTypes } from "./companions.ts";
import { renderPhoto } from "./output.ts";
import { previewPhoto } from "./preview.ts";
import { choosePhoto, type PhotoHost } from "./project-photos.ts";
import { presets, sameRecipeEnvelope, sidecar } from "./recipes.ts";
import {
  decode,
  focus,
  LightSession,
  photos,
  selection,
  settings,
} from "./session.ts";
import { editsOnKey, fileCommands } from "./shortcuts.ts";
import { legacyXmp, xmlDocument, xmlText } from "./xmp.ts";

/**
 * The photo types LightCraft's web build imports (crates/engine/src/import/
 * files.rs EXTENSIONS). HEIC, HEIF and AVIF are left out: the web build
 * doesn't decode them.
 */
export const photoTypes = [
  "jpg",
  "jpeg",
  "png",
  "tif",
  "tiff",
  "webp",
  "gif",
  "bmp",
  "psd",
  "psb",
  "jxl",
  ...rawTypes,
] as const;

export const formats: Record<string, CraftFormat> = {
  ...Object.fromEntries(photoTypes.map((type) => [type, {}])),
  lcpreset: { save: "app" },
  xmp: { save: "app" },
};

const point = z.number().min(0).max(1);
const view = z.object({
  zoom: z.union([
    z.literal("fit"),
    z.literal("fill"),
    z.object({ percent: z.number().positive().max(1600) }),
  ]),
  pan: z.tuple([point, point]),
});
const anchor = z.object({
  photo: z.string().max(100).optional(),
  recipe: z.string().max(500).optional(),
  mask: z.number().int().nonnegative().optional(),
  spot: z.number().int().nonnegative().optional(),
  view,
});
const masks = z.array(z.object({ id: z.number(), name: z.string() }));
const light = z.object({
  exposure: z.number(),
  contrast: z.number(),
  highlights: z.number(),
  shadows: z.number(),
  whites: z.number(),
  blacks: z.number(),
});

let host: PhotoHost | undefined;
let session: LightSession;
function identity() {
  const recipe = session.recipes?.items[session.index];
  return recipe
    ? { recipe: recipe.id }
    : { photo: session.photo?.path?.split("/")[1] };
}

async function details(page: CraftPage) {
  const id = session.id;
  if (id === undefined) return null;
  const [library, develop] = await Promise.all([
    selection(page),
    settings(page, id),
  ]);
  if (library.selection.active !== id) return null;
  const maskList = masks.parse(develop.masks);
  const mask = maskList.find((m) => m.id === library.activeMask);
  const spot = library.activeSpot;
  return { develop, maskList, mask, spot };
}

export const lightcraft: CraftAdapter = {
  id: "lightcraft",
  title: "Darkroom",
  formats,
  emptyTitle: "No photos or presets yet",
  query: () => "?store=memory&workers=0",
  async preview({ name, bytes, signal, engine }) {
    signal.throwIfAborted();
    const type = name.split(".").at(-1)?.toLowerCase();
    if (!type || !Object.hasOwn(formats, type) || !bytes.length)
      throw new Error("No Darkroom preview is available for this file.");
    // Direct originals never load a catalog, preferences or project links.
    if (
      type === "png" &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    )
      return bytes;
    if (
      (type === "jpg" || type === "jpeg") &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    )
      return bytes;
    if (["gif", "bmp", "webp"].includes(type)) {
      const image = new Image();
      image.alt = name;
      image.style.cssText =
        "display:block;width:100%;height:100%;object-fit:contain";
      const url = URL.createObjectURL(
        new Blob([bytes], { type: `image/${type}` }),
      );
      const abort = () => image.removeAttribute("src");
      signal.addEventListener("abort", abort, { once: true });
      try {
        image.src = url;
        await image.decode();
        signal.throwIfAborted();
        return image;
      } catch {
        signal.throwIfAborted();
        throw new Error("No Darkroom preview is available for this image.");
      } finally {
        signal.removeEventListener("abort", abort);
        URL.revokeObjectURL(url);
      }
    }
    // Render only the imported original or the first look applied to its
    // generated reference. Never export the library's arbitrary selection.
    const page = await engine();
    signal.throwIfAborted();
    const opened = session;
    const id = opened?.id;
    if (
      id === undefined ||
      !opened.preview ||
      opened.page !== page ||
      opened.name !== name ||
      opened.index !== 0 ||
      (await selection(page)).selection.active !== id
    )
      throw new Error("The Darkroom preview is unavailable.");
    signal.throwIfAborted();
    const result = await renderPhoto(page, id, true);
    signal.throwIfAborted();
    if (opened !== session || opened.id !== id)
      throw new Error("The Darkroom preview changed.");
    return opened.recipes || opened.photo?.previewOnly
      ? previewPhoto(result, opened.recipes?.items, signal)
      : result;
  },
  canSaveOpened(name) {
    // A paired XMP is committed exclusively through the companion CAS.
    return (
      name.toLowerCase().endsWith(".lcpreset") ||
      (session?.name === name && session.legacySidecar)
    );
  },
  async canOverwrite(page, name, bytes) {
    // A restored legacy draft must never replace an Adobe packet, or a
    // different set of presets or metadata, even after conflict consent.
    if (
      session?.page !== page ||
      session.name !== name ||
      session.preview ||
      session.cameraFile ||
      !session.recipes
    )
      return false;
    try {
      const text = xmlText(bytes);
      if (session.legacySidecar)
        return (
          legacyXmp(xmlDocument(text)) &&
          sameRecipeEnvelope(session.recipes, sidecar(text))
        );
      return (
        name.toLowerCase().endsWith(".lcpreset") &&
        sameRecipeEnvelope(session.recipes, presets(text))
      );
    } catch {
      return false;
    }
  },
  localEdits(name) {
    if (session?.name === name && session.cameraFile)
      return session.cameraEditable;
    return (
      !!window.workSystemCraft?.remember &&
      photoTypes.some((type) => name.toLowerCase().endsWith(`.${type}`))
    );
  },
  async flushSeparate(page) {
    if (session?.page !== page || !session.cameraFile) return false;
    return session.saveCamera();
  },
  async saveSeparate(page) {
    if (session?.page !== page) return false;
    if (session.cameraFile) return session.saveCamera();
    if (session.photo && session.local) return session.saveLocal();
    return undefined;
  },
  bindHost(connection) {
    host = connection;
  },
  async ready(page, { preview }) {
    const connection = preview ? undefined : host;
    session = new LightSession(
      page,
      preview,
      connection,
      photoTypes,
      connection
        ? () => {
            const opened = session.document;
            choosePhoto(connection, photoTypes, async (item, bytes) => {
              if (opened !== session.document)
                throw new Error("The linked file changed.");
              await session.applyPhoto(item, bytes);
            });
          }
        : undefined,
    );
    await session.ready();
  },
  async theme(page, theme) {
    await page.execute("view.appearance", { mode: theme });
  },
  async open(_page, name, base64) {
    const bytes = decode(base64);
    const ext = name.split(".").pop()?.toLowerCase();
    if (!ext || !Object.hasOwn(formats, ext))
      throw new Error("Unsupported Darkroom document.");
    let recipes: ReturnType<typeof presets> | undefined;
    if (ext === "lcpreset" || ext === "xmp") {
      const text = xmlText(bytes);
      if (ext === "lcpreset") recipes = presets(text);
      else if (legacyXmp(xmlDocument(text))) recipes = sidecar(text);
    }
    await session.open(name, bytes, recipes);
  },
  async print(page, name) {
    const doc = session.document;
    const id = (await selection(page)).selection.active;
    const photo = (await photos(page)).find((row) => row.id === id);
    if (session.name !== name || doc !== session.document || !photo)
      throw new Error("Select a photo to print.");
    if (photo.previewOnly)
      throw new Error("The full-resolution photo is unavailable.");
    const bytes = await renderPhoto(page, photo.id);
    return doc === session.document ? bytes : undefined;
  },
  async save() {
    await session.save();
  },
  async encode() {
    throw new Error("Darkroom exports are separate files.");
  },
  async inspect() {
    return session.inspect();
  },
  readOnly(active) {
    session?.protect(active);
  },
  async holdsSave() {
    return false;
  },
  async undo(page) {
    await page.execute("edit.undo");
  },
  async redo(page) {
    await page.execute("edit.redo");
  },
  async fileShortcuts() {
    return fileCommands.map((c) => c.shortcut);
  },
  editsOnKey,
  async selection(page) {
    const current = await details(page);
    if (!current) return null;
    const location = view.parse(await page.execute("view.navigate", {}));
    const { mask, spot } = current;
    const data = anchor.parse({
      ...identity(),
      view: location,
      ...(mask && { mask: mask.id }),
      ...(spot !== null && { spot }),
    });
    const item = session.recipes?.items[session.index];
    const label = [
      item?.name || session.name,
      mask?.name,
      spot !== null ? `Spot ${spot + 1}` : "",
      typeof location.zoom === "object" ? `${location.zoom.percent}%` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return { data: z.json().parse(data), label: label.slice(0, 200) };
  },
  async reveal(page, data) {
    const found = anchor.safeParse(data);
    if (!found.success) return;
    const target = found.data;
    if (
      target.recipe !== undefined &&
      session.recipes &&
      target.recipe !== identity().recipe
    ) {
      const index = session.recipes.items.findIndex(
        (item) => item.id === target.recipe,
      );
      if (index < 0) return;
      await session.choose(index);
    }
    if (
      target.photo !== identity().photo ||
      target.recipe !== identity().recipe ||
      session.id === undefined
    )
      return;
    await focus(page, session.id);
    const current = await details(page);
    if (
      target.mask !== undefined &&
      current?.maskList.some((m) => m.id === target.mask)
    )
      await page.execute("mask.select", { id: target.mask });
    if (
      target.spot !== undefined &&
      Array.isArray(current?.develop.spots) &&
      current.develop.spots[target.spot] !== undefined
    )
      await page.execute("spot.select", { index: target.spot });
    await page.execute("view.navigate", target.view);
  },
  async missing(page, places) {
    const current = await details(page);
    const ids = new Set(session.recipes?.items.map((it) => it.id));
    return places.map((data) => {
      const found = anchor.safeParse(data);
      if (!found.success) return true;
      const target = found.data;
      if (target.recipe !== undefined) {
        if (!ids.has(target.recipe)) return true;
        if (target.recipe !== identity().recipe) return false;
      } else if (!target.photo || target.photo !== identity().photo)
        return true;
      if (!current) return false;
      if (
        target.mask !== undefined &&
        !current.maskList.some((m) => m.id === target.mask)
      )
        return true;
      return (
        target.spot !== undefined &&
        (!Array.isArray(current.develop.spots) ||
          target.spot >= current.develop.spots.length)
      );
    });
  },
  async context(page, name) {
    const current = await details(page);
    if (!current)
      return {
        text: "The linked Darkroom document is outside the current selection.",
        structured: { file: name.slice(0, 300) },
      };
    const { develop, maskList, mask, spot } = current;
    const item = session.recipes?.items[session.index];
    const photo = session.photo;
    const subject = item
      ? `Preset ${item.name.slice(0, 150)}`
      : `${photo?.format} · ${photo?.width} × ${photo?.height}`;
    const controls = light.parse(develop.light);
    const structured: Record<string, Json> = {
      file: name.slice(0, 300),
      subject,
      light: controls,
      maskCount: maskList.length,
      masks: maskList
        .slice(0, 12)
        .map((m) => ({ id: m.id, name: m.name.slice(0, 80) })),
      activeMask: mask?.id ?? null,
      activeSpot: spot,
      view: view.parse(await page.execute("view.navigate", {})),
    };
    if (photo?.previewOnly)
      structured.previewOnly = photo.previewOnly.slice(0, 200);
    if (item) structured.presetIndex = session.index;
    const lines = [
      `${name.slice(0, 300)} in Darkroom`,
      subject,
      `Exposure ${controls.exposure} EV · Contrast ${controls.contrast}`,
      `Masks ${maskList.length}`,
    ];
    if (mask) lines.push(`Selected mask ${mask.name.slice(0, 80)}`);
    if (spot !== null) lines.push(`Selected spot ${spot + 1}`);
    if (structured.previewOnly) lines.push("Embedded preview only.");
    return { text: lines.join("\n"), structured };
  },
};
