import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { figcraft } from "./figcraft.ts";

// In page mode the engine hands exports to its host instead of downloading
// them. Work System only grants a write to the linked file. Make it clear
// when an export or Save As did not produce a new file.
const output = document.createElement("p");
output.setAttribute("role", "status");
output.className =
  "pointer-events-none absolute inset-x-2 top-2 z-10 rounded-md border bg-background px-4 py-2 text-sm text-foreground shadow-sm";
let hide: ReturnType<typeof setTimeout> | undefined;
document.getElementById("figcraft_canvas")?.addEventListener(
  "figcraft:save",
  (event) => {
    if (!(event instanceof CustomEvent)) return;
    if (event.detail?.id && !event.detail.saveAs) return;
    output.textContent =
      "No new file was saved. Use the FigCraft Agent skill to export a copy from the saved design.";
    document.getElementById("craft-stage")?.append(output);
    clearTimeout(hide);
    hide = setTimeout(() => output.remove(), 8000);
  },
  true,
);

startCraftFile(figcraft);
