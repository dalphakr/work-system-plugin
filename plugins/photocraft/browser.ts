import init, * as native from "craft-native";
import { Editor } from "./editor.ts";

export default async function start(options: { module_or_path: BufferSource }) {
  const canvas = document.getElementById("photocraft_canvas");
  if (!(canvas instanceof HTMLCanvasElement))
    throw new Error("Missing PhotoCraft canvas.");
  const editor = new Editor(canvas, native);
  Object.assign(window, { photocraft: editor, __photoIO: editor });
  // The official runner removes this node on success and fills it on failure.
  const loading = document.createElement("div");
  loading.id = "photocraft_loading";
  loading.hidden = true;
  const stopped = document.createElement("div");
  stopped.id = "photocraft_stopped";
  stopped.hidden = true;
  stopped.setAttribute("role", "alert");
  const detail = document.createElement("p");
  detail.id = "photocraft_stopped_detail";
  stopped.append("PhotoCraft stopped. Reopen the file to continue.", detail);
  stopped.style.cssText =
    "position:absolute;inset:0;background:var(--background);padding:16px;z-index:20";
  canvas.parentElement?.append(loading, stopped);
  const observer = new MutationObserver(() => {
    if (loading.isConnected && !loading.textContent) return;
    observer.disconnect();
    canvas.dispatchEvent(
      loading.isConnected
        ? new CustomEvent("photocraft:failed", {
            detail: { error: loading.textContent },
          })
        : new CustomEvent("photocraft:ready"),
    );
  });
  observer.observe(document.body, { childList: true, subtree: true });
  await init(options);
  editor.bind();
}
