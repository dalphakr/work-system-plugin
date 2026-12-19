// The native bridge uses save for downloads and dirty for queued storage
// flushes (including UI preferences). Only file snapshots belong to the kit.
const documentEvents = new WeakSet<Event>();

export function canvas() {
  const element = document.getElementById("lightcraft_canvas");
  if (!(element instanceof HTMLCanvasElement))
    throw new Error("LightCraft's canvas is missing.");
  return element;
}

export function publish(kind: "save" | "dirty", detail: object) {
  const event = new CustomEvent(`lightcraft:${kind}`, { detail });
  documentEvents.add(event);
  canvas().dispatchEvent(event);
}

function showExport(name: string, bytes: ArrayBuffer) {
  const box = document.createElement("dialog");
  box.className = "lightcraft-export";
  const title = document.createElement("p");
  title.textContent = `${name} · ${bytes.byteLength.toLocaleString("en-US")} bytes`;
  const description = document.createElement("p");
  description.textContent =
    "Temporary export. Use the LightCraft skill to render a separate project file.";
  const close = document.createElement("button");
  close.textContent = "Close";
  close.onclick = () => box.close();
  box.append(title, description);
  if (/\.(png|jpe?g|webp|avif)$/i.test(name)) {
    const image = document.createElement("img");
    image.alt = name;
    image.src = URL.createObjectURL(new Blob([bytes]));
    box.append(image);
    box.addEventListener("close", () => URL.revokeObjectURL(image.src));
  }
  box.append(close);
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
}

export function routeEvents() {
  for (const name of ["lightcraft:dirty", "lightcraft:save"]) {
    canvas().addEventListener(
      name,
      (event) => {
        if (documentEvents.has(event)) return;
        event.stopImmediatePropagation();
        if (name !== "lightcraft:save" || !(event instanceof CustomEvent))
          return;
        const { name: file, bytes } = event.detail ?? {};
        if (typeof file === "string" && bytes instanceof ArrayBuffer)
          showExport(file, bytes);
      },
      true,
    );
  }
}
