import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import type { FileAction } from "../craft-kit/menu.ts";

type Tool = Pick<
  FileAction,
  | "id"
  | "label"
  | "icon"
  | "menu"
  | "placement"
  | "presentation"
  | "separator"
  | "menuIcon"
  | "shortcut"
> & {
  command: string;
  edits?: boolean;
};

const setup = "Drawing setup";
const plot = "Plot and publish";
export const drawingTools: readonly Tool[] = [
  {
    id: "undo",
    label: "Undo",
    placement: "toolbar",
    icon: "undo",
    presentation: "icon",
    shortcut: "⌘Z",
    command: "u",
    edits: true,
  },
  {
    id: "redo",
    label: "Redo",
    placement: "toolbar",
    icon: "redo",
    presentation: "icon",
    shortcut: "⇧⌘Z",
    command: "redo",
    edits: true,
  },
  {
    id: "layers",
    label: "Layers",
    placement: "toolbar",
    icon: "layers",
    separator: true,
    command: "ui.panel.layers",
  },
  {
    id: "properties",
    label: "Properties",
    placement: "toolbar",
    icon: "slidersHorizontal",
    command: "ui.panel.properties",
  },
  {
    id: "measure",
    label: "Measure",
    placement: "toolbar",
    icon: "ruler",
    command: "dist",
  },
  {
    id: "modeling",
    label: "Modeling",
    menu: setup,
    menuIcon: "draftingCompass",
    icon: "box",
    command: "Modeling",
    edits: true,
  },
  {
    id: "layer-states",
    label: "Layer states",
    menu: setup,
    icon: "layers2",
    command: "ui.dialog.layers",
  },
  {
    id: "references",
    label: "External references",
    menu: setup,
    icon: "fileSymlink",
    command: "xref",
  },
  {
    id: "styles",
    label: "Text styles",
    menu: setup,
    icon: "type",
    command: "style",
  },
  {
    id: "dimstyles",
    label: "Dimension styles",
    menu: setup,
    icon: "scaling",
    command: "dimstyle",
  },
  {
    id: "units",
    label: "Drawing units…",
    menu: setup,
    icon: "proportions",
    command: "units",
  },
  {
    id: "plot",
    label: "Plot to file…",
    menu: plot,
    menuIcon: "scrollText",
    icon: "fileOutput",
    command: "plot",
  },
  {
    id: "publish",
    label: "Batch publish…",
    menu: plot,
    icon: "files",
    command: "publish",
  },
  {
    id: "books",
    label: "Sheet books to PDF…",
    menu: plot,
    icon: "book",
    command: "pdfbook",
  },
  {
    id: "page-setup",
    label: "Page setup…",
    menu: plot,
    icon: "fileCog",
    command: "pagesetup",
  },
  {
    id: "find",
    label: "Find and replace",
    icon: "find",
    command: "ui.dialog.find",
  },
  {
    id: "options",
    label: "Drawing settings…",
    icon: "settings2",
    command: "options",
  },
  {
    id: "all-commands",
    label: "All commands",
    icon: "command",
    command: "All commands",
  },
  {
    id: "commands",
    label: "Command reference…",
    icon: "book",
    command: "ui.dialog.commands",
  },
];

// Interactive menu dispatch runs CadApp::start (null params). execute with
// {} would query OPTIONS and silently bypass several managers and prompts.
export async function invokeTool(
  page: CraftPage,
  command: string,
  name: string,
) {
  if (
    command === "Modeling" ||
    command === "All commands" ||
    command === "Drawing version"
  )
    return page.request("ui.workspace", { group: command });
  if (command === "pdfbook") {
    // PDFBOOK returns data instead of delivering a file on an unsaved drawing.
    const path = name.replace(/\.(dxf|dwg)$/i, ".pdf");
    return page.execute("pdfbook", { path });
  }
  if (command === "u" || command === "redo") return page.execute(command, {});
  return page.request("ui.menu.invoke", { command });
}

/** Only the visible inspector and active DIST operation are pressed. */
export function activeDrawingTools(state: {
  ui: { showPalettes?: boolean; webPalette?: string | null };
  measuring?: boolean;
}) {
  const panel = state.ui.showPalettes ? state.ui.webPalette : undefined;
  const ids: string[] = [];
  if (panel === "layers" || panel === "properties") ids.push(panel);
  if (state.measuring) ids.push("measure");
  return ids;
}
