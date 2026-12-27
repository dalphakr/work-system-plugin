import type {
  CraftAdapter,
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { mediaExtensions } from "./formats.ts";
import { available, type MediaFile, type ProjectMedia } from "./media.ts";
import { createOutput, Outputs, outputTypes } from "./outputs.ts";

type Host = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
type Source = {
  name?: string;
  path: string;
  uri?: string;
  media?: ProjectMedia;
  imported: boolean;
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

function picker(
  page: CraftPage,
  space: CraftWorkspace,
  access: Access,
  replace = false,
) {
  const source = access.source();
  const host = access.host;
  if (!source?.media || !host || !access.editable()) return;
  const media = source.media;
  const ui = dialog("Project media");
  const type = ui.select("File type");
  const choice = ui.select("Project file");
  choice.dataset.workSystemFile = "";
  const target = ui.select("Destination");
  if (!replace) target.add(new Option("Add to composition", ""));
  const allowed = () => access.source() === source && access.editable();
  const add = ui.submit("Add media", async () => {
    const row = rows[choice.selectedIndex];
    if (replace && !target.value)
      throw Error("Choose a footage item to replace.");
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
  add.dataset.workSystemConfirmFile = "";
  if (replace) add.textContent = "Replace footage";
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
      for (const row of items) {
        const option = new Option(
          `${row.projectName} / ${row.path} · ${row.source}`,
        );
        option.dataset.workSystemUri = row.resourceUri;
        choice.add(option);
      }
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

type Route = { action: string } | { surface: string } | { panel: string };
type EditorItem = [string, string, Route, ("layer" | "comp")?];
const menuIcons: Record<string, FileAction["icon"]> = {
  "New layer": "squarePlus",
  "Render queue": "listVideo",
  Composition: "film",
  Layer: "layers",
  Animation: "diamond",
  Effect: "sparkles",
};
const commandIcons: Record<string, FileAction["icon"]> = {
  "new-text": "type",
  "new-solid": "square",
  "new-shape": "shapes",
  "new-adjustment": "slidersHorizontal",
  "new-null": "squareDashed",
  "new-light": "zap",
  "new-camera": "video",
  "new-fill": "paintBucket",
  "new-primitive": "box",
  "queue-show": "listVideo",
  "queue-add": "listPlus",
  "queue-output": "fileOutput",
  "queue-progress": "gauge",
  "new-comp": "squarePlus",
  "effects-add": "plus",
  "timeline-options": "settings2",
  "project-settings": "settings",
  commands: "command",
  "comp-settings": "settings2",
  "comp-trim": "scissors",
  "comp-crop": "crop",
  "layer-precompose": "squareStack",
  "layer-split": "squareSplitHorizontal",
  "layer-parent": "link",
  "layer-blend": "blend",
  "anim-ease": "spline",
  "anim-interpolate": "chartSpline",
  "anim-expression": "braces",
  "anim-track": "crosshair",
  "effects-controls": "slidersHorizontal",
  "effects-last": "rotateCcw",
  "effects-remove": "cancel",
  shortcuts: "keyboard",
};
const groups: [string | undefined, EditorItem[]][] = [
  [
    "New layer",
    [
      ["new-text", "Text", { action: "layer.newText" }, "comp"],
      ["new-solid", "Solid…", { action: "layer.newSolid" }, "comp"],
      ["new-shape", "Shape", { action: "layer.newShape" }, "comp"],
      [
        "new-adjustment",
        "Adjustment",
        { action: "layer.newAdjustment" },
        "comp",
      ],
      ["new-null", "Null object", { action: "layer.newNull" }, "comp"],
      ["new-light", "Light…", { action: "layer.newLight" }, "comp"],
      ["new-camera", "Camera…", { action: "layer.newCamera" }, "comp"],
      [
        "new-fill",
        "Content-aware fill…",
        { action: "layer.newContentAwareFill" },
        "comp",
      ],
      [
        "new-primitive",
        "3D primitive…",
        { action: "layer.newPrimitive" },
        "comp",
      ],
    ],
  ],
  [
    "Render queue",
    [
      ["queue-show", "Show render queue", { panel: "Render Queue" }],
      [
        "queue-add",
        "Add to render queue",
        { action: "renderQueue.add" },
        "comp",
      ],
      [
        "queue-output",
        "Add output module",
        { action: "render.addOutputModule" },
        "comp",
      ],
      ["queue-progress", "Progress", { panel: "Progress" }],
    ],
  ],
  [
    "Composition",
    [
      ["new-comp", "New composition…", { action: "comp.new" }],
      [
        "comp-settings",
        "Composition settings…",
        { action: "comp.settings" },
        "comp",
      ],
      [
        "comp-trim",
        "Trim to work area",
        { action: "comp.trimToWorkArea" },
        "comp",
      ],
      [
        "comp-crop",
        "Crop to region of interest",
        { action: "comp.cropToRegionOfInterest" },
        "comp",
      ],
    ],
  ],
  [
    "Layer",
    [
      [
        "layer-precompose",
        "Precompose…",
        { action: "layer.precompose" },
        "layer",
      ],
      ["layer-split", "Split layer", { action: "edit.splitLayer" }, "layer"],
      ["layer-parent", "Parent to…", { surface: "Parent to" }, "layer"],
      ["layer-blend", "Blending mode", { surface: "Blending mode" }, "layer"],
    ],
  ],
  [
    "Animation",
    [
      ["anim-ease", "Easy ease", { action: "keys.easyEase" }, "layer"],
      [
        "anim-interpolate",
        "Keyframe interpolation…",
        { action: "keys.interpolation" },
        "layer",
      ],
      [
        "anim-expression",
        "Add expression",
        { action: "prop.setExpression" },
        "layer",
      ],
      ["anim-track", "Track motion", { action: "track.motion" }, "layer"],
    ],
  ],
  [
    "Effect",
    [
      ["effects-controls", "Effect controls", { panel: "Effect Controls" }],
      ["effects-add", "Add effect…", { surface: "Effects" }, "layer"],
      [
        "effects-last",
        "Apply last effect",
        { action: "effect.applyLast" },
        "layer",
      ],
      [
        "effects-remove",
        "Remove all effects",
        { action: "effect.removeAll" },
        "layer",
      ],
    ],
  ],
  [
    undefined,
    [
      [
        "project-settings",
        "Project settings…",
        { action: "file.projectSettings" },
      ],
      [
        "timeline-options",
        "Timeline options",
        { surface: "Timeline options" },
        "comp",
      ],
      ["shortcuts", "Keyboard shortcuts", { action: "app.keyboardShortcuts" }],
      ["commands", "All commands…", { surface: "Commands" }],
    ],
  ],
];

export function installActions(
  page: CraftPage,
  space: CraftWorkspace,
  access: Access,
) {
  let clear: (() => void) | undefined;
  let running = false;
  let hasComp = false,
    hasLayer = false,
    hasFootage = false;
  const outputs = new Outputs(space, refreshMenu);

  function refreshMenu(count: number) {
    const source = access.source();
    if (
      !source?.uri?.startsWith("ws-file://") ||
      source.uri !== space.resourceUri ||
      /[?#]/.test(source.uri)
    ) {
      clear?.();
      clear = undefined;
      return;
    }
    const current = () =>
      source === access.source() && source.uri === space.resourceUri;
    const actions: FileAction[] = [];
    function register(
      item: Omit<FileAction, "run">,
      edit: boolean,
      run: () => unknown,
    ) {
      if (edit && !access.editable()) return;
      actions.push({
        ...item,
        disabled: running || item.disabled,
        run: async () => {
          if (
            running ||
            !current() ||
            item.disabled ||
            (edit && !access.editable())
          )
            return;
          running = true;
          outputs.refresh();
          try {
            const doc = z
              .object({ path: z.string().nullable() })
              .parse(await page.docInspect());
            if (
              !current() ||
              doc.path !== (source?.imported ? null : source?.path)
            )
              throw Error("Return to the linked project first.");
            if (edit && !access.editable())
              throw Error("This project is read-only.");
            if (typeof document !== "undefined") {
              document
                .getElementById("effectcraft_canvas")
                ?.focus({ preventScroll: true });
            }
            await run();
          } catch (error) {
            if (current())
              space.notice(
                error instanceof Error ? error.message : String(error),
              );
          } finally {
            running = false;
            outputs.refresh();
          }
        },
      });
    }
    if (source.media) {
      register(
        {
          id: "project-media",
          icon: "import",
          label: "Import",
          placement: "toolbar",
        },
        true,
        () => picker(page, space, access),
      );
    }
    for (const [menu, entries] of groups) {
      const primary = menu === "New layer" || menu === "Render queue";
      for (const [id, label, route, need] of entries) {
        const disabled =
          need === "layer" ? !hasLayer : need === "comp" ? !hasComp : false;
        register(
          {
            id,
            label,
            menu,
            disabled,
            placement: primary ? "toolbar" : undefined,
            menuIcon:
              menu && entries[0]?.[0] === id ? menuIcons[menu] : undefined,
            icon: commandIcons[id] ?? (menu ? menuIcons[menu] : "settings"),
          },
          true,
          () => page.request("ui.workSystem", { ...route, path: source.path }),
        );
      }
    }
    if (source.media)
      register(
        {
          id: "relink",
          label: "Relink footage…",
          icon: "fileSearch",
          disabled: !hasFootage,
        },
        true,
        () => picker(page, space, access, true),
      );
    if (count)
      actions.push({
        id: "retry-save",
        icon: "refresh",
        label: `Retry save (${count})`,
        disabled: running,
        run: () => {
          if (!running && current()) return outputs.retry();
        },
      });
    for (const [id, label] of outputTypes) {
      const queued = id !== "png" && id !== "copy";
      if (id === "copy" && source.reason) continue;
      register(
        {
          id,
          label,
          group: "export",
          icon:
            id === "copy"
              ? "file"
              : id === "png" || id === "sequence"
                ? "image"
                : "video",
          disabled: id !== "copy" && !hasComp,
        },
        queued,
        () =>
          createOutput(
            page,
            outputs,
            source.name ?? source.path.slice(1),
            id,
            source.uri,
          ),
      );
    }
    clear = setFileActions("effectcraft", actions);
  }
  return {
    outputs,
    refresh: () => outputs.refresh(),
    selection(comp: boolean, layer: boolean, footage: boolean) {
      if (comp === hasComp && layer === hasLayer && footage === hasFootage)
        return;
      hasComp = comp;
      hasLayer = layer;
      hasFootage = footage;
      outputs.refresh();
    },
  };
}
