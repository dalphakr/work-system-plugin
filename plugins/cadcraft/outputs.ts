import type { CraftWorkspace } from "@work-system/craft-plugin-kit/types";

// Files CADCraft makes besides the opened drawing: Save As copies (DXF 2000
// to 2018), EXPORT (DXF, SVG, PNG, PDF), PLOT and Export to PDF, Batch
// Publish, Sheet Books to PDF and WBLOCK. CADCraft hands each one to the page
// as cadcraft:save, where the host saves it as a separate file.

const listeners = new Set<(message: string) => void>();

/** Hears notices for a host without workSystemCraft.notice. */
export function onNotice(listener: (message: string) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The Work System calls the page can make, absent in older hosts. */
export function workspace(): Partial<CraftWorkspace> | undefined {
  return (window as { workSystemCraft?: Partial<CraftWorkspace> })
    .workSystemCraft;
}

/** Tells the member about an output or a reference CADCraft couldn't handle. */
export function notice(message: string) {
  const host = workspace();
  if (typeof host?.notice === "function") host.notice(message);
  else for (const listener of listeners) listener(message);
}

/**
 * The file name CADCraft gave an output, as the name the Save dialog
 * suggests, or null for one that names no file.
 */
export function outputName(name: string) {
  const leaf = (name.split(/[\\/]/).pop() ?? "").trim();
  if (!leaf || leaf === "." || leaf === ".." || leaf.length > 255) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: names with control characters name no file
  if (/[\u0000-\u001f\u007f]/.test(leaf)) return null;
  return leaf;
}

// One Save dialog at a time: Batch Publish and Sheet Books post a file per
// sheet or book at once.
let queue = Promise.resolve();

/**
 * Saves an output through the host's Save dialog as a new file. It never
 * replaces the opened drawing: that is saved only through the screen.
 */
export function sendOutput(name: string, bytes: ArrayBuffer) {
  const leaf = outputName(name);
  // The engine reuses its memory, so the bytes are copied now.
  const copy = bytes.slice(0);
  queue = queue.then(async () => {
    const host = workspace();
    if (!leaf) {
      notice("CADCraft made a file without a usable name, so it wasn't saved.");
      return;
    }
    if (typeof host?.exportFile !== "function") {
      notice(
        `CADCraft made ${leaf}, but this Work System version can't save it as a separate file.`,
      );
      return;
    }
    // False is a cancelled Save dialog, or a failure the host has told the
    // member about.
    await host.exportFile(leaf, copy).catch(() => {
      notice(`Work System couldn't save ${leaf}.`);
    });
  });
  return queue;
}
