import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { exportCopy, type OutputFormat } from "./outputs.ts";
import {
  connectMedia,
  type Host,
  type Item,
  insertMedia,
  type Link,
  listMedia,
  mediaTypes,
  projectPicker,
} from "./project-media.ts";

function button(label: string, action: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = action;
  return b;
}
function select(label: string) {
  const s = document.createElement("select");
  s.ariaLabel = label;
  return s;
}
// A preset opens the engine's own dialog with the requested output selected.
// Its PNG/JPEG series, PDF layouts and GIF settings use the native exporter.
const presets = {
  handouts: { fmt: "pdf", pdfLayout: "h3" },
  "png-all": { fmt: "pngAll" },
  "jpg-all": { fmt: "jpegAll" },
};
const formats: [OutputFormat | keyof typeof presets, string][] = [
  ["pdf", "PDF (.pdf)"],
  ["handouts", "PDF handouts (.pdf)"],
  ["png", "Current slide (.png)"],
  ["png-all", "All slides (.png)"],
  ["jpg-all", "All slides (.jpg)"],
  ["gif", "Animated GIF (.gif)"],
  ["pptx", "PowerPoint (.pptx)"],
  ["deckcraft", "Slides (.deckcraft)"],
  ["potx", "PowerPoint template (.potx)"],
  ["ppsx", "PowerPoint show (.ppsx)"],
  ["txt", "Text outline (.txt)"],
  ["rtf", "Rich text outline (.rtf)"],
];

type Snapshot = {
  undo: boolean;
  redo: boolean;
  slides: boolean;
  master: boolean;
  selected: boolean;
  blocked: boolean;
};
type Tools = {
  page: CraftPage;
  io: CraftWorkspace;
  host: Host;
  name: string;
  links: Link[];
  current: () => boolean;
  snapshot: () => Promise<Snapshot>;
  canInsert: () => boolean;
  writable: () => Promise<boolean>;
  linked: () => Promise<boolean>;
  beforeReconnect: () => Promise<void>;
  refresh: () => Promise<void>;
};
const selection = z.object({
  selection: z.object({ slide: z.number().int().nonnegative() }),
});

let unregister: (() => void) | undefined;
let refreshActions: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
let activeDialog: HTMLDialogElement | undefined;

export function removeTools() {
  unsubscribe?.();
  unsubscribe = undefined;
  unregister?.();
  unregister = undefined;
  refreshActions = undefined;
  activeDialog?.close();
  activeDialog = undefined;
}

export function updateTools() {
  refreshActions?.();
}

export async function fileTools(tools: Tools) {
  const { page, io, links, name } = tools;
  let busy = false;
  let status = await tools.snapshot();
  if (!tools.current()) return;
  const current = () => refreshActions === register && tools.current();

  async function refresh() {
    if (!current()) return;
    const next = await tools.snapshot();
    if (current() && JSON.stringify(status) !== JSON.stringify(next)) {
      status = next;
      register();
    }
  }

  async function perform(
    owner: Snapshot,
    item: Omit<FileAction, "run">,
    action: () => Promise<unknown>,
    edit = false,
  ) {
    if (!current() || busy || activeDialog?.open) return;
    busy = true;
    try {
      if (!(await tools.linked()) || !current())
        throw new Error("Return to the linked presentation.");
      if (edit && !(await tools.writable())) return;
      const now = await tools.snapshot();
      if (!current() || now.blocked || (edit && !tools.canInsert())) return;
      // Only revalidate the state that this command actually depends on.
      if (
        (item.id === "undo" && !now.undo) ||
        (item.id === "redo" && !now.redo) ||
        (item.id === "format" && !now.selected && !now.master) ||
        (item.id === "new-slide" && now.master) ||
        ((item.id === "present" ||
          item.menu === "Slide show" ||
          ["layout", "reset-layout", "duplicate-slide", "add-section"].includes(
            item.id,
          )) &&
          (!now.slides || now.master)) ||
        (item.id === "slide-master" && now.master !== owner.master)
      )
        return;
      await action();
    } catch (error) {
      if (current())
        io.notice(
          error instanceof Error
            ? error.message
            : "Couldn't complete this action.",
        );
    } finally {
      busy = false;
      await refresh().catch(() => {});
    }
  }

  async function insert() {
    const pick = projectPicker(io);
    if (!pick) return mediaDialog(tools, false);
    const item = await pick();
    if (item && current()) await insertMedia(page, io, item, tools.writable);
  }

  function register() {
    const actions: FileAction[] = [];
    const view = status;
    const add = (
      item: Omit<FileAction, "run">,
      action: () => Promise<unknown>,
      edit = false,
    ) => {
      const disabled =
        !!item.disabled || status.blocked || (edit && !tools.canInsert());
      actions.push({
        ...item,
        disabled,
        run: () => (disabled ? undefined : perform(view, item, action, edit)),
      });
    };
    const cmd =
      (id: string, params: Record<string, unknown> = {}) =>
      () =>
        page.execute(id, params);
    const tab = (tab: string) => cmd("view.tab", { tab });
    const dialog = (id: string) => cmd("app.dialog", { id });
    const sheet = (page: string) => cmd("app.backstage", { page });
    const toolbar = { placement: "toolbar" } as const;
    const insertMenu = { ...toolbar, menu: "Insert" };
    const slide = { menu: "Slide", disabled: !status.slides || status.master };
    const show = {
      menu: "Slide show",
      disabled: !status.slides || status.master,
    };
    const review = { menu: "Review" };
    const media = { menu: "Project media" };
    add(
      {
        ...toolbar,
        id: "undo",
        label: "Undo",
        icon: "undo",
        disabled: !status.undo,
      },
      cmd("edit.undo"),
      true,
    );
    add(
      {
        ...toolbar,
        id: "redo",
        label: "Redo",
        icon: "redo",
        disabled: !status.redo,
      },
      cmd("edit.redo"),
      true,
    );
    add(
      {
        ...toolbar,
        id: "new-slide",
        label: "New slide",
        icon: "squarePlus",
        separator: true,
        disabled: status.master,
      },
      cmd("slide.new"),
      true,
    );
    add(
      {
        ...insertMenu,
        id: "insert-tools",
        label: "Insert tools…",
        icon: "panelsTopLeft",
        menuIcon: "shapes",
      },
      tab("Insert"),
      true,
    );
    add(
      {
        ...insertMenu,
        id: "text-box",
        label: "Text box",
        icon: "type",
        separator: true,
      },
      cmd("insert.textBox"),
      true,
    );
    add(
      { ...insertMenu, id: "table", label: "Table…", icon: "table" },
      dialog("table"),
      true,
    );
    add(
      { ...insertMenu, id: "picture", label: "Picture…", icon: "imagePlus" },
      cmd("app.insertPictureDialog"),
      true,
    );
    add(
      { ...insertMenu, id: "diagram", label: "Diagram…", icon: "workflow" },
      dialog("smartart"),
      true,
    );
    add(
      {
        ...insertMenu,
        id: "link",
        label: "Link…",
        icon: "link",
        shortcut: "⌘K",
      },
      dialog("hyperlink"),
      true,
    );
    add(
      { ...insertMenu, id: "draw", label: "Draw", icon: "penLine" },
      tab("Draw"),
      true,
    );
    add(
      {
        ...toolbar,
        id: "present",
        label: "Present",
        icon: "play",
        disabled: !status.slides || status.master,
      },
      async () => {
        const doc = selection.parse(await page.docInspect({}));
        if (current())
          await page.execute("show.start", { from: doc.selection.slide });
      },
    );
    add(
      {
        ...slide,
        id: "layout",
        label: "Layout",
        icon: "layoutTemplate",
        menuIcon: "panelsTopLeft",
      },
      tab("Slide layout"),
      true,
    );
    add(
      {
        ...slide,
        id: "reset-layout",
        label: "Reset layout",
        icon: "rotateCcw",
      },
      cmd("slide.reset"),
      true,
    );
    add(
      {
        ...slide,
        id: "duplicate-slide",
        label: "Duplicate slide",
        icon: "copyPlus",
      },
      cmd("slide.duplicate"),
      true,
    );
    add(
      { ...slide, id: "add-section", label: "Add section", icon: "listPlus" },
      cmd("section.add"),
      true,
    );
    add(
      {
        menu: "Slide",
        id: "slide-master",
        label: status.master ? "Close master" : "Slide master",
        icon: "layoutPanelTop",
      },
      cmd(status.master ? "view.closeMaster" : "view.slideMaster"),
      true,
    );
    add(
      { menu: "Slide", id: "design", label: "Design", icon: "palette" },
      tab("Design"),
      true,
    );
    add(
      {
        menu: "Slide",
        id: "home",
        label: "Editing tools…",
        icon: "panelsTopLeft",
      },
      tab("Home"),
      true,
    );
    add(
      {
        menu: "Slide",
        id: "format",
        label: "Selection tools…",
        icon: "panelsTopLeft",
        disabled: !status.selected && !status.master,
      },
      tab("Selection"),
      true,
    );
    add(
      {
        ...show,
        id: "transitions",
        label: "Transitions",
        icon: "galleryHorizontalEnd",
        menuIcon: "projector",
      },
      tab("Transitions"),
      true,
    );
    add(
      { ...show, id: "animations", label: "Animations", icon: "sparkles" },
      tab("Animations"),
      true,
    );
    add(
      {
        ...show,
        id: "show-settings",
        label: "Slide show settings…",
        icon: "settings2",
      },
      dialog("setupShow"),
      true,
    );
    add(
      { ...show, id: "record", label: "Record", icon: "video" },
      tab("Record"),
      true,
    );
    add(
      {
        ...show,
        id: "show-tools",
        label: "Slide show tools…",
        icon: "panelsTopLeft",
      },
      tab("Slide Show"),
      true,
    );
    add(
      {
        ...media,
        id: "insert-media",
        icon: "imagePlus",
        menuIcon: "images",
        label: "Insert from project…",
      },
      insert,
      true,
    );
    add(
      {
        ...media,
        id: "reconnect-media",
        icon: "link2",
        label: "Reconnect…",
        disabled: !links.length,
      },
      async () => mediaDialog(tools, true),
    );
    add(
      {
        ...media,
        id: "forget-media",
        icon: "unlinkChain",
        label: "Forget connection",
        disabled: !links.some((link) => link.uri),
      },
      async () => mediaDialog(tools, true, true),
    );
    add(
      {
        ...review,
        id: "comments",
        label: "Presentation comments",
        icon: "messagesSquare",
        menuIcon: "messageSquareText",
      },
      cmd("view.pane", { pane: "comments", toggle: true }),
    );
    add(
      { ...review, id: "spelling", label: "Spelling", icon: "spellCheck" },
      dialog("spelling"),
      true,
    );
    add(
      { ...review, id: "language", label: "Language", icon: "languages" },
      dialog("language"),
      true,
    );
    add(
      {
        ...review,
        id: "review-tools",
        label: "Review tools…",
        icon: "panelsTopLeft",
      },
      tab("Review"),
      true,
    );
    add(
      { id: "find-replace", label: "Find and replace", icon: "find" },
      cmd("app.replace"),
      true,
    );
    add(
      { id: "view", label: "View settings…", icon: "slidersHorizontal" },
      tab("View"),
    );
    add(
      { id: "preferences", label: "Preferences…", icon: "settings" },
      cmd("app.preferences"),
    );
    add(
      {
        menu: "Slide",
        id: "properties",
        label: "Presentation properties…",
        icon: "info",
      },
      sheet("info"),
      true,
    );
    add(
      {
        menu: "Slide",
        id: "palette",
        label: "Find commands…",
        icon: "command",
      },
      cmd("app.palette"),
      true,
    );
    add(
      { id: "print-options", label: "Print options…", icon: "settings" },
      sheet("print"),
    );
    add(
      {
        menu: "Slide",
        id: "starter",
        label: "New from template…",
        icon: "filePlus2",
      },
      sheet("new"),
    );
    for (const [format, label] of formats)
      add(
        {
          id: `export-${format}`,
          group: "export",
          label,
          icon: "download",
          disabled:
            !status.slides &&
            ["pdf", "handouts", "png", "png-all", "jpg-all", "gif"].includes(
              format,
            ),
        },
        async () => {
          if (
            format === "handouts" ||
            format === "png-all" ||
            format === "jpg-all"
          )
            return page.request("ui.dialog.open", {
              id: "export",
              fields: presets[format],
            });
          const doc = selection.parse(await page.docInspect({}));
          if (current())
            await exportCopy(page, name, format, doc.selection.slide);
        },
      );
    add(
      {
        id: "export-options",
        group: "export",
        label: "More options…",
        icon: "settings",
      },
      cmd("app.exportDialog"),
    );
    unregister = setFileActions("deckcraft", actions);
  }
  refreshActions = register;
  register();
  if (typeof window !== "undefined" && window.addEventListener) {
    const events = new AbortController();
    let timer: number | undefined;
    const sync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh().catch(() => {}), 100);
    };
    for (const event of ["pointerup", "keyup", "paste", "drop", "focus"])
      window.addEventListener(event, sync, {
        capture: true,
        signal: events.signal,
      });
    unsubscribe = () => {
      events.abort();
      window.clearTimeout(timer);
    };
  }
}

function mediaDialog(tools: Tools, reconnect: boolean, forgetOnly = false) {
  const { host, io, page } = tools;
  const links = forgetOnly
    ? tools.links.filter((link) => link.uri)
    : tools.links;
  const pick = projectPicker(io);
  const dialog = document.createElement("dialog");
  activeDialog = dialog;
  dialog.className = "deck-media";
  dialog.ariaLabel = forgetOnly
    ? "Forget connection"
    : reconnect
      ? "Reconnect media"
      : "Insert project media";
  const title = document.createElement("h2");
  title.textContent = dialog.ariaLabel;
  const target = select("Media action");
  if (reconnect)
    for (const link of links)
      target.add(
        new Option(`Reconnect · ${link.name} (#${link.id})`, String(link.id)),
      );
  const type = select("Media format");
  const file = select("Project file");
  const status = document.createElement("p");
  status.role = "status";
  const footer = document.createElement("div");
  const cancel = button("Cancel", () => dialog.close());
  const close = button("", () => dialog.close());
  close.ariaLabel = "Close";
  close.className = "deck-close";
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const mark = document.createElementNS(icon.namespaceURI, "path");
  mark.setAttribute("d", "M18 6 6 18M6 6l12 12");
  icon.append(mark);
  close.append(icon);
  let items: Item[] = [];
  let request = 0;
  const chosen = () => links.find((m) => String(m.id) === target.value);
  const apply = button("Insert", () => void submit(false));
  const clear = button("Forget connection", () => void submit(true));
  function sync() {
    const link = chosen();
    clear.hidden = !link?.uri;
    if (forgetOnly) {
      apply.hidden = true;
      status.textContent =
        "Remove this local mapping and reload the saved deck. This clears undo history and leaves the original link in the file.";
      return;
    }
    apply.textContent = link ? "Connect" : "Insert";
    if (pick) {
      apply.textContent = "Choose file…";
      status.textContent = link
        ? "Choose the matching project file. Connecting reloads the deck and clears undo history. The original link stays in the presentation."
        : "Choose an image, audio clip or video to embed on the current slide.";
      return;
    }
    type.replaceChildren(new Option("Choose a format", ""));
    for (const ext of mediaTypes) type.add(new Option(ext.toUpperCase(), ext));
    type.value = link?.name.split(".").at(-1)?.toLowerCase() ?? "";
    void query();
  }
  async function query() {
    const version = ++request;
    file.replaceChildren();
    file.disabled = apply.disabled = true;
    items = [];
    status.textContent = "Choose an image, audio or video format.";
    if (!type.value) return;
    status.textContent = "Loading files…";
    try {
      const result = await listMedia(host, io, type.value);
      if (!dialog.open || request !== version) return;
      items = result;
      for (const item of items)
        file.add(new Option(item.path, item.resourceUri));
      const link = chosen();
      const preferred =
        items.find((m) => m.resourceUri === link?.uri) ??
        items.find((m) => m.name === link?.name);
      if (preferred) file.value = preferred.resourceUri;
      file.disabled = apply.disabled = !items.length;
      status.textContent = !items.length
        ? "No matching files in this project."
        : link
          ? "Reconnect using this file on this device. The deck reloads and clears its undo history. The original link stays in the file."
          : "Insert a copy on the current slide. The project file stays unchanged.";
    } catch {
      if (version === request)
        status.textContent = "Couldn't list these files. Try another format.";
    }
  }
  async function submit(forget: boolean) {
    let item = items[file.selectedIndex];
    const link = chosen();
    if (!tools.current() || (!pick && !item && !forget)) return;
    for (const el of [apply, clear, cancel, close, file, type, target])
      el.disabled = true;
    status.textContent = "Opening media…";
    try {
      if (!(await tools.linked()))
        throw new Error("Return to the linked presentation.");
      if (!tools.current() || !dialog.open) return;
      if (!link && !(await tools.writable()))
        throw new Error("Open a writable presentation to insert media.");
      if (pick && !forget) {
        item = await pick();
        if (!item) {
          dialog.close();
          return;
        }
        if (!tools.current() || !dialog.open) return;
      }
      if (link) {
        await tools.beforeReconnect();
        if (!tools.current() || !dialog.open) return;
        await connectMedia(io, link, forget ? null : (item ?? null));
        if (!tools.current()) return;
        await tools.refresh();
      } else if (item) await insertMedia(page, io, item, tools.writable);
      dialog.close();
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : "Couldn't open this media.";
      for (const el of [clear, cancel, close, type, target])
        el.disabled = false;
      file.disabled = apply.disabled = !pick && !items.length;
    }
  }
  if (forgetOnly) footer.append(cancel, clear);
  else footer.append(clear, cancel, apply);
  target.onchange = sync;
  type.onchange = () => void query();
  dialog.oncancel = (event) => {
    if (cancel.disabled) event.preventDefault();
  };
  dialog.onclose = () => {
    if (activeDialog === dialog) activeDialog = undefined;
    dialog.remove();
  };
  dialog.append(title, close);
  if (reconnect) dialog.append(target);
  if (!pick && !forgetOnly) dialog.append(type, file);
  dialog.append(status, footer);
  document.body.append(dialog);
  dialog.showModal();
  sync();
}
