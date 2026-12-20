// Load the packaged decoder only for a document preview. Plugin frames
// cannot create workers. Use PDF.js's local message handler in this sandbox.
import mainSource from "pdfjs-dist/build/pdf.min.mjs?raw";
import workerSource from "pdfjs-dist/build/pdf.worker.min.mjs?raw";

async function load(source: string) {
  const url = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" }),
  );
  try {
    return await import(/* @vite-ignore */ url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
let library: Promise<typeof import("pdfjs-dist")> | undefined;
async function decoder() {
  await load(workerSource);
  return load(mainSource);
}

export async function pdfPages(
  root: HTMLElement,
  blob: Blob,
  signal: AbortSignal,
) {
  library ??= decoder();
  const pdf = await library;
  signal.throwIfAborted();
  const data = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  const task = pdf.getDocument({
    data,
    useWasm: false,
    useWorkerFetch: false,
    useSystemFonts: true,
    maxImageSize: 64 * 1024 * 1024,
  });
  const stack = document.createElement("div");
  stack.className = "craft-pages";
  const pages = new Map<number, HTMLCanvasElement>();
  let observer: IntersectionObserver | undefined;
  const dispose = () => {
    observer?.disconnect();
    pages.clear();
    void task.destroy().catch(() => {});
    stack.remove();
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    const doc = await task.promise;
    signal.throwIfAborted();
    const first = await doc.getPage(1);
    const size = first.getViewport({ scale: 1 });
    if (!size.width || !size.height) throw Error("Invalid page dimensions.");
    const visible = new Set<number>([1]);
    const slots = new Map<number, HTMLElement>();
    const drawing = new Set<number>();
    async function draw(n: number, box: HTMLElement) {
      if (drawing.has(n) || pages.has(n) || signal.aborted) return;
      drawing.add(n);
      try {
        const page = await doc.getPage(n);
        if (signal.aborted || !visible.has(n)) return;
        const dim = page.getViewport({ scale: 1 });
        const scale = Math.min(
          2400 / Math.max(dim.width, dim.height),
          Math.max(
            800,
            Math.min(
              1920,
              (root.clientWidth || 800) * Math.min(devicePixelRatio, 2),
            ),
          ) / dim.width,
        );
        const view = page.getViewport({ scale });
        if (!Number.isFinite(scale) || scale <= 0)
          throw Error("Invalid page dimensions.");
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `Page ${n} of ${doc.numPages}`);
        await page.render({ canvas, viewport: view }).promise;
        page.cleanup();
        if (signal.aborted || !visible.has(n)) return;
        box.style.aspectRatio = `${view.width}/${view.height}`;
        box.replaceChildren(canvas);
        pages.set(n, canvas);
      } finally {
        drawing.delete(n);
      }
    }
    let count = 0;
    const appendPages = () => {
      const limit = Math.min(count + 12, doc.numPages);
      while (count < limit) {
        const box = document.createElement("div");
        box.dataset.page = String(++count);
        box.style.aspectRatio = `${size.width}/${size.height}`;
        slots.set(count, box);
        stack.append(box);
        observer?.observe(box);
      }
    };
    appendPages();
    const slot = slots.get(1);
    if (!slot) throw Error("No pages");
    await draw(1, slot);
    signal.throwIfAborted();
    root.replaceChildren(stack);
    root.scrollTop = 0;
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const box = entry.target as HTMLElement;
          const n = Number(box.dataset.page);
          if (!entry.isIntersecting) {
            visible.delete(n);
            if (pages.delete(n)) box.replaceChildren();
            continue;
          }
          visible.add(n);
          if (n === count) appendPages();
          void draw(n, box).catch(() => {
            if (!signal.aborted) box.textContent = "Page unavailable";
          });
        }
      },
      { root, rootMargin: "240px" },
    );
    for (const box of slots.values()) observer.observe(box);
  } catch (error) {
    dispose();
    throw error;
  }
}
