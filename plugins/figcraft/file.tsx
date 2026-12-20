import "@work-system/craft-plugin-kit/style.css";
import "./figcraft.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { figcraft } from "./figcraft.ts";

// Keep native select and dialog keystrokes out of egui's global listeners.
window.addEventListener(
  "keydown",
  (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest(".fig-dialog, .fig-tools")
    ) {
      event.stopImmediatePropagation();
      return;
    }
    if (
      (event.metaKey || event.ctrlKey) &&
      event.shiftKey &&
      !event.altKey &&
      event.code === "KeyS" &&
      !event.repeat &&
      !event.isComposing &&
      document.querySelector(".fig-tools")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      document.dispatchEvent(new Event("figcraft-copy"));
    }
  },
  true,
);
startCraftFile(figcraft);
