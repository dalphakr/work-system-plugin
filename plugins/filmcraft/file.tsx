import "./filmcraft.css";
import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { filmcraft } from "./filmcraft.ts";

// The upstream layout puts Program and Timeline in the middle. Show them
// first in a narrow pane. Preserve manual scrolling between resizes.
const stage = document.getElementById("craft-stage");
const canvas = document.getElementById("filmcraft_canvas");
if (stage && canvas) {
  let width = 0;
  const center = () => {
    if (canvas.dataset.preview !== "false" || width === stage.clientWidth)
      return;
    width = stage.clientWidth;
    stage.scrollLeft = (stage.scrollWidth - width) / 2;
  };
  const resize = new ResizeObserver(center);
  resize.observe(stage);
  resize.observe(canvas);
  // egui otherwise consumes every wheel event, including ones intended to
  // pan the host viewport. Keep modified zoom and timeline gestures local.
  stage.addEventListener(
    "wheel",
    (event) => {
      if (
        event.target !== canvas ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        canvas.dataset.preview !== "false"
      )
        return;
      const dx = event.deltaX || (event.shiftKey ? event.deltaY : 0);
      if (!dx || stage.scrollWidth <= stage.clientWidth) return;
      stage.scrollLeft += dx;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, passive: false },
  );
}
startCraftFile(filmcraft);
