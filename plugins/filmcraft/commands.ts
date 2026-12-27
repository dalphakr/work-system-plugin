import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import type { FileAction } from "../craft-kit/menu.ts";
import { notice } from "./links.ts";

// Menu invocation, not engine.execute, preserves parameter dialogs and the
// Source/Program target. Embedded IDs are implemented by ui-egui/work_system.rs.
const quick = [
  ["Clip", "Speed/Duration…", "clip.speedDuration", "gauge"],
  ["Clip", "Audio gain…", "clip.audioGain", "volume2"],
  [
    "Clip",
    "Attach proxy to first Project selection…",
    "media.attachProxies",
    "link",
  ],
  ["Clip", "Nest…", "clip.nest", "layers"],
  ["Clip", "Unlink audio", "embedded.unlink", "unlink"],
  ["Sequence", "Sequence settings…", "sequence.settings", "settings2"],
  ["Sequence", "Add edit", "sequence.addEdit", "scissors"],
  ["Sequence", "Ripple delete", "edit.rippleDelete", "trash2"],
  ["Sequence", "Match frame", "sequence.matchFrame", "frame"],
  ["Markers", "Next marker", "markers.goNext", "next"],
  ["Markers", "Previous marker", "markers.goPrev", "previous"],
  ["Markers", "Edit marker…", "embedded.marker", "pen"],
  ["Markers", "Clear all markers", "markers.clearAll", "cancel"],
  ["Graphics", "New text", "graphics.newText", "type"],
  ["Graphics", "New shape", "graphics.newRectangle", "square"],
  ["Graphics", "Captions…", "embedded.captions", "captions"],
] as const;

const menu = z.array(
  z.object({
    id: z.string(),
    path: z.array(z.string()),
    label: z.string(),
    enabled: z.boolean(),
    checked: z.boolean().optional(),
    shortcut: z.string().nullish(),
  }),
);

// Work System owns the bound file, its copies, app lifecycle and queue.
// A native menu entry is never allowed to change the bound document.
const reserved = new Set([
  "file.new",
  "file.newProject",
  "file.newProjectFromTemplate",
  "file.open",
  "file.openDemoProject",
  "file.close",
  "file.closeProject",
  "file.closeAllOtherProjects",
  "file.closeAllProjects",
  "file.clearRecent",
  "file.save",
  "file.saveAs",
  "file.saveAll",
  "file.saveCopy",
  "file.recover",
  "file.revert",
  "file.reveal",
  "edit.editOriginal",
  "file.projectManager",
  "app.quit",
  "app.checkForUpdates",
  "media.createProxies",
]);

export function availableCommands(value: unknown) {
  return menu
    .parse(value)
    .filter(
      ({ id, path }) =>
        path.length &&
        !reserved.has(id) &&
        !id.startsWith("file.openRecent.") &&
        (!id.startsWith("help.") ||
          id === "help.systemCompatibilityReport" ||
          id === "help.shortcuts"),
    );
}

type Invoke = (id: string) => Promise<void>;

export function closeCommands() {
  document.querySelector?.<HTMLDialogElement>("#filmcraft-commands")?.close();
}

async function palette(page: CraftPage, valid: () => boolean, invoke: Invoke) {
  const rows = availableCommands(await page.request("ui.menu.list", {}));
  if (!valid() || document.querySelector("#filmcraft-commands")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "filmcraft-commands";
  dialog.setAttribute("aria-labelledby", "filmcraft-command-title");
  const heading = document.createElement("h2");
  heading.id = "filmcraft-command-title";
  heading.textContent = "Editing commands";
  const close = document.createElement("button");
  close.className = "film-command";
  close.textContent = "Close";
  close.onclick = () => dialog.close();
  heading.append(close);
  const search = document.createElement("input");
  search.className = "film-command-search";
  search.type = "search";
  search.placeholder = "Search commands and panels";
  search.setAttribute("aria-label", search.placeholder);
  const list = document.createElement("div");
  const choose = async (id: string) => {
    if (!valid()) return;
    dialog.close();
    try {
      // Recheck the command against the current selection before dispatch.
      const fresh = availableCommands(await page.request("ui.menu.list", {}));
      if (valid() && fresh.some((row) => row.id === id && row.enabled))
        await invoke(id);
    } catch (error) {
      if (valid())
        notice(
          error instanceof Error ? error.message : "Could not run the command.",
        );
    }
  };
  const filter = () => {
    const words = search.value.trim().toLowerCase().split(/\s+/);
    const fragment = document.createDocumentFragment();
    let section = "";
    for (const row of rows) {
      const path = row.path.join(" › ");
      const title = [path, row.label, row.shortcut].join(" ").toLowerCase();
      if (!words.every((word) => title.includes(word))) continue;
      if (path !== section) {
        const group = document.createElement("h3");
        group.textContent = path;
        section = path;
        fragment.append(group);
      }
      const button = document.createElement("button");
      button.className = "film-command";
      button.textContent =
        row.id === "media.attachProxies"
          ? "Attach proxy to first Project selection…"
          : row.label;
      button.disabled = !row.enabled;
      if (row.checked !== undefined)
        button.setAttribute("aria-pressed", String(row.checked));
      if (row.shortcut) {
        const hint = document.createElement("kbd");
        hint.textContent = row.shortcut;
        button.append(hint);
      }
      button.onclick = () => void choose(row.id);
      fragment.append(button);
    }
    if (!fragment.childNodes.length) fragment.append("No matching commands.");
    list.replaceChildren(fragment);
    list.scrollTop = 0;
  };
  filter();
  search.addEventListener("input", filter);
  dialog.append(heading, search, list);
  // Keep command search keystrokes, IME and Escape out of the editor.
  for (const type of ["keydown", "keyup", "keypress", "paste", "beforeinput"])
    dialog.addEventListener(type, (event) => event.stopPropagation());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  search.focus();
}

export function editingActions(
  page: CraftPage,
  valid: () => boolean,
  guard: () => Promise<void>,
  jobs: FileAction[],
): FileAction[] {
  const invoke: Invoke = async (command) => {
    if (!valid()) return;
    await guard();
    if (valid()) await page.request("ui.menu.invoke", { command, params: {} });
  };
  const command = (
    label: string,
    id: string,
    icon?: FileAction["icon"],
  ): FileAction => ({
    id: id.replaceAll(".", "-").toLowerCase(),
    label,
    icon,
    run: () => invoke(id),
  });
  return [
    { ...command("Import", "file.import", "import"), placement: "toolbar" },
    ...jobs,
    ...quick.map(([menu, label, id, icon]) => {
      // The shared navigation override moves actions to the center. These
      // chevrons belong to ordinary marker rows in the More menu.
      const glyph:
        | FileAction["icon"]
        | Extract<FileAction["navigation"], string> = icon;
      return {
        ...command(label, id, glyph as FileAction["icon"]),
        menu,
        menuIcon: (
          {
            Clip: "film",
            Sequence: "listVideo",
            Markers: "bookmark",
            Graphics: "type",
          } as const
        )[menu],
      };
    }),
    command("Relink media…", "media.linkMedia", "fileSearch"),
    command("Keyboard shortcuts", "app.keyboardShortcuts", "keyboard"),
    command("Settings…", "app.settings.general", "settings"),
    {
      id: "commands",
      label: "All commands…",
      run: async () => {
        if (!valid()) return;
        await guard();
        if (valid()) await palette(page, valid, invoke);
      },
    },
    ...(
      [
        ["Full panel layout", "embedded.panels"],
        ["Toggle Program only", "view.fullScreenProgram"],
        ["Back to editing", "embedded.edit"],
        ["Toggle detailed monitor", "embedded.controls"],
        ["Import options", "mode.import"],
        ["Export settings", "mode.export"],
        ["Quick export…", "embedded.quickExport"],
      ] as const
    ).map(([name, id]) => ({ ...command(name, id), menu: "Workspace" })),
  ];
}
