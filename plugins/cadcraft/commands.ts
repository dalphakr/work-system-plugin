import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import type { FileAction } from "../craft-kit/menu.ts";

type Tool = Pick<FileAction, "id" | "label" | "icon" | "menu" | "placement"> & {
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
    command: "u",
    edits: true,
  },
  {
    id: "redo",
    label: "Redo",
    placement: "toolbar",
    icon: "redo",
    command: "redo",
    edits: true,
  },
  {
    id: "layers",
    label: "Layers",
    placement: "toolbar",
    icon: "table",
    command: "ui.panel.layers",
  },
  {
    id: "properties",
    label: "Properties",
    placement: "toolbar",
    icon: "settings",
    command: "ui.panel.properties",
  },
  {
    id: "measure",
    label: "Measure",
    placement: "toolbar",
    icon: "pen",
    command: "dist",
  },
  {
    id: "modeling",
    label: "Modeling",
    menu: setup,
    command: "Modeling",
    edits: true,
  },
  {
    id: "layer-states",
    label: "Layer states",
    menu: setup,
    command: "ui.dialog.layers",
  },
  {
    id: "references",
    label: "External references",
    menu: setup,
    command: "xref",
  },
  { id: "styles", label: "Text styles", menu: setup, command: "style" },
  {
    id: "dimstyles",
    label: "Dimension styles",
    menu: setup,
    command: "dimstyle",
  },
  { id: "units", label: "Drawing units…", menu: setup, command: "units" },
  { id: "plot", label: "Plot to file…", menu: plot, command: "plot" },
  { id: "publish", label: "Batch publish…", menu: plot, command: "publish" },
  { id: "books", label: "Sheet books to PDF…", menu: plot, command: "pdfbook" },
  { id: "page-setup", label: "Page setup…", menu: plot, command: "pagesetup" },
  {
    id: "find",
    label: "Find and replace",
    icon: "find",
    command: "ui.dialog.find",
  },
  {
    id: "options",
    label: "Drawing settings…",
    icon: "settings",
    command: "options",
  },
  {
    id: "all-commands",
    label: "All commands",
    icon: "format",
    command: "All commands",
  },
  {
    id: "commands",
    label: "Command reference…",
    icon: "find",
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
    const path = name.replace(/\.dxf$/i, ".pdf");
    return page.execute("pdfbook", { path });
  }
  if (command === "u" || command === "redo") return page.execute(command, {});
  return page.request("ui.menu.invoke", { command });
}
