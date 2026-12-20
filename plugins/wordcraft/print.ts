import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

type Capture = { path: string; pdf?: Uint8Array };
let pending: Capture | undefined;
let serial = 0;
const receipt = z.object({
  downloaded: z.string(),
  bytes: z.number().int().positive(),
});

// In page mode WordCraft sends file.exportPdf as a synchronous save event.
// Match only our unique path, leaving simultaneous Save As and Export alone.
export function capturePrint(name: string, bytes: ArrayBuffer) {
  if (!pending || name !== pending.path) return false;
  pending.pdf = new Uint8Array(bytes);
  return true;
}

export async function printDocument(page: CraftPage, doc: number) {
  if (pending) throw new Error("WordCraft is already preparing a print.");
  const capture: Capture = { path: `work-system-print-${++serial}.pdf` };
  pending = capture;
  try {
    const result = receipt.safeParse(
      await page.request("engine.execute", {
        command: "file.exportPdf",
        doc,
        params: { path: capture.path },
      }),
    );
    const bytes = capture.pdf;
    if (
      !result.success ||
      result.data.downloaded !== capture.path ||
      !bytes ||
      result.data.bytes !== bytes.byteLength ||
      new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
    )
      throw new Error(
        "WordCraft couldn't render the complete document for printing.",
      );
    return bytes;
  } finally {
    pending = undefined;
  }
}
