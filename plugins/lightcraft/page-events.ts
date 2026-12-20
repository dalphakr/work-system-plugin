import { deliver } from "./output.ts";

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
          deliver(file, bytes);
      },
      true,
    );
  }
}
