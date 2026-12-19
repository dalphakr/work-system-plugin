import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { cadcraft, onSaveRefusal } from "./cadcraft.ts";

// A DXF CADCraft can show but not save back unchanged, such as an R12 one,
// opens read-only (canSaveOpened). This says why, above the drawing.
const strip = document.createElement("p");
strip.setAttribute("role", "status");
strip.className = "border-b bg-muted px-4 py-2 text-sm text-muted-foreground";
strip.hidden = true;
document
  .getElementById("craft-root")
  ?.insertBefore(strip, document.getElementById("craft-stage"));
onSaveRefusal((refusal) => {
  strip.textContent = refusal ?? "";
  strip.hidden = !refusal;
});

startCraftFile(cadcraft);
