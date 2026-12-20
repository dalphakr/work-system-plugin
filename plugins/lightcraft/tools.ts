import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import {
  type Extension,
  exportFormats,
  exportImage,
  exportPreference,
  notice,
} from "./output.ts";
import { canvas } from "./page-events.ts";
import type { Recipe } from "./recipes.ts";
import type { Photo } from "./session.ts";

function bar() {
  let element = document.getElementById("lightcraft-tools");
  if (!element) {
    element = document.createElement("div");
    element.id = "lightcraft-tools";
    element.className = "lightcraft-tools";
    document.getElementById("craft-stage")?.before(element);
  }
  return element;
}

export function resetView() {
  bar().replaceChildren();
  document.getElementById("lightcraft-pan")?.remove();
  for (const box of document.querySelectorAll<HTMLDialogElement>(
    ".lightcraft-photos",
  ))
    box.close();
}

function outputTools(
  page: CraftPage,
  reference: (() => void) | undefined,
  recipe: boolean,
) {
  const actions = document.createElement("div");
  const pick = document.createElement("button");
  pick.textContent = recipe ? "Choose photo" : "Add photo";
  pick.onclick = () => reference?.();
  if (reference) actions.append(pick);
  if (typeof window.workSystemCraft?.exportFile === "function") {
    const format = document.createElement("select");
    format.ariaLabel = "Export format";
    for (const [ext, title] of Object.entries(exportFormats))
      format.add(new Option(title, ext));
    format.value = exportPreference(window.workSystemCraft);
    format.onchange = () => {
      try {
        window.workSystemCraft.preferences.setItem(
          "lightcraft.export",
          format.value,
        );
      } catch {
        notice("Couldn't remember the selected export format.");
      }
    };
    const button = document.createElement("button");
    button.textContent = "Export image";
    button.title =
      "Save a separate image of the selected photo without source metadata";
    button.onclick = async () => {
      button.disabled = true;
      try {
        await exportImage(page, format.value as Extension);
      } catch (error) {
        notice(error instanceof Error ? error.message : String(error));
      } finally {
        button.disabled = false;
      }
    };
    actions.append(format, button);
  }
  return { actions, pick };
}

export function libraryTools(
  photo: Photo,
  page: CraftPage,
  reference: (() => void) | undefined,
) {
  const info = document.createElement("span");
  info.role = "status";
  info.textContent =
    "Adjustments and library links are saved locally. Originals stay unchanged.";
  const file = document.createElement("span");
  file.textContent = [
    photo.format,
    `${photo.width} × ${photo.height}`,
    photo.previewOnly ? "Embedded preview" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const { actions } = outputTools(page, reference, false);
  bar().replaceChildren(file, info, actions);
}

export function recipeTools(
  page: CraftPage,
  items: Recipe[],
  choose: (index: number) => Promise<void>,
  reference: (() => void) | undefined,
) {
  const tools = bar();
  const list = document.createElement("select");
  list.ariaLabel = "Preset";
  for (const [i, item] of items.entries()) {
    list.add(new Option(item.name || item.id || `Preset ${i + 1}`, String(i)));
  }
  const title = document.createElement("span");
  title.textContent = list.options[0]?.text ?? "";
  const info = document.createElement("span");
  info.role = "status";
  const { actions, pick: change } = outputTools(page, reference, true);
  const message = reference
    ? typeof window.workSystemCraft?.remember === "function"
      ? "Develop settings save to this file. Project photo links stay local."
      : "Only develop settings are saved. Reference photos stay in this tab."
    : "Project photos are unavailable. Using a sample photo.";
  info.textContent = message;
  let selected = 0;
  async function run(action: () => Promise<void>) {
    list.disabled = change.disabled = true;
    try {
      await action();
      selected = list.selectedIndex;
      info.textContent = message;
    } catch (error) {
      list.selectedIndex = selected;
      info.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      list.disabled = change.disabled = false;
    }
  }
  list.onchange = () => void run(() => choose(list.selectedIndex));
  tools.replaceChildren(items.length > 1 ? list : title, info, actions);
  return (index: number) => {
    list.selectedIndex = selected = index;
  };
}

export function setProtected(active: boolean) {
  // There is no undo depth for catalog operations in the web API. Stop
  // pointer edits at the surface instead of guessing from history.list.
  canvas().style.pointerEvents = active ? "none" : "";
  bar().classList.toggle("protected", active);
}

// The web build has no read-only loupe. Keep its image, rendering and
// navigation, while only exposing viewport operations to the protected file.
export function photoTools(photo: Photo, page: CraftPage) {
  const info = document.createElement("span");
  info.textContent = [
    photo.format,
    [photo.width, photo.height].join(" × "),
    photo.previewOnly ? "Embedded preview" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (photo.previewOnly) info.title = photo.previewOnly;
  const zoom = document.createElement("select");
  zoom.ariaLabel = "Photo zoom";
  for (const level of [
    "Fit",
    "Fill",
    "50%",
    "100%",
    "200%",
    "400%",
    "800%",
    "1600%",
  ])
    zoom.add(new Option(level, level.toLowerCase()));
  zoom.onchange = () => {
    const value = zoom.value;
    void page.execute("view.navigate", {
      zoom: value.endsWith("%")
        ? { percent: Number.parseInt(value, 10) }
        : value,
      pan: [0.5, 0.5],
    });
  };
  bar().append(info, zoom);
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
