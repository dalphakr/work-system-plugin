import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { attachActions, detachActions } from "./actions.ts";
import { inspectFile, lastExport, outputName } from "./outputs.ts";
import { notice, screen } from "./screen.ts";

// In a browser host, WordCraft's File › Save As and File › Export buttons ask
// for a native save dialog, which the page can't open ("No file dialog can
// open"). While one of those pages is up, this panel runs the same commands
// the buttons would (file.saveAs with copy, file.exportPdf, file.exportPng)
// on the screen's document. Each makes a separate file through Work System's
// Save dialog. The screen's file and its unsaved state stay as they are.

type Format = {
  label: string;
  extension: string;
  command: string;
  params?: Record<string, unknown>;
};

/** File › Export's formats, in WordCraft's order and words. */
export const exportFormats: Format[] = [
  {
    label: "PDF document (*.pdf)",
    extension: "pdf",
    command: "file.exportPdf",
  },
  {
    label: "Word document (*.docx)",
    extension: "docx",
    command: "file.saveAs",
  },
  {
    label: "Word XML Document (*.xml)",
    extension: "xml",
    command: "file.saveAs",
    params: { format: "flatopc" },
  },
  {
    label: "Word 2003 XML Document (*.xml)",
    extension: "xml",
    command: "file.saveAs",
    params: { format: "wordml2003" },
  },
  {
    label: "OpenDocument Text (*.odt)",
    extension: "odt",
    command: "file.saveAs",
  },
  {
    label: "OpenDocument Text Template (*.ott)",
    extension: "ott",
    command: "file.saveAs",
  },
  {
    label: "Flat OpenDocument Text (*.fodt)",
    extension: "fodt",
    command: "file.saveAs",
  },
  {
    label: "Rich Text Format (*.rtf)",
    extension: "rtf",
    command: "file.saveAs",
  },
  { label: "Web page (*.html)", extension: "html", command: "file.saveAs" },
  { label: "Markdown (*.md)", extension: "md", command: "file.saveAs" },
  { label: "LaTeX (*.tex)", extension: "tex", command: "file.saveAs" },
  { label: "Plain text (*.txt)", extension: "txt", command: "file.saveAs" },
  { label: "Page image (*.png)", extension: "png", command: "file.exportPng" },
];

/** Formats Save As can keep the whole document in, as WordCraft's keeps_everything. */
const whole = new Set([
  "docx",
  "docm",
  "dotx",
  "dotm",
  "odt",
  "ott",
  "fodt",
  "rtf",
]);

function split(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0
    ? { stem: name.slice(0, dot), extension: name.slice(dot + 1).toLowerCase() }
    : { stem: name, extension: "" };
}

/** Save As's own format for the file: Word 97-2003 files become Word documents. */
export function copyFormat(name: string) {
  const { extension } = split(name);
  if (whole.has(extension)) return extension;
  return extension === "dot" ? "dotx" : "docx";
}

/** The separate file's name for a format, never the screen's own. */
export function copyName(opened: string, extension: string) {
  return outputName(`${split(opened).stem}.${extension}`, opened);
}

const layout = (value: unknown) => {
  const caret =
    value && typeof value === "object" && "caret" in value ? value.caret : null;
  const page =
    caret && typeof caret === "object" && "page" in caret ? caret.page : null;
  return typeof page === "number" ? page + 1 : 1;
};

async function run(page: CraftPage, format: Format, name: string) {
  const id = screen.id;
  const execute = (command: string, params: Record<string, unknown>) =>
    id === undefined
      ? page.execute(command, params)
      : page.request("engine.execute", { command, params, doc: id });
  const params: Record<string, unknown> = { path: name, ...format.params };
  if (format.command === "file.saveAs") params.copy = true;
  if (format.command === "file.exportPng")
    params.page = layout(await execute("document.layout", {}));
  const before = lastExport();
  await execute(format.command, params);
  const after = lastExport();
  return after === before ? undefined : after;
}

const template: Format = {
  label: "Word template (.dotx)",
  extension: "dotx",
  command: "file.saveAs",
};

let unregister: (() => void) | undefined;
let registration: object | undefined;

export function clearCopies() {
  detachActions();
  unregister?.();
  unregister = undefined;
  registration = undefined;
  panel?.remove();
  panel = undefined;
  shownFor = "";
}

export async function registerCopies(page: CraftPage, opened: string) {
  const doc = screen.id;
  if (doc === undefined) return;
  const token = {};
  registration = token;
  const current = () =>
    registration === token &&
    !screen.preview &&
    screen.page === page &&
    screen.name === opened &&
    screen.id === doc;
  let exporting = false;
  const make = async (format: Format) => {
    if (!current() || exporting) return;
    exporting = true;
    try {
      const id = screen.id;
      const { documents, dialogs } = await inspectFile(page);
      if (!current() || screen.id !== id) return;
      if (
        id === undefined ||
        screen.switching ||
        dialogs?.length ||
        !documents.some((doc) => doc.id === id && doc.active)
      ) {
        notice(
          "Return to the project document and close any dialog before exporting.",
        );
        return;
      }
      screen.active = id;
      const name = copyName(opened, format.extension);
      const saved = await run(page, format, name);
      if (saved === undefined && current())
        notice("Docs couldn't export this document.");
    } catch {
      if (current()) notice("Docs couldn't export this document.");
    } finally {
      exporting = false;
    }
  };
  const formats = [
    exportFormats[0],
    exportFormats.at(-1),
    exportFormats[1],
    template,
    ...exportFormats.slice(2, -1),
  ];
  const exports = formats
    .filter((entry): entry is Format => !!entry)
    .map(
      (format): FileAction => ({
        id: `export-${format.params?.format ?? format.extension}`,
        label:
          format.extension === "png"
            ? "PNG · current page (.png)"
            : format.extension === "pdf"
              ? "PDF (.pdf)"
              : format.label.replace("*.", "."),
        group: "export",
        icon: format.extension === "png" ? "image" : "download",
        run: () => make(format),
      }),
    );
  await attachActions(page, doc, (commands, legacy) => {
    if (current())
      unregister = setFileActions(
        "wordcraft",
        [...commands, ...exports],
        [...legacy, ...exports],
      );
  });
}

let panel: HTMLElement | undefined;
let shownFor = "";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  return item;
}

/** Shows the panel on File › Save As and File › Export, hides it elsewhere. */
export function showCopies(page: CraftPage, backstagePage: string | null) {
  const want =
    backstagePage === "saveAs" || backstagePage === "export"
      ? backstagePage
      : "";
  if (want === shownFor) return;
  shownFor = want;
  panel?.remove();
  panel = undefined;
  const opened = screen.name;
  if (!want || !opened || screen.preview) return;
  const stage = document.getElementById("craft-stage");
  if (!stage) return;
  const box = element("div");
  box.className = "wordcraft-copies";
  box.role = "region";
  box.ariaLabel = want === "saveAs" ? "Save a copy" : "Export a copy";
  const note = element(
    "p",
    "In Work System, these make a separate file. This file stays as it is.",
  );
  const row = element("div");
  const status = element("p");
  status.role = "status";
  const buttons: HTMLButtonElement[] = [];
  const busy = (value: boolean) => {
    for (const item of buttons) item.disabled = value;
  };
  const make = async (format: Format, name: string) => {
    if (typeof globalThis.window?.workSystemCraft?.exportFile !== "function") {
      status.textContent =
        "This Work System version can't save separate files.";
      return;
    }
    busy(true);
    status.textContent = `Saving ${name}…`;
    try {
      const saved = await run(page, format, name);
      status.textContent =
        saved === true
          ? `Saved ${name} as a separate file.`
          : saved === false
            ? "Canceled."
            : `Docs couldn't save ${name}.`;
    } catch (error) {
      status.textContent =
        error instanceof Error && error.message
          ? `Docs couldn't save ${name}: ${error.message}`
          : `Docs couldn't save ${name}.`;
    } finally {
      busy(false);
    }
  };
  if (want === "saveAs") {
    const extension = copyFormat(opened);
    const copy = element("button", `Save a copy (.${extension})`);
    copy.type = "button";
    copy.onclick = () =>
      void make(
        { label: "", extension, command: "file.saveAs" },
        copyName(opened, extension),
      );
    const template = element(
      "button",
      "Save a copy as a Word template (.dotx)",
    );
    template.type = "button";
    template.onclick = () =>
      void make(
        { label: "", extension: "dotx", command: "file.saveAs" },
        copyName(opened, "dotx"),
      );
    buttons.push(copy, template);
    row.append(copy, template);
  } else {
    const select = element("select");
    select.ariaLabel = "Format";
    for (const [index, format] of exportFormats.entries())
      select.add(new Option(format.label, String(index)));
    const go = element("button", "Export…");
    go.type = "button";
    go.onclick = () => {
      const format = exportFormats[Number(select.value)];
      if (format) void make(format, copyName(opened, format.extension));
    };
    buttons.push(go);
    row.append(select, go);
  }
  box.append(note, row, status);
  stage.append(box);
  panel = box;
}
