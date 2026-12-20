import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";
import { koreanPdf } from "./korean-pdf.ts";

const printed = z.object({
  base64: z.string().min(1),
  bytes: z.number().int().positive(),
  pages: z.number().int().positive(),
});

let loadFont = (): Uint8Array => {
  throw new Error("GridCraft couldn't load its Korean print font.");
};

export function setPrintFont(load: () => Uint8Array) {
  loadFont = load;
}

export function withPrintFont(bytes: Uint8Array) {
  return koreanPdf(bytes, loadFont);
}

// Include all visible sheets with their own page setup. Unlike file.exportPdf,
// file.print returns the PDF without emitting a second file to the host.
export async function printWorkbook(page: CraftPage) {
  const data = printed.safeParse(
    await page.execute("file.print", { sheets: "all" }),
  );
  if (data.success) {
    const bytes = fromBase64(data.data.base64);
    if (
      bytes.length === data.data.bytes &&
      new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-"
    )
      return withPrintFont(bytes);
  }
  throw new Error(
    "GridCraft couldn't render the complete workbook for printing.",
  );
}
