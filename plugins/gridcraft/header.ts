import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import type { FileAction } from "../craft-kit/menu.ts";
import { checkDocument } from "./gridcraft.ts";

type Item = {
  id: string;
  label: string;
  placement?: "toolbar";
  menu?: "Insert" | "Format" | "Data";
  icon?: FileAction["icon"];
};

const menu = (
  menu: Item["menu"],
  entries: [string, string, Item["icon"]?][],
): Item[] =>
  entries.map(([id, label, icon]) => ({
    id,
    label,
    placement: "toolbar",
    menu,
    icon,
  }));

// Header order also determines the order in the narrow overflow menu.
const commands: Item[] = [
  { id: "undo", label: "Undo", icon: "undo", placement: "toolbar" },
  { id: "redo", label: "Redo", icon: "redo", placement: "toolbar" },
  ...menu("Insert", [
    ["row-above", "Row above", "plus"],
    ["row-below", "Row below"],
    ["column-left", "Column left"],
    ["column-right", "Column right"],
    ["chart", "Chart"],
    ["insert-project-picture", "Project picture…", "image"],
    ["link", "Link", "link"],
  ]),
  ...menu("Format", [
    ["bold", "Bold", "format"],
    ["italic", "Italic"],
    ["underline", "Underline"],
    ["strike", "Strikethrough"],
    ["text-color", "Text color"],
    ["fill-color", "Fill color"],
    ["borders", "Borders"],
    ["alignment", "Alignment"],
    ["conditional", "Conditional formatting…"],
    ["format-cells", "Format cells…"],
    ["clear-formats", "Clear formatting"],
  ]),
  ...menu("Data", [
    ["sort-asc", "Sort A to Z", "table"],
    ["sort-desc", "Sort Z to A"],
    ["filter", "Filter"],
    ["freeze", "Freeze panes"],
    ["validation", "Data validation…"],
    ["names", "Named ranges…"],
    ["recalculate", "Recalculate", "refresh"],
  ]),
  { id: "find", label: "Find and replace", icon: "find" },
  { id: "page-setup", label: "Page setup…", icon: "settings" },
  { id: "protect", label: "Protect sheet…" },
  { id: "tools", label: "Spreadsheet tools", icon: "settings" },
];

export function editingActions(
  page: CraftPage,
  writable: () => boolean,
  pending: boolean,
  run: (task: () => Promise<unknown>) => Promise<void>,
  picture?: () => Promise<void>,
): FileAction[] {
  if (!writable()) return [];
  return commands.flatMap((item) => {
    const choosePicture = item.id === "insert-project-picture";
    if (choosePicture && !picture) return [];
    return [
      {
        ...item,
        disabled: pending,
        run: () => {
          if (pending || !writable()) return;
          return run(async () => {
            if (choosePicture) return picture?.();
            const doc = await checkDocument(page);
            if (writable())
              await page.request("ui.workSystem", { doc, action: item.id });
          });
        },
      },
    ];
  });
}
