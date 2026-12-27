import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { syncEditingTools, workspaceMenu } from "./actions.ts";
import { capturePrint } from "./print.ts";
import { forgetRemovedFonts } from "./project-files.ts";
import { notice, screen } from "./screen.ts";

// What WordCraft's page host posts as wordcraft:save, and where each goes:
// - The screen's own save (the kit asked, or Save in the File tab or the Quick
//   Access Toolbar): the file's name, saveAs false. It reaches the kit.
// - Save As: saveAs true. The document becomes that file in WordCraft. It
//   reaches the kit, which has the host make a separate file; the screen then
//   points WordCraft back at the screen's file. Never the screen's file.
// - Exports and copies (PDF, page PNG, Markdown, text, HTML, another Word or
//   OpenDocument copy): another name, saveAs false. The screen hands them to
//   the host as separate files (exportFile), one Save dialog at a time.
// - A document made or opened in WordCraft (File › New, Open): its saves are
//   separate files too. Once saved, it closes in this tab.

const posted = z
  .object({
    name: z.string().min(1),
    saveAs: z.boolean().optional(),
    bytes: z.instanceof(ArrayBuffer),
  })
  .passthrough();
const dirtyMessage = z.object({ dirty: z.boolean() });
const inspected = z.object({
  workspaceMenu: workspaceMenu.optional().catch(undefined),
  dialogs: z.array(z.unknown()).catch([]),
  documents: z
    .array(
      z.object({
        id: z.number().int(),
        active: z.boolean().catch(false),
        dirty: z.boolean().catch(false),
        path: z.string().nullish(),
      }),
    )
    .catch([]),
  ui: z
    .object({
      backstage: z.boolean().catch(false),
      backstagePage: z.string().nullish().catch(null),
      ribbonCollapsed: z.boolean().optional(),
    })
    .catch({ backstage: false, backstagePage: null }),
});

export type SaveKind = "requested" | "own" | "saveAs" | "separate";

/** Where a WordCraft save goes (see above). */
export function saveKind(
  save: { name: string; saveAs?: boolean },
  at: { opened?: string; requested?: string; other: boolean },
): SaveKind {
  if (at.requested !== undefined && save.name === at.requested)
    return "requested";
  if (at.other || !at.opened) return at.opened ? "separate" : "own";
  if (save.saveAs) return "saveAs";
  return save.name === at.opened ? "own" : "separate";
}

/** A separate file's name, never the screen's own. */
export function outputName(name: string, opened?: string) {
  const leaf = name.split(/[\\/]/).pop()?.trim() || "Document.docx";
  if (!opened || leaf.toLowerCase() !== opened.toLowerCase()) return leaf;
  const dot = leaf.lastIndexOf(".");
  return dot > 0
    ? `${leaf.slice(0, dot)} copy${leaf.slice(dot)}`
    : `${leaf} copy`;
}

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function fileNameOf(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

let exports: Promise<boolean | undefined> = Promise.resolve(undefined);

/**
 * Has the host make a separate file, after any earlier one: true once made,
 * false when the member canceled, undefined when it failed.
 */
function exportLater(name: string, bytes: ArrayBuffer, done?: () => void) {
  exports = exports.then(async (): Promise<boolean | undefined> => {
    const workspace = globalThis.window?.workSystemCraft;
    if (typeof workspace?.exportFile !== "function") {
      console.warn(`This host can't save ${name} as a separate file.`);
      return undefined;
    }
    try {
      const made = await workspace.exportFile(name, bytes);
      if (made) done?.();
      return made;
    } catch {
      notice(`Docs couldn't save ${name} as a separate file.`);
      return undefined;
    }
  });
  return exports;
}

/** The latest separate file's outcome, once the host has it. */
export function lastExport() {
  return exports;
}

export async function inspectFile(page: CraftPage) {
  return inspected.parse(await page.uiInspect({}));
}

/**
 * After a Save As under another name, WordCraft calls the document by it. The
 * screen still shows its own file: rename it back so Save keeps the file's
 * name. A Save As in another format keeps its name until the screen's next
 * save, which goes back to the file (wordcraft.save).
 */
async function pointBack(page: CraftPage, id: number, name: string) {
  for (let i = 0; i < 20; i++) {
    const doc = (await inspectFile(page)).documents.find(
      (item) => item.id === id,
    );
    const path = doc?.path ? fileNameOf(doc.path) : undefined;
    if (!doc || path === name) return;
    if (path && extensionOf(path) === extensionOf(name)) {
      await page.request("engine.execute", {
        command: "file.rename",
        params: { name },
        doc: id,
      });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A document saved as a separate file closes here; the screen's file stays. */
async function closeSaved(page: CraftPage, id: number, name: string) {
  if (id === screen.id) return;
  const docs = (await inspectFile(page)).documents;
  if (!docs.some((doc) => doc.id === id)) return;
  await page.execute("file.closeDocument", { id, force: true });
  if (screen.id !== undefined)
    await page.execute("view.switchWindows", { id: screen.id });
  notice(`${name} was saved as a separate file and closed in this tab.`);
}

// Read the engine's initial projection without advancing its save state.
// copy=true keeps the name, dirty flag and stamps. The matching synchronous
// page event is private to this request and never reaches the output picker.
let projection: { path: string; bytes?: Uint8Array } | undefined;
let serial = 0;
export async function initialWordBytes(
  page: CraftPage,
  doc: number,
  name: string,
) {
  if (projection) throw new Error("Docs is still opening a document.");
  let path: string;
  do {
    path = `docs-snapshot-${++serial}.${extensionOf(name)}`;
  } while (path === name);
  const pending: { path: string; bytes?: Uint8Array } = { path };
  projection = pending;
  try {
    const receipt = z
      .object({ downloaded: z.literal(path), bytes: z.number() })
      .parse(
        await page.request("engine.execute", {
          command: "file.saveAs",
          doc,
          params: { path, copy: true },
        }),
      );
    if (!pending.bytes || receipt.bytes !== pending.bytes.length)
      throw new Error("Docs couldn't verify the original document.");
    return pending.bytes;
  } finally {
    projection = undefined;
  }
}

// A local recovery image for the editor if its internal window closes.
// It never replaces the source snapshot used to authorize linked writes.
let lastBytes: ArrayBuffer | undefined;
let forwarded: boolean | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let checking = Promise.resolve();
let toldAboutDocuments = false;
const ours = new WeakSet<Event>();
let onReopen: ((page: CraftPage, name: string) => Promise<void>) | undefined;
let onBackstage: (page: CraftPage, backstagePage: string | null) => void =
  () => {};

/**
 * Keeps the kit's view of the screen's file true when WordCraft shows another
 * document (its dirty message is about the document it shows), and reopens
 * the file if the member closed it in the File tab.
 */
async function check(canvas: EventTarget) {
  const { page, id, name } = screen;
  if (screen.preview || !page || id === undefined || !name) return;
  const { documents: docs, ui, workspaceMenu: menu } = await inspectFile(page);
  if (screen.preview || screen.page !== page || id !== screen.id) return;
  screen.active = docs.find((doc) => doc.active)?.id;
  syncEditingTools(page, id, ui.ribbonCollapsed, menu);
  onBackstage(page, ui.backstage ? (ui.backstagePage ?? null) : null);
  const own = docs.find((doc) => doc.id === id);
  if (!own) {
    await reopen(page, name, docs);
    return;
  }
  if (docs.length > 1 && !toldAboutDocuments) {
    toldAboutDocuments = true;
    notice(
      "Documents you make or open in Docs stay in this tab until you save them. Saving one makes a separate file.",
    );
  }
  if (forwarded !== own.dirty) {
    const event = new CustomEvent("wordcraft:dirty", {
      detail: { dirty: own.dirty },
    });
    ours.add(event);
    forwarded = own.dirty;
    canvas.dispatchEvent(event);
  }
  // Remove Added Font is a command of its own, after a click like this one.
  if (!screen.preview) await forgetRemovedFonts(page).catch(() => {});
}

async function reopen(
  page: CraftPage,
  name: string,
  before: z.output<typeof inspected>["documents"],
) {
  const bytes = lastBytes ?? screen.bytes;
  if (bytes === undefined) return;
  const data =
    typeof bytes === "string" ? bytes : await toBase64(new Uint8Array(bytes));
  const opened = z
    .object({ id: z.number().int() })
    .parse(await page.execute("file.open", { path: name, data }));
  screen.id = opened.id;
  screen.active = opened.id;
  // Closing the last document leaves a new blank one, which goes too.
  for (const doc of before)
    if (!doc.path && !doc.dirty)
      await page
        .execute("file.closeDocument", { id: doc.id, force: true })
        .catch(() => {});
  await page.execute("ui.backstage", { value: false });
  if (screen.page === page && screen.id === opened.id && !screen.preview)
    await onReopen?.(page, name);
  notice(`${name} stays open in this tab. Close the tab to close it.`);
}

async function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Sorts WordCraft's saves and checks its dirty messages before the kit hears
 * them. Call before the kit starts, so these listeners run first.
 */
export function watchEngine(
  canvas: EventTarget | null,
  backstage?: (page: CraftPage, backstagePage: string | null) => void,
  reopened?: (page: CraftPage, name: string) => Promise<void>,
) {
  if (!canvas) return;
  if (backstage) onBackstage = backstage;
  if (reopened) onReopen = reopened;
  const later = (delay: number) => {
    if (screen.preview) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      checking = checking.then(() => check(canvas)).catch(() => {});
    }, delay);
  };
  canvas.addEventListener(
    "wordcraft:dirty",
    (event) => {
      if (ours.has(event) || !(event instanceof CustomEvent)) return;
      // WordCraft reports the document it shows. While that is another one,
      // the check below tells the kit about the screen's file instead.
      const other =
        screen.switching ||
        (screen.active !== undefined &&
          screen.id !== undefined &&
          screen.active !== screen.id);
      if (other) {
        event.stopImmediatePropagation();
        later(60);
        return;
      }
      const message = dirtyMessage.safeParse(event.detail);
      if (message.success) forwarded = message.data.dirty;
      later(60);
    },
    true,
  );
  canvas.addEventListener(
    "wordcraft:save",
    (event) => {
      if (ours.has(event) || !(event instanceof CustomEvent)) return;
      if (screen.preview) event.stopImmediatePropagation();
      const save = posted.safeParse(event.detail);
      if (!save.success) return;
      if (
        projection &&
        !save.data.saveAs &&
        save.data.name === projection.path
      ) {
        event.stopImmediatePropagation();
        projection.bytes = new Uint8Array(save.data.bytes);
        return;
      }
      if (!save.data.saveAs && capturePrint(save.data.name, save.data.bytes)) {
        event.stopImmediatePropagation();
        return;
      }
      if (screen.preview) return;
      const { page, name: opened, id } = screen;
      const other =
        screen.active !== undefined && id !== undefined && screen.active !== id;
      const kind = saveKind(save.data, {
        opened,
        requested: screen.requested,
        other,
      });
      const pass = (detail: Record<string, unknown>) => {
        event.stopImmediatePropagation();
        const next = new CustomEvent("wordcraft:save", { detail });
        ours.add(next);
        canvas.dispatchEvent(next);
      };
      if (kind === "requested" || kind === "own") {
        if (opened) lastBytes = save.data.bytes;
        if (kind === "requested" && save.data.saveAs && opened)
          pass({ ...save.data, name: opened, saveAs: false });
        return;
      }
      if (kind === "saveAs") {
        if (page && id !== undefined && opened && save.data.name !== opened)
          void pointBack(page, id, opened).catch(() => {});
        if (opened && save.data.name.toLowerCase() === opened.toLowerCase())
          pass({ ...save.data, name: outputName(save.data.name, opened) });
        return;
      }
      event.stopImmediatePropagation();
      const name = outputName(save.data.name, opened);
      const from = other ? screen.active : undefined;
      void exportLater(
        name,
        save.data.bytes,
        page && from !== undefined
          ? () => void closeSaved(page, from, name).catch(() => {})
          : undefined,
      );
    },
    true,
  );
  for (const type of ["pointerup", "keyup"])
    addEventListener(type, () => later(250), true);
}

/** The screen opened its file: start over. */
export function opened() {
  lastBytes = undefined;
  forwarded = false;
}
