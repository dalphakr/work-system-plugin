import { startCraftEngine } from "./craft-engine.ts";
import type { CraftAdapter } from "./types.ts";

// The isolated job page has no editor bridge, credentials or file grants.
// Only the host owns the other end of this single-use channel.
export function startJob(adapter: CraftAdapter) {
  if (!document.querySelector('meta[name="work-system-background"]'))
    return false;
  const run = adapter.background;
  if (!run) return true;
  const start = async (event: MessageEvent) => {
    if (
      event.source !== window.parent.parent ||
      event.data?.type !== "run" ||
      !event.ports[0]
    )
      return;
    window.removeEventListener("message", start);
    const port = event.ports[0];
    const control = new AbortController();
    port.onmessage = () => control.abort();
    const { task, payload } = event.data;
    try {
      if (task !== "render" && task !== "proxy") throw Error("Unknown job.");
      const options = { preview: false };
      const page = await startCraftEngine(adapter.id, adapter.query(options), {
        dirty: () => {},
        saved: () => {},
        separateOutput: () => {},
        holdsKey: () => true,
      });
      control.signal.throwIfAborted();
      await adapter.ready(page, options);
      const data = await run.call(
        adapter,
        page,
        task,
        payload,
        (message, fraction) =>
          port.postMessage({ type: "progress", message, fraction }),
        control.signal,
      );
      control.signal.throwIfAborted();
      const file =
        data instanceof Blob
          ? data
          : new Blob([data.slice().buffer], {
              type: "application/octet-stream",
            });
      if (!file.size) throw Error("The video is empty.");
      port.postMessage({ type: "done", file });
    } catch (error) {
      port.postMessage({
        type: "failed",
        message:
          error instanceof Error
            ? error.message
            : "Couldn’t process this video.",
      });
    } finally {
      port.close();
    }
  };
  window.addEventListener("message", start);
  window.parent.parent.postMessage(
    { type: "work-system/background-ready" },
    "*",
  );
  return true;
}
