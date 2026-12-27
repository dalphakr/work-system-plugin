import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import type { FileAction } from "../craft-kit/menu.ts";
import { checkDocument } from "./gridcraft.ts";
import { menuItems, type SheetMenu } from "./sheet-menu.ts";

type Item = {
  id: string;
  label: string;
  placement?: "toolbar";
  menu?: "Insert" | "Format" | "Data";
  icon?: FileAction["icon"];
  separator?: boolean;
  menuIcon?: FileAction["icon"];
  shortcut?: string;
};

const menu = (
  menu: Item["menu"],
  entries: [
    string,
    string,
    Item["icon"]?,
    Pick<Item, "separator" | "menuIcon" | "shortcut">?,
  ][],
): Item[] =>
  entries.map(([id, label, icon, options]) => ({
    id,
    label,
    placement: "toolbar",
    menu,
    icon,
    ...options,
  }));

// Header order also determines the order in the narrow overflow menu.
const commands: Item[] = [
  { id: "undo", label: "Undo", icon: "undo", placement: "toolbar" },
  { id: "redo", label: "Redo", icon: "redo", placement: "toolbar" },
  ...menu("Insert", [
    [
      "row-above",
      "Row above",
      "betweenHorizontalStart",
      { separator: true, menuIcon: "plus" },
    ],
    ["row-below", "Row below", "betweenHorizontalEnd"],
    ["column-left", "Column left", "betweenVerticalStart"],
    ["column-right", "Column right", "betweenVerticalEnd"],
    ["chart", "Chart", "chartColumn", { separator: true }],
    ["insert-project-picture", "Project picture…", "imagePlus"],
    ["link", "Link", "link", { shortcut: "⌘K" }],
  ]),
  ...menu("Format", [
    ["bold", "Bold", "letterText"],
    ["italic", "Italic"],
    ["underline", "Underline"],
    ["strike", "Strikethrough"],
    ["text-color", "Text color", undefined, { separator: true }],
    ["fill-color", "Fill color"],
    ["borders", "Borders"],
    ["alignment", "Alignment"],
    ["conditional", "Conditional formatting…", undefined, { separator: true }],
    ["format-cells", "Format cells…"],
    ["clear-formats", "Clear formatting"],
  ]),
  ...menu("Data", [
    ["sort-asc", "Sort A to Z", "table2"],
    ["sort-desc", "Sort Z to A"],
    ["filter", "Filter"],
    ["freeze", "Freeze panes"],
    ["validation", "Data validation…", undefined, { separator: true }],
    ["names", "Named ranges…"],
    ["recalculate", "Recalculate", "refresh", { separator: true }],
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
  state?: SheetMenu,
  legacy = false,
): FileAction[] {
  if (!writable()) return [];
  const items: Omit<FileAction, "run">[] =
    state && !legacy ? menuItems(commands, state) : commands;
  return items.flatMap((item) => {
    const choosePicture = item.id === "insert-project-picture";
    if (choosePicture && !picture) return [];
    const disabled = pending || !!state?.busy || !!item.disabled;
    return [
      {
        ...item,
        disabled,
        run: () => {
          if (disabled || !writable()) return;
          return run(async () => {
            const doc = await checkDocument(page);
            if (!writable()) return;
            const target = state ? { target: state.target } : {};
            if (choosePicture) {
              if (state)
                await page.request("ui.workSystem", {
                  doc,
                  action: "check-picture",
                  ...target,
                });
              if (writable()) return picture?.();
              return;
            }
            await page.request("ui.workSystem", {
              doc,
              action: item.id,
              ...target,
            });
          });
        },
      },
    ];
  });
}
