import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";

const result = z.object({
  data: z.string().min(1),
  bytes: z.number().int().positive(),
  warnings: z.array(z.string()).optional(),
});

// The same writer as EXPORT, without the cadcraft:save event or a file picker.
export type DrawingFormat = "pdf" | "png" | "svg" | "dxf";
export async function printDrawing(
  page: CraftPage,
  format: DrawingFormat = "pdf",
) {
  const output = result.parse(await page.execute("document.bytes", { format }));
  const bytes = fromBase64(output.data);
  const prefix = new TextDecoder().decode(bytes.subarray(0, 256));
  if (
    output.bytes !== bytes.length ||
    (format === "pdf" && !prefix.startsWith("%PDF-")) ||
    (format === "png" && !output.data.startsWith("iVBORw0KGgo")) ||
    (format === "svg" && !/<svg\b/.test(prefix)) ||
    (format === "dxf" && !prefix.includes("SECTION"))
  )
    throw new Error(
      `CADCraft couldn't render a complete ${format.toUpperCase()} of the drawing.`,
    );
  if (output.warnings?.length)
    throw new Error(
      `CADCraft couldn't render the entire drawing. ${output.warnings[0]}`,
    );
  return bytes;
}
