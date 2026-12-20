import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { type Avc, movie } from "./mp4.ts";

const positive = z.number().int().positive();
const cut = z.object({
  id: positive,
  durationFrames: positive,
  settings: z.object({
    width: positive,
    height: positive,
    frame_rate: z.object({ num: positive, den: positive }),
    par: z.tuple([positive, positive]),
    color: z.object({ wide_gamut: z.boolean(), working: z.string() }),
  }),
});

export type Render = {
  sequence: number;
  scratch: string;
  signal: AbortSignal;
  progress: (label: string) => void;
  check: () => Promise<void>;
};

async function programFrame(page: CraftPage, job: Render, time: number) {
  const path = `/exports/${job.scratch}.bmp`;
  for (let attempt = 0; ; attempt++) {
    job.signal.throwIfAborted();
    try {
      await page.execute("file.exportFrame", {
        path,
        sequence: job.sequence,
        target: "program",
        time,
        format: "bmp",
      });
      break;
    } catch (e) {
      if (attempt >= 100 || !String(e).includes("frame is still loading"))
        throw e;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
  return createImageBitmap(
    new Blob([await window.filmcraft.readFile(path)], { type: "image/bmp" }),
  );
}

// The web release's own H.264 encoder requests a native thread pool. Keep
// FilmCraft's full-resolution Program frames, caption burn-in and AAC mix,
// using the browser encoder only to compress the composed SDR video.
export async function render(page: CraftPage, job: Render) {
  const project = cut.safeParse(
    await page.execute("sequence.inspect", { item: job.sequence }),
  );
  if (!project.success)
    throw new Error("Open a sequence with at least one frame.");
  const {
    durationFrames,
    settings: {
      width,
      height,
      frame_rate: { num, den },
    },
  } = project.data;
  const { color, par } = project.data.settings;
  if (color.wide_gamut || color.working !== "Rec709" || par[0] !== par[1])
    throw new Error(
      "Use FilmCraft desktop to preserve this color space or pixel aspect ratio.",
    );
  const fps = num / den;
  const config: VideoEncoderConfig = {
    codec:
      width * height <= 1920 * 1080 && fps <= 60
        ? "avc1.42002a"
        : "avc1.420034",
    width,
    height,
    framerate: fps,
    bitrate: Math.round(
      Math.min(50000000, Math.max(500000, width * height * fps * 0.22)),
    ),
    latencyMode: "realtime",
    avc: { format: "avc" },
  };
  if (
    typeof VideoEncoder === "undefined" ||
    width % 2 ||
    height % 2 ||
    !(await VideoEncoder.isConfigSupported(config)).supported
  )
    throw new Error(
      "This browser can’t encode the sequence in H.264. Use FilmCraft desktop.",
    );
  const avc: Avc = {
    width,
    height,
    num,
    den,
    keys: [],
    config: new Uint8Array(),
    samples: [],
  };
  const at = (n: number) => Math.round((n * 1000000 * den) / num);
  let failure: Error | undefined;
  const encoder = new VideoEncoder({
    error(e) {
      failure = e;
    },
    output(chunk, meta) {
      if (chunk.timestamp !== at(avc.samples.length)) {
        failure = new Error(
          "The video encoder reordered or dropped a frame. Use FilmCraft desktop.",
        );
        return;
      }
      const description = meta?.decoderConfig?.description;
      if (description) {
        const data = ArrayBuffer.isView(description)
          ? new Uint8Array(
              description.buffer,
              description.byteOffset,
              description.byteLength,
            )
          : new Uint8Array(description);
        if (
          avc.config.length &&
          (data.length !== avc.config.length ||
            data.some((byte, i) => byte !== avc.config[i]))
        ) {
          failure = new Error("The video encoder changed configuration.");
          return;
        }
        avc.config = data.slice();
      }
      const sample = new Uint8Array(chunk.byteLength);
      chunk.copyTo(sample);
      avc.samples.push(sample);
      if (chunk.type === "key") avc.keys.push(avc.samples.length);
    },
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < durationFrames; i++) {
      job.signal.throwIfAborted();
      if (failure) throw failure;
      if (i % 8 === 0) await job.check();
      job.progress(`Frame ${i + 1} of ${durationFrames}`);
      const image = await programFrame(
        page,
        job,
        Number(
          (BigInt(i) * 254016000000n * BigInt(den) + BigInt(num - 1)) /
            BigInt(num),
        ),
      );
      try {
        if (image.width !== width || image.height !== height)
          throw new Error("The sequence dimensions changed.");
        const frame = new VideoFrame(image, {
          timestamp: at(i),
          duration: at(i + 1) - at(i),
        });
        try {
          encoder.encode(frame, {
            keyFrame: i % Math.max(1, Math.round(2 * fps)) === 0,
          });
        } finally {
          frame.close();
        }
      } finally {
        image.close();
      }
      if (encoder.encodeQueueSize > 6) await encoder.flush();
    }
    await encoder.flush();
    if (failure) throw failure;
    if (avc.samples.length !== durationFrames)
      throw new Error("The video is incomplete.");
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  await job.check();
  job.progress("Mixing audio…");
  const path = `/exports/${job.scratch}.m4a`;
  const result = z
    .object({ offlineMedia: z.array(z.unknown()).optional() })
    .parse(
      await page.execute("file.exportMedia", {
        path,
        sequence: job.sequence,
        format: "aac",
        range: "entire",
        wait: true,
      }),
    );
  if (result.offlineMedia?.length)
    throw new Error("Reconnect the missing media before exporting.");
  await job.check();
  return movie(await window.filmcraft.readFile(path), avc);
}
