import "@work-system/craft-plugin-kit/style.css";
import "./figcraft.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { loadFont } from "./assets.ts";
import { figcraft } from "./figcraft.ts";
import inter from "./fonts/Inter-Regular.ttf?inline";
import nanum from "./fonts/NanumGothic-Regular.ttf?inline";

// Keep the project's input dialogs independent of engine shortcuts.
window.addEventListener(
  "keydown",
  (event) => {
    if (event.target instanceof Element && event.target.closest(".fig-dialog"))
      event.stopImmediatePropagation();
  },
  true,
);
startCraftFile({
  ...figcraft,
  async ready(page, start) {
    // Self-built WASM has no system font catalog. Prepare the renderer while
    // the session is still empty so loading a face cannot refit a live file.
    for (const [family, url] of [
      ["Inter", inter],
      ["NanumGothic", nanum],
    ] as const) {
      const data = url.split(";base64,")[1];
      if (!data || !(await loadFont(page, data)).includes(family))
        throw new Error(`Could not load ${family} for the design.`);
    }
    await figcraft.ready(page, start);
  },
});
