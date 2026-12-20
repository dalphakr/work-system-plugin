import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { decode, serialize } from "./outputs.ts";

// file.saveBytes is a query. Neither the deck path nor its dirty flag changes.
export async function printSlides(page: CraftPage) {
  const bytes = decode(await serialize(page, "pdf"));
  // The engine falls back to a presentation for unsupported encodings.
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-")
    throw new Error("DeckCraft couldn't render the slides as a PDF.");
  return bytes;
}
