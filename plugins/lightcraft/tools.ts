import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import {
  type Extension,
  exportFormats,
  exportImage,
  notice,
} from "./output.ts";
import { canvas } from "./page-events.ts";
import type { Recipe } from "./recipes.ts";
import type { Photo } from "./session.ts";

type Menu = {
  browse: FileAction[];
  edit: FileAction[];
  busy: boolean;
};
let current: Menu | undefined;
let unregister: (() => void) | undefined;
let protectedView = true;

export function setComparison(active: boolean) {
  const compare = current?.edit.find((action) => action.id === "lc-compare");
  if (!compare || Boolean(compare.checked) === active) return;
  compare.checked = active;
  updateMenu();
}

function closeInputs() {
  for (const box of document.querySelectorAll<HTMLDialogElement>(
    ".lightcraft-photos[open]",
  ))
    box.close();
}

export function resetView() {
  current = undefined;
  unregister?.();
  unregister = undefined;
  document.getElementById("lightcraft-pan")?.remove();
  closeInputs();
}

function updateMenu() {
  const menu = current;
  if (!menu) return;
  const actions = protectedView ? menu.browse : [...menu.browse, ...menu.edit];
  unregister = setFileActions(
    "lightcraft",
    actions.map((action) => ({
      ...action,
      disabled: menu.busy,
      async run() {
        if (
          current !== menu ||
          menu.busy ||
          (protectedView && menu.edit.includes(action)) ||
          document.querySelector(".lightcraft-photos[open]")
        )
          return;
        menu.busy = true;
        updateMenu();
        try {
          await action.run();
        } catch (error) {
          if (current === menu)
            notice(error instanceof Error ? error.message : String(error));
        } finally {
          menu.busy = false;
          if (current === menu) updateMenu();
        }
      },
    })),
  );
}

// Work System owns the action surface. These IDs never carry a file URI
// or an arbitrary command from the host into the native application.
export function editorActions(page: CraftPage): FileAction[] {
  const photos = (
    id: string,
    label: string,
    command: string,
    params: Record<string, unknown>,
    icon: FileAction["icon"],
  ): FileAction => ({
    id,
    label,
    icon,
    menu: "Photos",
    run: () => page.execute(command, params),
  });
  return [
    {
      id: "lc-undo",
      label: "Undo",
      icon: "undo",
      shortcut: "⌘Z",
      placement: "toolbar",
      run: () => page.execute("edit.undo"),
    },
    {
      id: "lc-redo",
      label: "Redo",
      icon: "redo",
      shortcut: "⇧⌘Z",
      placement: "toolbar",
      run: () => page.execute("edit.redo"),
    },
    {
      id: "lc-compare",
      label: "Before and after",
      icon: "squareSplitHorizontal",
      separator: true,
      placement: "toolbar",
      async run() {
        await page.execute("view.detail");
        await page.execute("view.beforeAfter");
      },
    },
    {
      ...photos("photo-grid", "Grid view", "view.photoGrid", {}, "grid2x2"),
      menuIcon: "images",
    },
    photos("photo-compare", "Compare view", "view.compare", {}, "columns2"),
    photos(
      "photo-survey",
      "Survey view",
      "view.survey",
      {},
      "galleryHorizontal",
    ),
    photos("photo-search", "Search photos", "view.focusSearch", {}, "find"),
    photos(
      "photo-sort",
      "Sort photos…",
      "workSystem.commands",
      { group: "sort" },
      "arrowDownAZ",
    ),
    photos(
      "photo-album",
      "Add to album…",
      "workSystem.commands",
      { group: "albums" },
      "folderPlus",
    ),
    photos(
      "photo-copy",
      "Create virtual copy",
      "photo.virtualCopy",
      {},
      "copy",
    ),
    photos(
      "photo-tools",
      "Photo tools…",
      "workSystem.commands",
      { group: "all" },
      "settings",
    ),
    {
      id: "lc-shortcuts",
      label: "Keyboard shortcuts",
      icon: "keyboard",
      run: () => page.execute("app.shortcuts"),
    },
  ];
}

function outputActions(
  page: CraftPage,
  reference: (() => void) | undefined,
  recipe: boolean,
  workspace: boolean,
) {
  const actions: FileAction[] = workspace ? editorActions(page) : [];
  if (reference && !workspace)
    actions.push({
      id: recipe ? "choose-photo" : "add-photo",
      label: recipe ? "Choose photo…" : "Add photo…",
      icon: "image",
      run: reference,
    });
  if (typeof window.workSystemCraft?.exportFile === "function") {
    for (const [ext, label] of Object.entries(exportFormats)) {
      actions.push({
        id: `export-${ext}`,
        label: `${label} (.${ext})`,
        group: "export",
        menu: "Export image",
        icon: "image",
        run: () => exportImage(page, ext as Extension),
      });
    }
  }
  return actions;
}

// The preset and zoom inputs used to live above the image. Mount just the
// requested input for as long as its dialog is open.
function selectValue(
  title: string,
  labels: string[],
  index: number,
  apply: (index: number) => Promise<void>,
) {
  const dialog = document.createElement("dialog");
  dialog.className = "lightcraft-photos";
  dialog.ariaLabel = title;
  const heading = document.createElement("h2");
  heading.textContent = title;
  const list = document.createElement("select");
  list.ariaLabel = title;
  for (const label of labels) list.add(new Option(label));
  list.selectedIndex = index;
  const cancel = document.createElement("button");
  cancel.textContent = "Cancel";
  cancel.onclick = () => dialog.close();
  const accept = document.createElement("button");
  accept.textContent = "Apply";
  const buttons = document.createElement("div");
  buttons.append(cancel, accept);
  dialog.append(heading, list, buttons);
  document.body.append(dialog);
  return new Promise<void>((resolve, reject) => {
    dialog.onclose = () => {
      dialog.remove();
      resolve();
    };
    accept.onclick = () => {
      if (!dialog.open || list.selectedIndex < 0) return;
      const selected = list.selectedIndex;
      dialog.onclose = () => dialog.remove();
      dialog.close();
      apply(selected).then(resolve, reject);
    };
    dialog.showModal();
  });
}

export function libraryTools(
  page: CraftPage,
  workspace: boolean,
  reference: (() => void) | undefined,
) {
  current = {
    browse: [],
    edit: outputActions(page, reference, false, workspace),
    busy: false,
  };
  updateMenu();
}

export function recipeTools(
  page: CraftPage,
  workspace: boolean,
  items: Recipe[],
  choose: (index: number) => Promise<void>,
  reference: (() => void) | undefined,
) {
  let selected = 0;
  const browse: FileAction[] = [];
  if (!workspace && items.length > 1) {
    const names = items.map(
      (item, i) => item.name || item.id || `Preset ${i + 1}`,
    );
    browse.push({
      id: "choose-preset",
      label: "Choose preset…",
      icon: "settings",
      run: () => selectValue("Preset", names, selected, choose),
    });
  }
  current = {
    browse,
    edit: outputActions(page, reference, true, workspace),
    busy: false,
  };
  updateMenu();
  return (index: number) => {
    selected = index;
  };
}

export function setProtected(active: boolean) {
  canvas().style.pointerEvents = active ? "none" : "";
  if (active === protectedView) return;
  protectedView = active;
  if (active) closeInputs();
  updateMenu();
}

export function photoTools(photo: Photo, page: CraftPage) {
  const levels = [
    "Fit",
    "Fill",
    "50%",
    "100%",
    "200%",
    "400%",
    "800%",
    "1600%",
  ];
  let selected = 0;
  current = {
    busy: false,
    edit: [],
    browse: [
      {
        id: "zoom",
        label: "Photo zoom…",
        icon: "settings",
        run: () =>
          selectValue("Photo zoom", levels, selected, async (index) => {
            const value = levels[index]?.toLowerCase();
            if (!value) return;
            await page.execute("view.navigate", {
              zoom: value.endsWith("%")
                ? { percent: Number.parseInt(value, 10) }
                : value,
              pan: [0.5, 0.5],
            });
            selected = index;
          }),
      },
    ],
  };
  updateMenu();
  const pane = document.createElement("div");
  pane.id = "lightcraft-pan";
  document.getElementById("craft-stage")?.append(pane);
  let drag:
    | { x: number; y: number; cx: number; cy: number; ratio: number }
    | undefined;
  pane.onpointerdown = async (event) => {
    if (event.button !== 0) return;
    pane.setPointerCapture(event.pointerId);
    const state = (await page.execute("view.navigate", {})) as {
      zoom: "fit" | "fill" | { percent: number };
      pan: [number, number];
    };
    if (!pane.hasPointerCapture(event.pointerId) || state.zoom === "fit")
      return;
    const ratio =
      state.zoom === "fill"
        ? Math.max(
            pane.clientWidth / photo.width,
            pane.clientHeight / photo.height,
          )
        : state.zoom.percent / 100;
    drag = {
      x: event.clientX,
      y: event.clientY,
      cx: state.pan[0],
      cy: state.pan[1],
      ratio,
    };
  };
  pane.onlostpointercapture = () => {
    drag = undefined;
  };
  const unit = (value: number) => Math.min(1, Math.max(0, value));
  pane.onpointermove = (event) => {
    if (!drag) return;
    const x = drag.cx - (event.clientX - drag.x) / (photo.width * drag.ratio);
    const y = drag.cy - (event.clientY - drag.y) / (photo.height * drag.ratio);
    void page.execute("view.navigate", { pan: [unit(x), unit(y)] });
  };
}
