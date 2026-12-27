import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import type { FileAction } from "../craft-kit/menu.ts";
import { displayDiagnostic } from "./artwork-container.ts";

// Menu entries come from VectorCraft, including the loaded fonts, saved views,
// available effects, libraries and the current selection's enabled states.
const entry = z.object({
  path: z.array(z.string()).min(1),
  label: z.string(),
  command: z.string().nullable(),
  params: z.unknown(),
  enabled: z.boolean(),
  shortcut: z.string(),
});
type Entry = z.infer<typeof entry>;
const stamp = z.object({ uid: z.number(), revision: z.number() });
const catalog = z.array(entry);
type Choice = {
  title: string;
  detail?: string;
  shortcut?: string;
  disabled?: boolean;
  select: () => Promise<void>;
};

export function chooseList(
  title: string,
  choices: Choice[],
  failed: (e: unknown) => void,
) {
  const modal = document.createElement("dialog");
  modal.className = "vc-commands";
  modal.setAttribute("aria-labelledby", "vc-command-title");
  const heading = document.createElement("h2");
  heading.textContent = title;
  heading.id = "vc-command-title";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.addEventListener("click", () => modal.close());
  const filter = document.createElement("input");
  filter.type = "search";
  filter.placeholder =
    title === "Artboards" ? "Find an artboard" : "Find a command";
  filter.setAttribute("aria-label", `Filter ${title}`);
  const list = document.createElement("section");
  list.setAttribute("aria-label", title);
  const draw = () => {
    const query = filter.value.trim().toLowerCase();
    let section = "";
    list.replaceChildren();
    for (const choice of choices) {
      const detail = choice.detail ?? "";
      if (query && !`${detail} ${choice.title}`.toLowerCase().includes(query))
        continue;
      if (section !== detail) {
        section = detail;
        if (detail) {
          const group = document.createElement("h3");
          group.textContent = detail;
          list.append(group);
        }
      }
      const item = document.createElement("button");
      item.type = "button";
      item.disabled = !!choice.disabled;
      const text = document.createElement("span");
      text.textContent = choice.title;
      item.append(text);
      if (choice.shortcut) {
        const key = document.createElement("kbd");
        key.textContent = choice.shortcut;
        item.append(key);
      }
      item.addEventListener("click", () => {
        modal.close();
        void choice.select().catch(failed);
      });
      list.append(item);
    }
    if (!list.childElementCount) list.textContent = "No matching commands.";
    list.scrollTop = 0;
  };
  // Keep editing keys and the clipboard inside this filter. In particular
  // Delete must not reach the selected object on the canvas behind it.
  for (const event of ["keydown", "keyup", "keypress", "copy", "cut", "paste"])
    modal.addEventListener(event, (e) => e.stopPropagation());
  filter.addEventListener("input", draw);
  modal.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && event.target === filter) {
      event.preventDefault();
      list.querySelector<HTMLButtonElement>("button:enabled")?.click();
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [
      ...list.querySelectorAll<HTMLButtonElement>("button:enabled"),
    ];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowUp" && index <= 0) filter.focus();
    else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
  });
  modal.append(heading, close, filter, list);
  modal.addEventListener("close", () => modal.remove(), { once: true });
  document.body.append(modal);
  draw();
  modal.showModal();
  filter.focus();
  return modal;
}

type Target = {
  title: string;
  command?: string;
  folder?: string;
  panel?: string;
  effect?: string;
};
type Section = {
  root: string;
  menu: string;
  icon: FileAction["icon"];
  items: Target[];
};
const item = (title: string, command: string) => ({ title, command });
const folder = (title: string, path = title) => ({ title, folder: path });
const panel = (title: string, id: string) => ({ title, panel: id });
export const sections: Section[] = [
  {
    root: "Object",
    menu: "Object",
    icon: "pen",
    items: [
      folder("Transform"),
      folder("Arrange"),
      item("Group", "object.group"),
      item("Ungroup", "object.ungroup"),
      folder("Lock"),
      folder("Hide"),
      item("Expand…", "ui.expandDialog"),
      folder("Blend"),
      folder("Clipping mask", "Clipping Mask"),
      folder("Compound path", "Compound Path"),
    ],
  },
  {
    root: "Type",
    menu: "Type",
    icon: "text",
    items: [
      folder("Font"),
      folder("Size"),
      panel("Glyphs", "glyphs"),
      folder("Change case", "Change Case"),
      item("Create outlines", "type.createOutlines"),
      item("Find font…", "type.findFont"),
    ],
  },
  {
    root: "Select",
    menu: "Select",
    icon: "pencil",
    items: [
      item("All", "select.all"),
      item("Deselect", "select.none"),
      item("Inverse", "select.inverse"),
      item("Same fill color", "select.same.fillColor"),
      item("Same stroke color", "select.same.strokeColor"),
    ],
  },
  {
    root: "Effect",
    menu: "Effect",
    icon: "format",
    items: [
      { title: "Drop shadow…", effect: "stylize.dropShadow" },
      folder("Blur"),
      folder("Distort and transform", "Distort & Transform"),
      folder("Stylize"),
      { title: "Rasterize…", effect: "rasterize" },
    ],
  },
  {
    root: "View",
    menu: "View",
    icon: "zoomIn",
    items: [
      item("Outline", "view.outline"),
      item("Zoom in", "view.zoomIn"),
      item("Zoom out", "view.zoomOut"),
      item("Fit artboard in window", "view.fitArtboard"),
      item("Fit all", "view.fitAll"),
      item("Rulers", "view.rulers"),
      item("Smart guides", "view.smartGuides"),
      item("Grid", "view.grid"),
    ],
  },
  {
    root: "Window",
    menu: "Panels",
    icon: "settings",
    items: [
      panel("Swatches", "swatches"),
      panel("Brushes", "brushes"),
      panel("Symbols", "symbols"),
      panel("Graphic styles", "graphicStyles"),
      panel("Gradient", "gradient"),
      panel("Transparency", "transparency"),
      panel("Character", "character"),
      panel("Paragraph", "paragraph"),
      panel("History", "history"),
      panel("Properties", "properties"),
      panel("Layers", "layers"),
      panel("Artboards", "artboards"),
      panel("Align", "align"),
      panel("Pathfinder", "pathfinder"),
      panel("Links", "links"),
    ],
  },
  {
    root: "Edit",
    menu: "Edit",
    icon: "pencil",
    items: [
      item("Undo", "edit.undo"),
      item("Redo", "edit.redo"),
      item("Cut", "edit.cut"),
      item("Copy", "edit.copy"),
      item("Paste", "edit.paste"),
      item("Find and replace…", "edit.findReplace"),
      folder("Edit colors", "Edit Colors"),
      item("Keyboard shortcuts…", "edit.keyboardShortcuts"),
    ],
  },
  {
    root: "File",
    menu: "Document",
    icon: "file",
    items: [
      item("Place…", "file.place"),
      item("File info…", "file.info"),
      folder("Document color mode", "Document Color Mode"),
      folder("Use profile defaults", "Use Profile Defaults"),
    ],
  },
  {
    root: "Help",
    menu: "Help",
    icon: "find",
    items: [
      item("Search commands…", "help.commandPalette"),
      item("Vector help…", "help.discover"),
    ],
  },
];

export function matchesMenu(row: Entry, root: string, target?: Target) {
  if (row.path[0] !== root || !row.command) return false;
  if (!target) return true;
  if (target.folder) return row.path[1] === target.folder;
  if (target.command) return row.command === target.command;
  const params = z
    .object({ panel: z.string().optional(), effect: z.string().optional() })
    .safeParse(row.params);
  if (!params.success) return false;
  return (
    (row.command === "window.panel" &&
      !!target.panel &&
      params.data.panel === target.panel) ||
    (row.command === "effect.dialog" &&
      !!target.effect &&
      params.data.effect === target.effect)
  );
}

export function editorMenu(
  page: CraftPage,
  workspace: CraftWorkspace,
  uid: number,
  available: () => boolean,
) {
  let modal: HTMLDialogElement | undefined;
  let pending = false;
  const report = (error: unknown) => {
    if (available())
      workspace.notice(
        error instanceof Error && error.name === "Error"
          ? displayDiagnostic(error.message)
          : "Vector couldn’t run that command.",
      );
  };
  const stillCurrent = async () => {
    const doc = stamp.parse(await page.docInspect({ limit: 0 }));
    if (!available() || doc.uid !== uid)
      throw Error("Return to the linked drawing first.");
    return doc;
  };
  async function command(root: string, target?: Target) {
    const doc = await stillCurrent();
    const entries = catalog.parse(await page.request("ui.menu.list", {}));
    if (!available()) return;
    const rows = entries.filter((row) => matchesMenu(row, root, target));
    const first = rows[0];
    if (!first)
      throw Error("This command is unavailable for the current drawing.");
    const choose = async (row: Entry) => {
      if (!available()) return;
      if (!row.enabled)
        throw Error("This command is unavailable for the current selection.");
      // Rust checks the entire live menu row and revision once more before
      // invoking the native click path. Only this screen sees menu parameters.
      await page.request("ui.workSystem.choose", { ...doc, ...row });
      if (available()) document.getElementById("vectorcraft_canvas")?.focus();
    };
    if (target && !target.folder) return choose(first);
    modal = chooseList(
      target?.title ?? (root === "Window" ? "Panels" : root),
      rows.map((row) => ({
        title:
          row.command === "file.saveCopy"
            ? "Save a formatted copy…"
            : row.label,
        detail: row.path.slice(target?.folder ? 2 : 1).join(" › "),
        disabled: !row.enabled,
        shortcut: row.shortcut,
        select: () => choose(row),
      })),
      report,
    );
  }
  function action(
    id: string,
    label: string,
    icon: FileAction["icon"],
    run: () => Promise<unknown>,
    menu?: string,
  ): FileAction {
    return {
      id,
      label,
      icon,
      menu,
      run: async () => {
        if (!available() || modal?.open || pending) return;
        pending = true;
        try {
          await run();
        } catch (error) {
          report(error);
        } finally {
          pending = false;
        }
      },
    };
  }
  const commands: FileAction[] = [];
  for (const { root, menu, icon, items } of sections) {
    const id = root.toLowerCase();
    for (const [i, target] of items.entries())
      commands.push(
        action(
          `vc-${id}-${i}`,
          target.title,
          icon,
          () => command(root, target),
          menu,
        ),
      );
    commands.push(
      action(
        `vc-${id}-all`,
        `All ${menu === "Panels" ? "panel" : menu.toLowerCase()} commands…`,
        icon,
        () => command(root),
        menu,
      ),
    );
  }
  async function direct(name: string, params: Record<string, unknown> = {}) {
    await stillCurrent();
    await page.execute(name, params);
  }
  commands.push(
    action(
      "vc-artboard-options",
      "Artboard options…",
      "settings",
      () => direct("tool.options", { tool: "artboard" }),
      "Object",
    ),
    action(
      "vc-all-tools",
      "Edit toolbar…",
      "settings",
      () => direct("window.editToolbar"),
      "Panels",
    ),
    action(
      "vc-status",
      "Toggle status bar",
      "settings",
      async () => {
        await stillCurrent();
        await page.request("ui.workSystem.statusBar", {});
      },
      "View",
    ),
    action("vc-setup", "Document setup…", "file", () =>
      command("File", item("Document setup", "file.documentSetup")),
    ),
    action("vc-preferences", "Preferences…", "settings", () =>
      command("Edit", item("Preferences", "edit.preferences")),
    ),
  );
  return {
    commands,
    busy: () => !!modal?.open || pending,
    close() {
      modal?.close();
    },
  };
}

// Keep the host command payload bounded even for documents with thousands of
// artboards. Only the plugin picker sees the complete names.
export type Boards = { names: string[]; current: number };
export function boardActions(
  { names, current }: Boards,
  go: (index: number | string) => Promise<void>,
  show: () => void,
): FileAction[] {
  if (!names.length) return [];
  const label = (s: string, n: number) =>
    s
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .trim()
      .slice(0, n)
      .replace(/[\uD800-\uDBFF]$/u, "");
  const title = label(names[current] ?? "", 15) || "Artboard";
  const menu = label(`${title} ${current + 1}/${names.length}`, 32);
  const picker = {
    menu: "Artboards",
    name: label(names[current] ?? "", 32) || "Artboard",
    current: current + 1,
    total: names.length,
  };
  const action = (
    id: string,
    text: string,
    index: number | "previous" | "next",
    disabled = false,
  ): FileAction => ({
    id: `vc-board-${id}`,
    menu,
    placement: "toolbar",
    navigation: typeof index === "number" ? picker : index,
    label: text,
    disabled,
    ...(typeof index === "number" && { checked: index === current }),
    run: () => go(index),
  });
  const items = [
    action("previous", "Previous artboard", "previous", current === 0),
  ];
  if (names.length > 32)
    items.push({
      id: "vc-boards",
      label: "Choose artboard…",
      menu,
      navigation: picker,
      run: show,
    });
  else
    for (const [i, name] of names.entries())
      items.push(
        action(String(i), `${i + 1} ${label(name, 60) || "Artboard"}`, i),
      );
  items.push(
    action("next", "Next artboard", "next", current === names.length - 1),
  );
  return items;
}
