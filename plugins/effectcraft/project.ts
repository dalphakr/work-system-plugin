import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { importCommand, importDocument } from "./formats.ts";
import { verifyRoundTrip } from "./preserve.ts";

const opened = z.object({
  path: z.string(),
  repaired: z.array(z.string()),
  savedBy: z.string().nullable(),
});
const saved = z.object({
  path: z.string(),
  bytes: z.number().int().positive(),
});
const status = z.object({
  path: z.string().nullable(),
  dirty: z.boolean(),
  undo: z.array(z.string()),
});
const history = z.object({
  states: z.array(z.object({ id: z.string(), current: z.boolean() })),
});

type Files = {
  workerFile(path: string, data: Uint8Array): void;
  readFile(path: string): Uint8Array | undefined;
  removeStored(path: string): boolean;
  saveToBrowser(path?: string): Promise<unknown>;
};
type Link = {
  imported: boolean;
  reason?: string;
  path: string;
  token: string;
  dirty: boolean;
  saving: boolean;
};
let files: Files;
let canvas: HTMLCanvasElement;
let link: Link | undefined;
let protectedView = false;
export function canSaveOpened(name: string) {
  return !!link && link.path === `/${name}` && !link.imported && !link.reason;
}

export function protectionReason() {
  return link?.reason;
}

export function setReadOnly(active: boolean) {
  protectedView = active;
}

let pointerDown = false;
let polling = false;

// Keep selection, Agent context and comments bound to the linked project
// even if a menu command has opened a new, untitled project in the engine.
export function assertLinkedPath(path: string | null) {
  if (link && path !== (link.imported ? null : link.path))
    throw Error("The linked project is no longer active.");
}

function emit(kind: string, detail: object) {
  canvas.dispatchEvent(new CustomEvent(`effectcraft:${kind}`, { detail }));
}

export function bindFiles(table: Files, element: HTMLCanvasElement) {
  files = table;
  canvas = element;
  window.addEventListener(
    "pointerdown",
    () => {
      pointerDown = true;
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(
      type,
      () => {
        pointerDown = false;
      },
      true,
    );
  window.addEventListener(
    "drop",
    (event) => {
      if (
        event.dataTransfer &&
        Array.from(event.dataTransfer.files).some((file) =>
          /\.ecprojx?$/i.test(file.name),
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  // A menu Save puts bytes in the table and clicks a download link. Only
  // Work System writes projects, via its revision and If-Match checks.
  document.addEventListener(
    "click",
    (event) => {
      const a = event.target;
      if (
        a instanceof HTMLAnchorElement &&
        a.download &&
        (protectedView || !link || /\.ecprojx?$/i.test(a.download))
      ) {
        event.preventDefault();
        if (
          link &&
          !protectedView &&
          !link.imported &&
          !link.reason &&
          !link.saving &&
          link.path === `/${a.download}`
        ) {
          link.dirty = true;
          emit("dirty", { dirty: true });
        }
      }
    },
    true,
  );
}

export function checkSource(name: string, bytes: Uint8Array) {
  if (!/^[^/\\\0]+\.ecprojx?$/i.test(name))
    throw Error("Expected an EffectCraft project file.");
  const xml = name.toLowerCase().endsWith(".ecprojx");
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).trimStart();
  if (
    !(xml
      ? /^(<\?xml\b|<EffectCraftProject\b)/.test(head)
      : head.startsWith("{"))
  )
    throw Error("The project encoding does not match its file extension.");
}

class NeedsCompatibleEditor extends Error {}

export function checkOpen(result: unknown, path: string) {
  const doc = opened.parse(result);
  if (doc.path !== path) throw Error("EffectCraft opened another project.");
  if (doc.repaired.length)
    throw new NeedsCompatibleEditor(
      `This project needs repair. Open a copy in EffectCraft first. ${doc.repaired[0]}`,
    );
  if (doc.savedBy) {
    const [major, minor, patch] =
      doc.savedBy.split(/[-+]/)[0]?.split(".").map(Number) ?? [];
    if (
      !/^\d+\.\d+\.\d+([+-].*)?$/.test(doc.savedBy) ||
      major !== 0 ||
      (minor ?? 0) > 26 ||
      (minor === 26 && (patch ?? 0) > 0)
    )
      throw new NeedsCompatibleEditor(
        `This project was written by EffectCraft ${doc.savedBy}. Use a compatible version to preserve the project.`,
      );
  }
}

async function current(page: CraftPage) {
  const [summary, tree] = await Promise.all([
    page.docInspect(),
    page.execute("edit.history.list"),
  ]);
  const doc = status.parse(summary);
  const token = history.parse(tree).states.find((s) => s.current)?.id;
  if (!token) throw Error("EffectCraft did not report its current edit.");
  return { path: doc.path, dirty: doc.dirty, token, undo: doc.undo.length };
}

// EffectCraft has no dirty event. Check on input and on the kit's synchronous
// flush path, plus a low-rate check for jobs finishing without another input.
export async function observe(page: CraftPage) {
  const source = link;
  const doc = await current(page);
  if (source && source === link && !source.saving) {
    if (doc.path !== (source.imported ? null : source.path)) {
      // A menu's New / Close / Demo action is outside the active resource.
      // Keep it visibly detached and never send it to Work System.
      const root = document.getElementById("craft-root");
      if (root && !document.getElementById("effectcraft-detached")) {
        const warning = document.createElement("p");
        warning.id = "effectcraft-detached";
        warning.role = "alert";
        warning.className =
          "border-b bg-muted px-4 py-2 text-sm text-muted-foreground";
        warning.textContent =
          "This project is outside the linked file. Open a project in Work System to save edits.";
        root.prepend(warning);
      }
      return { ...doc, pointerDown };
    }
    document.getElementById?.("effectcraft-detached")?.remove();
    const dirty = (!source.imported && doc.dirty) || doc.token !== source.token;
    if (dirty !== source.dirty) {
      source.dirty = dirty;
      emit("dirty", { dirty });
    }
  }
  return { ...doc, pointerDown };
}

export function monitor(page: CraftPage) {
  async function poll() {
    if (polling || !link || link.saving) return;
    polling = true;
    try {
      await observe(page);
    } catch {
      /* A control request can be busy during a job. */
    } finally {
      polling = false;
    }
  }
  for (const type of ["pointerup", "keyup", "input", "drop", "paste"])
    window.addEventListener(type, () => setTimeout(poll, 40), true);
  window.setInterval(() => {
    if (!document.hidden) void poll();
  }, 600);
}

// The engine can drop unrecognized fields or resolve a relative media path
// to a virtual one. The kit can still display this document read-only.
async function checkRepresentation(page: CraftPage, bytes: Uint8Array) {
  const path = "/.work-system/round-trip.ecproj";
  try {
    const copy = saved.parse(await page.execute("file.saveCopy", { path }));
    const encoded = files.readFile(path);
    if (copy.path !== path || !encoded || encoded.byteLength !== copy.bytes)
      return "EffectCraft could not verify that saving would preserve this project.";
    verifyRoundTrip(bytes, encoded);
    return undefined;
  } catch (error) {
    return error instanceof Error && error.message
      ? error.message.slice(0, 300)
      : "EffectCraft could not verify this project for editing.";
  } finally {
    files.removeStored(path);
  }
}

export async function openProject(
  page: CraftPage,
  name: string,
  base64: string,
) {
  if (!/^[^/\\\0]+\.[a-z0-9]+$/i.test(name))
    throw Error("Invalid source file name.");
  const input = atob(base64);
  const bytes = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) bytes[i] = input.charCodeAt(i);
  const command = importCommand(name);
  if (!command && (bytes.length || !/\.ecprojx?$/i.test(name)))
    checkSource(name, bytes);
  const path = `/${name}`;
  if (link) files.removeStored(link.path);
  link = undefined;
  // workerFile is the release's synchronous virtual file-table insert. Unlike
  // addFile it does not enqueue another open, or mis-import XML as footage.
  files.workerFile(path, bytes);
  let reason: string | undefined;
  try {
    if (command) {
      await importDocument(page, command, path);
    } else if (!bytes.length) {
      // New files in Work System start empty. Initialize only the virtual
      // file. The first real edit still goes through the host's If-Match.
      await page.execute("file.newProject");
      const created = saved.parse(await files.saveToBrowser(path));
      if (created.path !== path)
        throw Error("EffectCraft could not initialize this project.");
    } else {
      const metadata = await page.execute("file.open", { path });
      try {
        checkOpen(metadata, path);
      } catch (error) {
        if (!(error instanceof NeedsCompatibleEditor)) throw error;
        reason = error.message;
      }
      if (!reason) reason = await checkRepresentation(page, bytes);
    }
    const doc = await current(page);
    if (command ? doc.path !== null : doc.path !== path || doc.dirty)
      throw Error("EffectCraft could not load the source cleanly.");
    link = {
      imported: !!command,
      reason,
      path,
      token: doc.token,
      dirty: false,
      saving: false,
    };
  } catch (e) {
    files.removeStored(path);
    throw e;
  }
}

export async function saveProject(page: CraftPage) {
  const source = link;
  if (
    protectedView ||
    !source ||
    source.reason ||
    source.imported ||
    source.saving
  )
    throw Error("No linked project to save.");
  source.saving = true;
  try {
    const before = await current(page);
    if (protectedView || source !== link || before.path !== source.path)
      throw Error("Refusing to save a different project.");
    // Omit the path so even a project switch during save cannot redirect
    // another document's contents to the source.
    const result = saved.parse(await files.saveToBrowser());
    if (protectedView || source !== link || result.path !== source.path)
      throw Error("EffectCraft saved another project.");
    const bytes = files.readFile(source.path);
    if (!bytes || bytes.length !== result.bytes)
      throw Error("Incomplete EffectCraft save.");
    const name = source.path.slice(1);
    checkSource(name, bytes);
    source.token = before.token;
    source.dirty = false;
    emit("save", { name, bytes: bytes.slice().buffer });
    emit("dirty", { dirty: false });
  } finally {
    source.saving = false;
  }
}
