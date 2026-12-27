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
  scale?: number;
  scratch: string;
  signal: AbortSignal;
  progress: (label: string, fraction?: number) => void;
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

// WebKit can round through Core Media and return 125124 μs for 125125 μs.
// This narrow tolerance is well below one frame. The muxer keeps the exact
// rational sequence time base, never the rounded encoder timestamps.
export function matchesFrameTime(actual: number, expected: number) {
  return Number.isSafeInteger(actual) && Math.abs(actual - expected) <= 1;
}

// Some WebViews advertise AVC but reorder frames even in realtime mode.
// Exercise a tiny synthetic stream before choosing the default job format.
let checked: Promise<boolean> | undefined;
export function orderedAvc() {
  checked ??= probeAvc();
  return checked;
}

async function probeAvc() {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined")
    return false;
  let timer: number | undefined;
  let encoder: VideoEncoder | undefined;
  try {
    // Keep the probe independent of the editor GPU and canvas readback.
    const pixels = 160 * 96;
    const sample = new Uint8Array((pixels * 3) / 2).fill(128);
    const input = Array.from({ length: 8 }, (_, i) =>
      Math.round((i * 1001000000) / 24000),
    );
    const output: number[] = [];
    let failed = false;
    encoder = new VideoEncoder({
      output: (chunk) => {
        output.push(chunk.timestamp);
      },
      error: () => {
        failed = true;
      },
    });
    encoder.configure({
      codec: "avc1.42002a",
      width: 160,
      height: 96,
      framerate: 24000 / 1001,
      bitrate: 500000,
      latencyMode: "realtime",
      avc: { format: "avc" },
    });
    for (const [i, timestamp] of input.entries()) {
      sample.fill(16 + i * 24, 0, pixels);
      const frame = new VideoFrame(sample, {
        format: "I420",
        codedWidth: 160,
        codedHeight: 96,
        timestamp,
        duration: 41708,
      });
      try {
        encoder.encode(frame, { keyFrame: i === 0 });
      } finally {
        frame.close();
      }
    }
    await Promise.race([
      encoder.flush(),
      new Promise((resolve) => {
        timer = window.setTimeout(resolve, 2200);
      }),
    ]);
    return (
      !failed &&
      output.length === input.length &&
      input.every((time, i) => matchesFrameTime(output[i] ?? Number.NaN, time))
    );
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
    if (encoder && encoder.state !== "closed") encoder.close();
  }
}

export function outputDimension(size: number, scale: number) {
  if (scale === 1) return size;
  const target = 2 * Math.round((size * scale) / 2);
  if (target < 2 || target >= size)
    throw new Error("Choose a larger video or a different output size.");
  return target;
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
      width: sourceWidth,
      height: sourceHeight,
      frame_rate: { num, den },
    },
  } = project.data;
  const { color, par } = project.data.settings;
  const scale = job.scale ?? 1;
  const width = outputDimension(sourceWidth, scale);
  const height = outputDimension(sourceHeight, scale);
  const resized = scale === 1 ? null : document.createElement("canvas");
  if (resized) {
    resized.width = width;
    resized.height = height;
  }
  const context = resized?.getContext("2d", { alpha: false });
  if (resized && !context) throw new Error("Couldn’t resize the video frames.");
  if (color.wide_gamut || color.working !== "Rec709" || par[0] !== par[1])
    throw new Error(
      "MP4 requires a square-pixel Rec. 709 sequence. Choose MOV for other sequences.",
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
      "H.264 is unavailable at this size. Choose MOV for the background job.",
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
      if (!matchesFrameTime(chunk.timestamp, at(avc.samples.length))) {
        failure = new Error(
          "H.264 frames arrived out of order or were dropped. Queue a MOV job instead.",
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
      job.progress(`Frame ${i + 1} of ${durationFrames}`, i / durationFrames);
      const image = await programFrame(
        page,
        job,
        Number(
          (BigInt(i) * 254016000000n * BigInt(den) + BigInt(num - 1)) /
            BigInt(num),
        ),
      );
      try {
        if (image.width !== sourceWidth || image.height !== sourceHeight)
          throw new Error("The sequence dimensions changed.");
        if (context) {
          context.imageSmoothingQuality = "high";
          context.drawImage(image, 0, 0, width, height);
        }
        const frame = new VideoFrame(resized ?? image, {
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
  const data = await window.filmcraft.readFile(path);
  job.signal.throwIfAborted();
  return movie(data, avc);
}
