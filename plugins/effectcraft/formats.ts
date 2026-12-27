import type {
  CraftFormat,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import manifest from "./plugin.json" with { type: "json" };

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

export const projects: Record<string, CraftFormat> = {
  motion: { save: "app", folderMember: "project.ecproj" },
  ecproj: { save: "app" },
  ecprojx: { save: "app" },
  ...Object.fromEntries(Array.from(imports.keys(), (ext) => [ext, {}])),
  // Only the original record patcher may supply these save bytes.
  aep: { save: "app" },
  aepx: { save: "app" },
};

// File.list only exposes declared extensions. Open these inputs in their
// own read-only composition, and keep the Global list focused on projects.
export const mediaExtensions = manifest.extensions["work-system"].fileTypes
  .map((t) => t.extension)
  .filter((ext) => !Object.hasOwn(projects, ext));
export const formats: Record<string, CraftFormat> = {
  ...projects,
  ...Object.fromEntries(mediaExtensions.map((ext) => [ext, {}])),
};
export function mediaType(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  return ext && mediaExtensions.includes(ext) ? ext : undefined;
}

const imported = z.object({
  items: z.array(z.number()),
  errors: z.array(z.string()),
});
export async function importFootage(
  page: CraftPage,
  paths: string[],
  options: { addToComp?: boolean; newComp?: boolean } = {},
) {
  const result = imported.parse(
    await page.execute("file.import", { paths, sequence: false, ...options }),
  );
  if (result.errors.length || !result.items.length)
    throw Error(result.errors[0] ?? "The engine could not import this media.");
  return result.items;
}

export function importCommand(name: string) {
  if (mediaType(name)) return "file.import";
  return imports.get(name.split(".").pop()?.toLowerCase() ?? "");
}

export async function importDocument(
  page: CraftPage,
  command: string,
  path: string,
) {
  await page.execute("file.newProject");
  if (command === "file.import") {
    await importFootage(page, [path], { newComp: true });
    return;
  }
  // Leave allowLosses unset. The After Effects importer reports unsupported
  // features and refuses incomplete imports by default.
  const result = await page.execute(command, { path });
  if (command === "essential.importTemplate") {
    const { comp } = z.object({ comp: z.number().int() }).parse(result);
    await page.execute("comp.open", { comp });
  }
}
