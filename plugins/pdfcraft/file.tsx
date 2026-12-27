import "@work-system/craft-plugin-kit/style.css";
import "./preview.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { pdfcraft } from "./pdfcraft.ts";

// PdfCraft's web control channel queues work for the next egui frame, but
// doesn't request that frame (apps/pdfcraft-web/src/api.rs). Without a wake
// an idle canvas stalls even ui.state until the next user interaction.
// Ask eframe to paint only while a command is pending. Zero displacement,
// no synthetic click, no key and no recurring work between requests.
const canvas = document.getElementById("pdfcraft_canvas");
if (!(canvas instanceof HTMLCanvasElement))
  throw new Error("Missing PDF Editor canvas.");
canvas.addEventListener(
  "pdfcraft:host",
  () => {
    const api = Reflect.get(window, "pdfcraft");
    if (!api) return;
    for (const method of [
      "request",
      "execute",
      "commands",
      "docInspect",
      "uiInspect",
      "screenshot",
    ]) {
      const call = Reflect.get(api, method);
      if (typeof call !== "function") continue;
      Reflect.set(api, method, async (...args: unknown[]) => {
        const wake = () =>
          canvas.dispatchEvent(new WheelEvent("wheel", { cancelable: true }));
        const pending = Reflect.apply(call, api, args);
        const timer = setInterval(wake, 100);
        try {
          wake();
          return await pending;
        } finally {
          clearInterval(timer);
        }
      });
    }
  },
  { once: true },
);

startCraftFile(pdfcraft);
