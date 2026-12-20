import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";

const result = z.object({
  data: z.string().min(1),
  bytes: z.number().int().positive(),
  warnings: z.array(z.string()).optional(),
});

// The same writer as EXPORT, without the cadcraft:save event or a file picker.
export async function printDrawing(page: CraftPage) {
  const output = result.parse(
    await page.execute("document.bytes", { format: "pdf" }),
  );
  const bytes = fromBase64(output.data);
  if (
    output.bytes !== bytes.length ||
    new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
  )
    throw new Error("CADCraft couldn't render a complete PDF of the drawing.");
  if (output.warnings?.length)
    throw new Error(
      `CADCraft couldn't print the entire drawing. ${output.warnings[0]}`,
    );
  return bytes;
}
