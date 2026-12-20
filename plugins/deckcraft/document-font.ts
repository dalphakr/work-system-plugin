import type { CraftAdapter } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

const singleFace = z.object({ faces: z.literal(1) });

// The canvas and PDF exporter share the engine's font database. Populate it
// once per engine, before the first text layout in either File or Preview.
export function withDocumentFonts(
  adapter: CraftAdapter,
  fonts: Record<string, string>,
): CraftAdapter {
  return {
    ...adapter,
    async ready(page, start) {
      for (const [family, url] of Object.entries(fonts)) {
        const data = url.split(";base64,")[1];
        if (!data) throw new Error(`The bundled ${family} font is missing.`);
        const result = await page.execute("font.add", { data });
        if (!singleFace.safeParse(result).success)
          throw new Error(`DeckCraft could not load ${family}.`);
      }
      await adapter.ready(page, start);
    },
  };
}
