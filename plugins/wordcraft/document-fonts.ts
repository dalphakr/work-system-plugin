import type { CraftAdapter } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

// WordCraft's web build embeds no Korean font, so Hangul shows as boxes on
// the page and in PDF and PNG exports. The screen adds bundled fonts to the
// engine's font database before it lays out any text, in File and Preview.

// font.add answers with the families and faces it installed.
const added = z.object({ families: z.array(z.string()).min(1) }).passthrough();

/** The adapter, with fonts given as data: URLs added as the engine starts. */
export function withDocumentFonts(
  adapter: CraftAdapter,
  fonts: Record<string, string>,
): CraftAdapter {
  return {
    ...adapter,
    async ready(page, start) {
      for (const [name, url] of Object.entries(fonts)) {
        const data = url.split(";base64,")[1];
        if (!data) throw new Error(`The bundled font ${name} is missing.`);
        added.parse(await page.execute("font.add", { data, name }));
      }
      await adapter.ready(page, start);
    },
  };
}
