import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

const storageKey = "vectorcraft.editor.v1";

// Never persist the full prefs export. It also contains device paths, scripts,
// dictionaries, recovery data and settings that change save semantics.
const switches = [
  "animatedZoom",
  "antiAliasedArtwork",
  "antiAliasedBitmaps",
  "alignmentGuides",
  "anchorPathLabels",
  "autoCollapseIconPanels",
  "autoSizeAreaType",
  "boundingBoxWhileMovingAndDrawing",
  "constrainProportions",
  "constructionGuides",
  "curvatureRubberBand",
  "deleteKeepsPathsJoined",
  "disableAutoAddDelete",
  "distanceGuides",
  "doubleClickAddsAnchorPoints",
  "doubleClickToIsolate",
  "escapeDeselects",
  "fadeRegionOutsideArtboard",
  "fontNamesInEnglish",
  "fontPreview",
  "fontSamplesOnWhite",
  "gridsInBack",
  "highlightAnchorsOnHover",
  "highlightSubstitutedFonts",
  "holdToolKeys",
  "interpolateControlPoints",
  "largeTabs",
  "lockGuidesByDefault",
  "measurementLabels",
  "objectHighlighting",
  "objectSelectionByPathOnly",
  "penRubberBand",
  "realTimeDrawing",
  "scaleCorners",
  "scaleStrokes",
  "scrubNumericFields",
  "showArtboardShadows",
  "showHandlesMultipleAnchors",
  "showPixelGrid",
  "showToolTips",
  "smoothBitmaps",
  "snapPerpendicular",
  "snapTangent",
  "spacingGuides",
  "toolGroupLabels",
  "transformToolsGuides",
  "usePreciseCursors",
  "usePreviewBounds",
  "zoomToSelection",
  "zoomWithMouseWheel",
];
const numbers = [
  "anchorSize",
  "gridSubdivisions",
  "gridlineEvery",
  "keyboardIncrement",
  "selectionTolerance",
  "snapToPointTolerance",
  "snappingTolerance",
];
const settings = z.object({
  ...Object.fromEntries(switches.map((k) => [k, z.boolean().optional()])),
  ...Object.fromEntries(
    numbers.map((k) => [k, z.number().finite().optional()]),
  ),
});
const options = z.object({
  grid: z.boolean(),
  rulers: z.boolean(),
  smartGuides: z.boolean(),
  boundingBox: z.boolean(),
  controlBar: z.boolean(),
});
const stored = z.object({ values: settings, view: options });
const view = z.object({
  ui: z.object({
    control_bar: z.boolean(),
    view: z.object({
      rulers: z.boolean(),
      grid: z.boolean(),
      smart_guides: z.boolean(),
      bounding_box: z.boolean(),
    }),
  }),
});
export async function captureSettings(page: CraftPage) {
  const [prefs, screen] = await Promise.all([
    page.execute("prefs.get", {}),
    page.uiInspect({}),
  ]);
  const { ui } = view.parse(screen);
  return {
    values: z.object({ prefs: settings }).parse(prefs).prefs,
    view: {
      grid: ui.view.grid,
      rulers: ui.view.rulers,
      smartGuides: ui.view.smart_guides,
      boundingBox: ui.view.bounding_box,
      controlBar: ui.control_bar,
    },
  };
}
export async function restoreSettings(
  page: CraftPage,
  workspace: CraftWorkspace,
) {
  const raw = workspace.preferences.getItem(storageKey);
  if (!raw) return;
  const { values, view } = stored.parse(JSON.parse(raw));
  if (Object.keys(values).length)
    await page.execute("prefs.set", { values, documentUnits: false });
  await page.request("ui.set", view);
}

export async function trackSettings(
  page: CraftPage,
  workspace: CraftWorkspace,
) {
  try {
    await restoreSettings(page, workspace);
  } catch {
    workspace.notice("VectorCraft couldn't restore your editor settings.");
  }
  let last = JSON.stringify(await captureSettings(page).catch(() => null));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  let warned = false;
  async function capture() {
    const n = ++sequence;
    try {
      const json = JSON.stringify(await captureSettings(page));
      if (n !== sequence || last === json) return;
      workspace.preferences.setItem(storageKey, json);
      last = json;
    } catch {
      if (!warned)
        workspace.notice("VectorCraft couldn't remember your editor settings.");
      warned = true;
    }
  }
  function later() {
    clearTimeout(timer);
    timer = setTimeout(() => void capture(), 350);
  }
  for (const event of ["pointerup", "keyup", "change"])
    window.addEventListener(event, later, true);
  window.addEventListener("blur", () => void capture());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) void capture();
  });
}
