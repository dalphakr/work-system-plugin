import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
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
const formats: [OutputFormat, string][] = [
  ["pptx", "PowerPoint (.pptx)"],
  ["deckcraft", "DeckCraft (.deckcraft)"],
  ["pdf", "PDF slides"],
  ["png", "Current slide (.png)"],
  ["potx", "PowerPoint template"],
  ["ppsx", "PowerPoint show"],
  ["gif", "Animated GIF"],
  ["txt", "Text outline"],
  ["rtf", "Rich text outline"],
];

type Tools = {
  page: CraftPage;
  io: CraftWorkspace;
  host: Host;
  name: string;
  links: Link[];
  current: () => boolean;
  writable: () => Promise<boolean>;
  linked: () => Promise<boolean>;
  refresh: () => Promise<void>;
};
const selection = z.object({
  selection: z.object({ slide: z.number().int().nonnegative() }),
});

export function fileTools(tools: Tools) {
  const { page, io, links, name } = tools;
  const bar = document.createElement("div");
  bar.id = "deck-tools";
  bar.setAttribute("role", "group");
  bar.ariaLabel = "Presentation file tools";
  const type = select("Export format");
  for (const [id, label] of formats) type.add(new Option(label, id));
  type.add(new Option("More options…", "more"));
  const run = button("Export", async () => {
    if (!tools.current() || run.disabled) return;
    run.disabled = true;
    try {
      if (!(await tools.linked()))
        throw new Error("Return to the linked presentation.");
      if (type.value === "more") {
        await page.execute("app.exportDialog", {});
        return;
      }
      const format = formats.find(([id]) => id === type.value)?.[0];
      if (!format) return;
      const doc = selection.parse(await page.docInspect({}));
      if (!tools.current()) return;
      await exportCopy(page, name, format, doc.selection.slide);
    } catch {
      io.notice(
        "Couldn't export this presentation. Check the active slide and try again.",
      );
    } finally {
      run.disabled = false;
    }
  });
  const action = button("Project media", () => mediaDialog(tools, bar));
  const status = document.createElement("span");
  if (links.length)
    status.textContent = `${links.filter((l) => l.uri).length}/${links.length} linked`;
  bar.append(action, status, type, run);
  document.getElementById("craft-stage")?.before(bar);
}
export function removeTools() {
  if (typeof document === "undefined") return;
  document.getElementById("deck-tools")?.remove();
}
function mediaDialog(tools: Tools, bar: HTMLElement) {
  const { host, io, page, links } = tools;
  const pick = projectPicker(io);
  const dialog = document.createElement("dialog");
  dialog.ariaLabel = "Project media";
  const title = document.createElement("h2");
  title.textContent = "Project media";
  const target = select("Media action");
  target.add(new Option("Insert embedded media", "insert"));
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
  let items: Item[] = [];
  let request = 0;
  const chosen = () => links.find((m) => String(m.id) === target.value);
  const apply = button("Insert", () => void submit(false));
  const clear = button("Forget connection", () => void submit(true));
  function sync() {
    const link = chosen();
    clear.hidden = !link;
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
    for (const el of [apply, clear, cancel, file, type, target])
      el.disabled = true;
    status.textContent = "Opening media…";
    try {
      if (!(await tools.linked()))
        throw new Error("Return to the linked presentation.");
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
        await connectMedia(io, link, forget ? null : (item ?? null));
        if (!tools.current()) return;
        await tools.refresh();
      } else if (item) await insertMedia(page, io, item, tools.writable);
      dialog.close();
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : "Couldn't open this media.";
      for (const el of [clear, cancel, type, target]) el.disabled = false;
      file.disabled = apply.disabled = !pick && !items.length;
    }
  }
  footer.append(clear, cancel, apply);
  target.onchange = sync;
  type.onchange = () => void query();
  dialog.oncancel = (event) => {
    if (cancel.disabled) event.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  dialog.append(title, target);
  if (!pick) dialog.append(type, file);
  dialog.append(status, footer);
  bar.append(dialog);
  dialog.showModal();
  if (links.length) target.selectedIndex = 1;
  sync();
}
