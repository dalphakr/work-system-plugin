import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64, toBase64 } from "../craft-kit/bytes.ts";
import {
  binary,
  container,
  generatedArtwork,
  markArtwork,
  requireArt,
} from "./artwork-container.ts";
import {
  assess,
  comparePrograms,
  model,
  patchDrawing,
  unchanged,
  verifyArtwork,
} from "./artwork-model.ts";

const data = z.object({
  dataBase64: z.string().min(1),
  warnings: z.array(z.string()),
  format: z.string(),
});
const payload = data.extend({
  files: z.array(z.unknown()).optional(),
  linked: z.array(z.unknown()).optional(),
});
async function snapshot(page: CraftPage) {
  const response = data.parse(
    await page.execute("document.save", {
      format: "vectorcraft",
      options: { compress: false, pdfCompatible: false },
    }),
  );
  requireArt(response.format === "vectorcraft" && !response.warnings.length);
  return model(response.dataBase64);
}
async function verify(
  page: CraftPage,
  format: string,
  encoded: string,
  display: boolean,
  warnings: string[],
) {
  const out = data.parse(
    await page.execute("document.illustrator", {
      operation: "read",
      format,
      dataBase64: encoded,
      page: display,
    }),
  );
  requireArt(
    out.format === format &&
      out.warnings.every(
        (w) =>
          warnings.includes(w) ||
          (display &&
            format === "ai" &&
            w.startsWith(
              "only the PDF-compatible part of this file was read:",
            )),
      ),
    out.warnings[0] ?? "Could not verify the saved artwork.",
  );
  return model(out.dataBase64);
}
export function harmless(warnings: string[]) {
  // Unused brush definitions are retained byte-for-byte by the paired writer.
  return warnings.every((w) =>
    /^brushes VectorCraft can't read yet were left out of the Brushes panel \(\d+\)$/.test(
      w,
    ),
  );
}
export async function openArtwork(
  page: CraftPage,
  format: string,
  original: string,
  warnings: string[],
  layers?: boolean,
) {
  requireArt(
    (format === "eps" || (format === "ai" && layers === true)) &&
      original.length <= 32 << 20 &&
      harmless(warnings),
  );
  const raw = atob(original);
  const own = format === "ai" && (await generatedArtwork(raw));
  const base = await snapshot(page);
  const paired = own ? undefined : await container(page, format, raw);
  if (paired) assess(paired, base, format === "eps");
  else requireArt(!warnings.length);
  const display = await verify(page, format, original, true, warnings);
  requireArt(display.artboards.length === base.artboards.length);
  if (paired) comparePrograms(base, display);
  return async () => {
    const live = await snapshot(page);
    if (unchanged(base, live)) return original;
    let encoded: string;
    if (paired) {
      const joined = await patchDrawing(paired, base, live, format === "eps");
      encoded = toBase64(joined);
    } else {
      const file = payload.parse(
        await page.execute("document.export", {
          format: "ai",
          aiVersion: "pdf",
          pdfCompatible: true,
          editingData: true,
          useArtboards: true,
        }),
      );
      requireArt(
        file.format === "ai" &&
          !file.warnings.length &&
          !file.files?.length &&
          !file.linked?.length,
        file.warnings[0],
      );
      const output = fromBase64(file.dataBase64);
      requireArt(!binary(output).includes("/EmbeddedFile"));
      encoded = toBase64(await markArtwork(output));
    }
    const decoded = await verify(page, format, encoded, false, warnings);
    const print = await verify(page, format, encoded, true, warnings);
    if (paired) comparePrograms(decoded, print);
    verifyArtwork(live, decoded, print, paired ? base : undefined);
    return encoded;
  };
}
