import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

export const exportFormats = {
  jpg: "JPEG",
  png: "PNG",
  tif: "TIFF",
  webp: "WebP",
};
export type Extension = keyof typeof exportFormats;

export function outputName(name: string, ext: Extension) {
  const leaf = name.split(/[\\/]/).pop() || "Photo";
  return `${leaf.replace(/\.[^.]*$/, "") || "Photo"}-developed.${ext}`;
}

export function notice(message: string) {
  if (window.workSystemCraft?.notice) window.workSystemCraft.notice(message);
  else {
    let status = document.getElementById("lightcraft-notice");
    if (!status) {
      status = document.createElement("div");
      status.id = "lightcraft-notice";
      status.role = "status";
      document.getElementById("craft-stage")?.before(status);
    }
    status.textContent = message;
  }
}

export function exportPreference(io?: CraftWorkspace): Extension {
  const value = io?.preferences?.getItem("lightcraft.export");
  return value && Object.hasOwn(exportFormats, value)
    ? (value as Extension)
    : "jpg";
}

// LightCraft's write service reports every output synchronously during
// app.export. Queue deliveries so a batch never opens two Save dialogs at once.
let delivery = Promise.resolve();
let received = 0;
let allowed = false;
let source = "";

export function allowExport(name: string, enabled: boolean) {
  allowed = enabled;
  source = name;
}

// app.export delivers encoded bytes synchronously via lightcraft:save.
// Match only our own in-memory target, including late events after failure.
let printSerial = 0;
type PrintJob = { name: string; bytes?: Uint8Array };
let printing: PrintJob | undefined;
const printPrefix = `ws-print-${crypto.getRandomValues(new Uint32Array(2)).join("-")}-`;

export async function printPhoto(page: CraftPage, id: number) {
  if (printing) throw new Error("A photo is already being prepared.");
  const job: PrintJob = {
    name: `${printPrefix}${++printSerial}.jpg`,
  };
  printing = job;
  try {
    await page.execute("app.export", {
      ids: [id],
      path: job.name,
      quality: 100,
      metadata: "none",
    });
    const bytes = job.bytes;
    if (!bytes || bytes[0] !== 0xff || bytes[1] !== 0xd8)
      throw new Error("LightCraft could not render the photo for printing.");
    return bytes;
  } finally {
    printing = undefined;
  }
}

export function deliver(name: string, bytes: ArrayBuffer) {
  const leaf = name.split(/[\\/]/).pop();
  if (leaf?.startsWith(printPrefix)) {
    if (printing?.name === leaf) printing.bytes = new Uint8Array(bytes);
    return;
  }
  if (!allowed || !bytes.byteLength) return;
  const io = window.workSystemCraft;
  if (!io?.exportFile) {
    notice("Export requires a Work System host with file saving enabled.");
    return;
  }
  if (!leaf || leaf === "." || leaf === "..") return;
  // Even a menu export using the original file name suggests a new path.
  const suggested =
    leaf.toLowerCase() === source.toLowerCase() ? `Export-${leaf}` : leaf;
  ++received;
  delivery = delivery
    .then(async () => {
      await io.exportFile(suggested, bytes);
    })
    .catch(() => notice("Couldn't save the exported file."));
}

const active = z.object({
  selection: z.object({ active: z.number().int().nullable() }),
});
const selected = z.object({ file_name: z.string() });

export async function exportImage(page: CraftPage, extension: Extension) {
  if (!allowed || !window.workSystemCraft?.exportFile)
    throw new Error("Image export is unavailable in this view.");
  const id = active.parse(await page.docInspect()).selection.active;
  if (id === null) throw new Error("Select a photo to export.");
  const photo = selected.parse(await page.execute("photo.inspect", { id }));
  if (!allowed) throw new Error("This view is read-only.");
  const count = received;
  await page.execute("app.export", {
    ids: [id],
    path: outputName(photo.file_name, extension),
    metadata: "none",
  });
  if (count === received)
    throw new Error("LightCraft didn't produce an image.");
  await delivery;
}
