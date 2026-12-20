import type {
  CraftAdapter,
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { mediaExtensions } from "./formats.ts";
import { available, type MediaFile, type ProjectMedia } from "./media.ts";
import { createOutput, Outputs, outputTypes } from "./outputs.ts";

type Host = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
type Source = {
  path: string;
  uri?: string;
  media?: ProjectMedia;
  reason?: string;
};
type Access = {
  source: () => Source | undefined;
  editable: () => boolean;
  host?: Host;
};
const footage = z.object({
  items: z.array(
    z.object({ type: z.string(), id: z.number(), name: z.string() }),
  ),
});

function button(label: string, run: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = run;
  return b;
}

function dialog(title: string) {
  const view = document.createElement("dialog");
  view.className = "ec-dialog";
  const heading = document.createElement("h2");
  heading.textContent = title;
  view.ariaLabel = title;
  const status = document.createElement("p");
  status.role = "status";
  const actions = document.createElement("footer");
  const cancel = button("Cancel", () => view.close());
  actions.append(cancel);
  view.append(heading, status, actions);
  view.onclose = () => view.remove();
  // eframe otherwise handles shortcuts while a selector is open.
  view.addEventListener("keydown", (event) => event.stopPropagation());
  document.body.append(view);
  view.showModal();
  function select(text: string) {
    const label = document.createElement("label");
    const input = document.createElement("select");
    label.append(text, input);
    view.insertBefore(label, status);
    return input;
  }
  function submit(label: string, run: () => Promise<void>) {
    const confirm = button(label, async () => {
      if (confirm.disabled) return;
      const inputs = [confirm, cancel, ...view.querySelectorAll("select")];
      for (const input of inputs) input.disabled = true;
      try {
        await run();
        view.close();
      } catch (error) {
        status.textContent = String(
          error instanceof Error ? error.message : error,
        ).slice(0, 280);
      } finally {
        for (const input of inputs) input.disabled = false;
      }
    });
    confirm.className = "primary";
    actions.append(confirm);
    view.oncancel = (event) => {
      if (cancel.disabled) event.preventDefault();
    };
    return confirm;
  }
  return { status, view, select, submit };
}

function preference(space: CraftWorkspace, key: string) {
  try {
    return space.preferences?.getItem(key);
  } catch {
    return null;
  }
}
function rememberChoice(space: CraftWorkspace, key: string, value: string) {
  try {
    space.preferences?.setItem(key, value);
  } catch {
    space.notice("Could not save the format preference.");
  }
}

function picker(page: CraftPage, space: CraftWorkspace, access: Access) {
  const source = access.source();
  const host = access.host;
  if (!source?.media || !host || !access.editable()) return;
  const media = source.media;
  const ui = dialog("Project media");
  const type = ui.select("File type");
  const choice = ui.select("Project file");
  const target = ui.select("Destination");
  target.add(new Option("Add to composition", ""));
  const allowed = () => access.source() === source && access.editable();
  const add = ui.submit("Add media", async () => {
    const row = rows[choice.selectedIndex];
    if (!row || !allowed())
      throw Error("Choose a file in the current project.");
    ui.status.textContent = "Loading media…";
    await media.add(
      row,
      target.value ? Number(target.value) : undefined,
      allowed,
    );
    rememberChoice(space, "effectcraft.mediaType", type.value);
  });
  const last = preference(space, "effectcraft.mediaType");
  for (const ext of mediaExtensions)
    type.add(new Option(ext.toUpperCase(), ext, false, ext === last));
  target.onchange = () => {
    add.textContent = target.value ? "Replace footage" : "Add media";
  };
  let rows: MediaFile[] = [];
  let generation = 0;
  async function load() {
    const request = ++generation;
    add.disabled = choice.disabled = true;
    choice.replaceChildren();
    ui.status.textContent = "Loading project files…";
    try {
      const items = await available(
        host as Host,
        type.value,
        space.resourceUri,
      );
      if (request !== generation || !ui.view.open) return;
      rows = items;
      for (const row of items)
        choice.add(
          new Option(`${row.projectName} / ${row.path} · ${row.source}`),
        );
      choice.disabled = add.disabled = !items.length;
      ui.status.textContent = items.length
        ? "The composition links to this file. Its original stays in the project."
        : "No accessible files of this type.";
    } catch {
      if (request === generation)
        ui.status.textContent =
          "Unable to list project files. Choose another format to retry.";
    }
  }
  void page
    .docInspect()
    .then((value) => {
      for (const item of footage.parse(value).items) {
        if (["Video", "Image", "Audio", "3D Model"].includes(item.type))
          target.add(
            new Option(`Replace ${item.name} (#${item.id})`, String(item.id)),
          );
      }
    })
    .catch(() => {});
  type.onchange = load;
  void load();
  type.focus();
}

function exportDialog(
  page: CraftPage,
  space: CraftWorkspace,
  access: Access,
  outputs: Outputs,
) {
  const source = access.source();
  if (!source) return;
  const ui = dialog("Export");
  const type = ui.select("Output");
  const last = preference(space, "effectcraft.outputType");
  for (const [id, name] of outputTypes) {
    if (!access.editable() && id !== "png" && id !== "copy") continue;
    if (id === "copy" && source.reason) continue;
    type.add(new Option(name, id, false, id === last));
  }
  const submit = ui.submit("Save", async () => {
    if (source !== access.source()) throw Error("The linked project changed.");
    if (!access.editable() && !["png", "copy"].includes(type.value))
      throw Error("This project is read-only.");
    ui.status.textContent = "Preparing output…";
    await createOutput(
      page,
      outputs,
      source.path.slice(1),
      type.value,
      source.uri,
    );
    rememberChoice(space, "effectcraft.outputType", type.value);
  });
  const describe = () => {
    const queued = !["png", "copy"].includes(type.value);
    ui.status.textContent = queued
      ? "Review the checked jobs in Render Queue, then choose Render to save the result."
      : "Choose where to save the separate file in Work System.";
    submit.textContent = queued ? "Add to queue" : "Save";
  };
  type.onchange = describe;
  describe();
  type.focus();
}

export function installActions(
  page: CraftPage,
  space: CraftWorkspace,
  access: Access,
) {
  const panel = document.createElement("div");
  panel.className = "ec-actions";
  panel.hidden = true;
  const media = button("Project media…", () => picker(page, space, access));
  const create = button("Export…", () =>
    exportDialog(page, space, access, outputs),
  );
  const retry = button("Retry save", () => {
    void outputs.retry();
  });
  retry.hidden = true;
  const outputs = new Outputs(space, (count) => {
    retry.hidden = count === 0;
    retry.textContent = `Retry save (${count})`;
  });
  panel.append(media, create, retry);
  document.getElementById("craft-stage")?.before(panel);
  return {
    outputs,
    refresh() {
      const source = access.source();
      outputs.refresh();
      panel.hidden =
        !source?.uri?.startsWith("ws-file://") || /[?#]/.test(source.uri);
      media.hidden = !source?.media || !access.editable();
    },
  };
}
