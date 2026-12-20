import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { workspace } from "./output.ts";

const actions = z.object({
  commands: z.array(
    z.object({ id: z.string(), enabled: z.boolean().optional() }),
  ),
});

// PdfCraft's web API has no non-mutating PDF serializer. Read the exact
// resource again with the member's current permissions after the kit flushes.
// Reject a newer server revision rather than printing unseen content.
export async function printPdf(page: CraftPage, snapshot: Uint8Array) {
  const io = workspace();
  const uri = io?.resourceUri;
  if (!io || !uri) throw new Error("Open the project PDF before printing.");
  const { commands } = actions.parse(await page.commands());
  if (!commands.some((item) => item.id === "print.dialog" && item.enabled))
    throw new Error("Printing is not available for this PDF.");
  const file = await io.projectFile(uri);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (
    io.resourceUri !== uri ||
    bytes.length !== snapshot.length ||
    !bytes.every((byte, index) => snapshot[index] === byte)
  )
    throw new Error("The project PDF changed. Reload it before printing.");
  if (
    !new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-") ||
    !new TextDecoder().decode(bytes.subarray(-1024)).includes("%%EOF")
  )
    throw new Error("The project PDF is incomplete.");
  return bytes;
}
