import type {
  BackgroundKind,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { mapPaths, references } from "./links.ts";
import { type Render, render } from "./render.ts";

export const jobFormat = z.enum(["mp4", "mov"]);
export const jobScale = z.union([
  z.literal(1),
  z.literal(0.5),
  z.literal(0.25),
]);
const id = z.number().int().positive();
const blob = z.instanceof(Blob).refine((b) => b.size > 0);
const asset = z.strictObject({
  item: id,
  extension: z.string().regex(/^[a-z0-9]{1,12}$/i),
  bytes: blob,
});
const settings = { format: jobFormat, scale: jobScale };
const projectJob = z.strictObject({
  ...settings,
  project: blob,
  sequence: id,
  assets: z.array(asset),
});
const proxyJob = z.strictObject({ ...settings, source: asset });
type Asset = z.infer<typeof asset>;

export function parseJob(task: BackgroundKind, value: unknown) {
  if (task === "render") return projectJob.parse(value);
  if (task !== "proxy") throw new Error("Unsupported Video job.");
  const proxy = proxyJob.parse(value);
  if (proxy.scale === 1) throw new Error("Choose a reduced proxy size.");
  return proxy;
}

async function importAsset(input: Asset, signal: AbortSignal) {
  signal.throwIfAborted();
  // Use a new engine path for each item, including different clips sharing a basename.
  const file = new File(
    [input.bytes],
    `source-${input.item}.${input.extension}`,
  );
  const result = await window.filmcraft.importFiles([file]);
  signal.throwIfAborted();
  const [item] = result.items;
  const [path] = result.paths;
  if (
    !item ||
    !path ||
    result.items.length !== 1 ||
    result.paths.length !== 1 ||
    result.errors.length
  )
    throw new Error("Video couldn’t load an original in the background job.");
  return { item, path };
}

async function loadCut(
  page: CraftPage,
  job: z.infer<typeof projectJob>,
  progress: Render["progress"],
  signal: AbortSignal,
) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    await job.project.arrayBuffer(),
  );
  const refs = references(JSON.parse(text)).filter((r) => r.role === "media");
  const originals = new Map(refs.map((ref) => [Number(ref.item), ref.path]));
  const paths = new Map<string, string>();
  for (const [index, resource] of job.assets.entries()) {
    const path = originals.get(resource.item);
    if (!path || paths.has(path))
      throw new Error("The media list doesn’t match this project.");
    progress(`Loading source ${index + 1} of ${job.assets.length}`);
    paths.set(path, (await importAsset(resource, signal)).path);
  }
  if (refs.some((ref) => !paths.has(ref.path)))
    throw new Error("An original is missing from the snapshot.");
  signal.throwIfAborted();
  await window.filmcraft.openProject(
    new File([mapPaths(text, paths)], "Render.fcproj"),
  );
  await page.execute("media.toggleProxies", { enabled: false });
  const rows = z
    .array(
      z.object({ item: id, path: z.string().nullable(), status: z.string() }),
    )
    .parse(await page.execute("media.status", {}));
  for (const [item, path] of originals) {
    const row = rows.find((r) => r.item === item);
    if (row?.path !== paths.get(path) || row?.status !== "online")
      throw new Error("An original could not be reconnected.");
  }
  return job.sequence;
}

async function mov(page: CraftPage, job: Render) {
  const path = "/exports/output.mov";
  const start = z.object({ job: id }).parse(
    await page.execute("file.exportMedia", {
      path,
      sequence: job.sequence,
      format: "mjpeg",
      scale: job.scale,
      range: "entire",
      wait: false,
    }),
  );
  const state = z.array(
    z.object({
      id,
      finished: z.boolean(),
      done: z.number(),
      total: z.number(),
      offlineMedia: z.array(z.unknown()).optional(),
      result: z
        .object({ error: z.string().optional(), bytes: id.optional() })
        .nullish(),
    }),
  );
  try {
    let previous = -1;
    while (true) {
      job.signal.throwIfAborted();
      const current = state
        .parse(await page.execute("jobs.list", {}))
        .find((row) => row.id === start.job);
      if (!current) throw new Error("Video lost the export job.");
      if (current.finished) {
        if (
          current.result?.error ||
          !current.result?.bytes ||
          current.offlineMedia?.length
        )
          throw new Error(
            current.result?.error ?? "The MOV has unavailable media.",
          );
        const bytes = await window.filmcraft.readFile(path);
        if (bytes.length !== current.result.bytes)
          throw new Error("The MOV is incomplete.");
        job.signal.throwIfAborted();
        return new Blob([bytes], { type: "video/quicktime" });
      }
      if (previous !== current.done) {
        previous = current.done;
        job.progress(
          `Encoding frame ${current.done} of ${current.total}`,
          current.total > 0 ? current.done / current.total : undefined,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
  } finally {
    if (job.signal.aborted)
      void page.execute("jobs.cancel", { job: start.job }).catch(() => {});
  }
}

// Runs in the kit's isolated job frame. It receives only a structured clone
// and the engine. It never reads the editor, storage, a host grant or a URL.
export async function background(
  page: CraftPage,
  task: BackgroundKind,
  payload: unknown,
  progress: Render["progress"],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const job = parseJob(task, payload);
  progress("Opening the saved snapshot…");
  let sequence: number;
  if ("project" in job) {
    sequence = await loadCut(page, job, progress, signal);
  } else {
    // A fresh import has no project effects, trim marks or attached proxy.
    const original = await importAsset(job.source, signal);
    sequence = z.object({ sequence: id }).parse(
      await page.execute("file.newSequence", {
        name: "Proxy",
        fromItem: original.item,
      }),
    ).sequence;
  }
  signal.throwIfAborted();
  await page.execute("sequence.open", { item: sequence });
  const params: Render = {
    sequence,
    scratch: "background",
    scale: job.scale,
    progress,
    signal,
    check: async () => signal.throwIfAborted(),
  };
  signal.throwIfAborted();
  progress("Encoding video…");
  const output =
    job.format === "mov" ? await mov(page, params) : await render(page, params);
  signal.throwIfAborted();
  progress("Preparing the finished video…");
  return output;
}
