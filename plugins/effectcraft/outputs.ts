import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

type ResultFile = { name: string; body: Blob | Uint8Array; source?: string };

// The render queue can finish more than one job in a frame. Never open
// concurrent Save dialogs or throw away the only copy after a failed save.
export class Outputs {
  private serial = Promise.resolve();
  private readonly pending: ResultFile[] = [];
  private readonly workspace: CraftWorkspace;
  private readonly update: (count: number) => void;
  constructor(workspace: CraftWorkspace, update: (count: number) => void) {
    this.workspace = workspace;
    this.update = update;
  }
  private attempt(file: ResultFile) {
    this.serial = this.serial.then(async () => {
      let saved = false;
      try {
        if (file.source === this.workspace.resourceUri)
          saved = await this.workspace.exportFile(file.name, file.body);
      } catch {
        this.workspace.notice(
          "Could not save the output. Retry before closing this tab.",
        );
      }
      if (!saved) this.pending.push(file);
      this.refresh();
    });
    return this.serial;
  }
  refresh() {
    this.update(
      this.pending.filter((f) => f.source === this.workspace.resourceUri)
        .length,
    );
  }
  send(
    name: string,
    body: Blob | Uint8Array,
    source = this.workspace.resourceUri,
  ) {
    return this.attempt({ name, body, source });
  }
  retry() {
    const i = this.pending.findIndex(
      (file) => file.source === this.workspace.resourceUri,
    );
    if (i < 0) return Promise.resolve();
    const file = this.pending.splice(i, 1)[0];
    this.refresh();
    return file ? this.attempt(file) : Promise.resolve();
  }
}

const frame = z.object({ png: z.string().min(1) });
const active = z.object({
  activeComp: z.number().int().nullable(),
  time: z.number(),
});
export const outputTypes = [
  ["hevc", "MP4 HEVC (.mp4)"],
  ["av1", "MP4 AV1 (.mp4)"],
  ["prores", "MOV ProRes (.mov)"],
  ["uncompressed", "MOV uncompressed (.mov)"],
  ["webm", "WebM (.webm)"],
  ["gif", "GIF (.gif)"],
  ["sequence", "PNG sequence (.zip)"],
  ["png", "Current frame (.png)"],
  ["copy", "EffectCraft project"],
] as const;

const modulePath = z.object({ outputPath: z.string().nullable() });
const queue = z.object({
  items: z.array(modulePath.extend({ extraOutputs: z.array(modulePath) })),
});

// The web sink discards duplicate basenames before it creates a download.
// Reserve a distinct filename even for two codecs in the same container.
async function nextPath(page: CraftPage, stem: string, suffix: string) {
  const { items } = queue.parse(await page.execute("renderQueue.list"));
  const names = new Set(
    items
      .flatMap((item) => [item, ...item.extraOutputs])
      .map((m) => m.outputPath?.split(/[\\/]/).at(-1)?.toLowerCase()),
  );
  const base = stem.replaceAll("[", "_").replaceAll("]", "_");
  let name = `${base}${suffix}`;
  let n = 2;
  while (names.has(name.toLowerCase())) name = `${base}_${n++}${suffix}`;
  return `/${name}`;
}

// The frame renderer works at composition resolution, independent of the
// viewer zoom, and does not enqueue a job or create a download.
export async function renderFrame(
  page: CraftPage,
  comp: number,
  time: number,
  maxSide?: number,
) {
  const result = frame.parse(
    await page.request("render.frame", {
      comp,
      time,
      base64: true,
      ...(maxSide ? { maxSide } : {}),
    }),
  );
  const data = atob(result.png);
  if (!data.startsWith("\x89PNG\r\n\x1a\n"))
    throw Error("EffectCraft did not render a PNG frame.");
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes;
}

export async function createOutput(
  page: CraftPage,
  outputs: Outputs,
  source: string,
  format: string,
  uri?: string,
) {
  if (!outputTypes.some(([type]) => type === format))
    throw Error("Choose an output format.");
  const stem = source.replace(/\.[^.]*$/, "");
  if (format === "copy") {
    const ext = /\.ecprojx$/i.test(source) ? "ecprojx" : "ecproj";
    // Native serialization, without rebinding the open project to Save As.
    await page.execute("file.saveCopy", { path: `/${stem} copy.${ext}` });
    return;
  }
  const { activeComp: comp, time } = active.parse(await page.docInspect());
  if (comp === null) throw Error("Open a composition first.");
  if (format === "png") {
    const bytes = await renderFrame(page, comp, time);
    await outputs.send(`${stem} ${time.toFixed(3)}s.png`, bytes, uri);
    return;
  }
  // The engine renders *all* checked jobs. Do not silently start a previous
  // queue as a side effect of requesting one video.
  const suffix: Record<string, string> = {
    hevc: ".mp4",
    av1: ".mp4",
    prores: ".mov",
    uncompressed: ".mov",
    sequence: "_[####].png",
  };
  const output = await nextPath(page, stem, suffix[format] ?? `.${format}`);
  await page.execute("renderQueue.add", {
    comp,
    format: format === "sequence" ? "png" : format,
    output,
  });
  await page.request("ui.panel.show", { panel: "Render Queue" });
}
