import type { FileAction } from "../craft-kit/menu.ts";
import type { Embedded, Recent, Reference } from "./workspace.ts";

type Command = readonly [
  id: string,
  label: string,
  menu?: string,
  icon?: FileAction["icon"],
];

// The host receives local file-action ids. Only the closed set below can be
// submitted to this guest's native dispatcher, without arbitrary parameters.
export const headerCommands: readonly Command[] = [
  ["edit.undo", "Undo", undefined, "undo"],
  ["edit.redo", "Redo", undefined, "redo"],
  ["image.imageSize", "Image size…", "Image", "scaling"],
  ["image.canvasSize", "Canvas size…", "Image", "maximize"],
  ["image.rotation.arbitrary", "Rotate canvas…", "Image", "rotateCw"],
  [
    "image.imageRotation.flipCanvasHorizontal",
    "Flip canvas horizontal",
    "Image",
    "flipHorizontal",
  ],
  ["select.all", "Select all", "Select", "squareDashed"],
  ["select.deselect", "Deselect", "Select", "squareDashedMousePointer"],
  ["select.inverse", "Inverse", "Select", "contrast"],
  ["select.colorRange", "Color range…", "Select", "palette"],
  ["select.selectAndMask", "Select and mask…", "Select", "blend"],
  ["select.editInQuickMaskMode", "Quick mask", "Select", "scan"],
  ["filter.blur.gaussianBlur", "Gaussian blur…", "Filter", "haze"],
  ["filter.sharpen.smartSharpen", "Smart sharpen…", "Filter", "focus"],
  ["filter.noise.addNoise", "Add noise…", "Filter", "grid3x3"],
  ["filter.distort.ripple", "Ripple…", "Filter", "waves"],
  ["view.rulers", "Rulers", "View", "ruler"],
  ["view.show.guides", "Guides", "View", "frame"],
  ["view.snap", "Snap", "View", "magnet"],
  ["view.show.pixelGrid", "Pixel grid", "View", "grid2x2"],
  ["layer.flattenImage", "Flatten image", undefined, "layers2"],
  ["window.panel.actions", "Actions", undefined, "play"],
  ["edit.keyboardShortcuts", "Keyboard shortcuts…", undefined, "keyboard"],
  ["more", "More commands…", undefined, "settings"],
];

export function commandItems(
  enabled: ReadonlySet<string>,
  run: (id: string) => void,
): FileAction[] {
  return headerCommands.map(([id, label, menu, icon]) => ({
    id: id.replaceAll(".", "-").toLowerCase(),
    label,
    menu,
    group: "tools",
    placement: id === "edit.undo" || id === "edit.redo" ? "toolbar" : undefined,
    presentation: id === "edit.undo" || id === "edit.redo" ? "icon" : undefined,
    menuIcon:
      menu === "Image"
        ? "image"
        : menu === "Select"
          ? "squareDashed"
          : menu === "Filter"
            ? "wand"
            : menu === "View"
              ? "grid3x3"
              : undefined,
    icon,
    disabled: !enabled.has(id),
    run: () => {
      if (enabled.has(id)) run(id);
    },
  }));
}

// Only identify an embedded layer when the recorded blob and the currently
// authorized project reference agree. Never match by display name alone.
export function layerSources(
  embedded: Embedded[],
  records: Recent[],
  refs: Reference[],
): [number, string, boolean][] {
  const result: [number, string, boolean][] = [];
  for (const layer of embedded) {
    if (!Number.isSafeInteger(layer.id)) continue;
    const matches = records.filter((record) => record.blob === layer.blob);
    if (matches.length !== 1) continue;
    const source = refs.find((ref) => ref.item.resourceUri === matches[0]?.uri);
    if (source) result.push([layer.id, source.item.path, source.changed]);
  }
  return result;
}
