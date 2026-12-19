import type {
  CraftFormat,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

// These commands build a new project from the selected source. Their exports
// cannot preserve every source feature, so they are never used for saving.
const imports = new Map([
  ["aep", "file.importAep"],
  ["aepx", "file.importAep"],
  ["ectemplate", "essential.importTemplate"],
  ["lottie", "file.importLottie"],
  ...["fcpxml", "otio", "edl", "aaf", "omf"].map(
    (extension) => [extension, "file.importTimeline"] as const,
  ),
]);

export const formats: Record<string, CraftFormat> = {
  ecproj: { save: "app" },
  ecprojx: { save: "app" },
  ...Object.fromEntries(Array.from(imports.keys(), (ext) => [ext, {}])),
};

export function importCommand(name: string) {
  return imports.get(name.split(".").pop()?.toLowerCase() ?? "");
}

export async function importDocument(
  page: CraftPage,
  command: string,
  path: string,
) {
  await page.execute("file.newProject");
  // Leave allowLosses unset. The After Effects importer reports unsupported
  // features and refuses incomplete imports by default.
  const result = await page.execute(command, { path });
  if (command === "essential.importTemplate") {
    const { comp } = z.object({ comp: z.number().int() }).parse(result);
    await page.execute("comp.open", { comp });
  }
}
