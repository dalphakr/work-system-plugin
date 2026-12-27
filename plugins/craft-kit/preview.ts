import { fromBase64 } from "./bytes.ts";
import { pdfPages } from "./preview-pdf.ts";
import type { CraftAdapter, CraftPage } from "./types.ts";

// The attachment surface owns document content only. The host owns its title,
// navigation, permissions and fallback. No editor controls share this tree.
export class AttachmentPreview {
  private readonly content = document.createElement("section");
  private active?: AbortController;
  private readonly renderer = document.createElement("div");
  constructor(private readonly adapter: CraftAdapter) {
    const root = document.getElementById("craft-root");
    const stage = document.getElementById("craft-stage");
    const canvas = document.getElementById(`${adapter.id}_canvas`);
    if (!root || !stage || !canvas)
      throw Error("The preview area is unavailable.");
    root.dataset.preview = "true";
    // A few formats only have a serializer inside the engine. Give it a
    // layout for rendering, but no focus, editing, or accessibility surface.
    this.renderer.inert = true;
    this.renderer.id = "craft-renderer";
    this.renderer.setAttribute("aria-hidden", "true");
    this.renderer.append(canvas);
    this.content.id = "craft-preview";
    stage.append(this.content);
  }

  clear() {
    this.active?.abort();
    this.content.replaceChildren();
  }

  async show(name: string, blob: string, open: () => Promise<CraftPage>) {
    this.clear();
    const active = new AbortController();
    this.active = active;
    const { signal } = active;
    if (!this.adapter.preview)
      throw Error("No preview is available for this file.");
    let page: Promise<CraftPage> | undefined;
    const output = await this.adapter.preview({
      name,
      bytes: fromBase64(blob),
      signal,
      engine: () => {
        signal.throwIfAborted();
        if (!this.renderer.isConnected) document.body.append(this.renderer);
        page ??= open();
        return page;
      },
    });
    signal.throwIfAborted();
    this.content.setAttribute("aria-label", name);
    if (output instanceof HTMLElement) {
      this.content.replaceChildren(output);
      return;
    }
    const data =
      output instanceof Blob ? output : new Blob([output.slice().buffer]);
    const head = String.fromCharCode(
      ...new Uint8Array(await data.slice(0, 8).arrayBuffer()),
    );
    signal.throwIfAborted();
    if (head.startsWith("%PDF-")) {
      await pdfPages(this.content, data, signal);
      return;
    }
    const image = document.createElement("img");
    const url = URL.createObjectURL(data);
    signal.addEventListener("abort", () => URL.revokeObjectURL(url), {
      once: true,
    });
    image.src = url;
    image.alt = name;
    image.draggable = false;
    await image.decode();
    signal.throwIfAborted();
    this.content.replaceChildren(image);
  }
}
