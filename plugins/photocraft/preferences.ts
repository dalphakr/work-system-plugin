import { z } from "zod";

// Keep only the non-secret editing sections of PhotoCraft's preference file.
// In particular omit paths, history, action bindings and integrations.
const values = z
  .record(
    z.string(),
    z.union([
      z.string().max(120),
      z.boolean(),
      z.number(),
      z.array(z.number()).max(4),
    ]),
  )
  .catch({});
const sections = z.object({
  interface: z
    .object({
      appearanceMode: z.enum(["dark", "light", "auto"]).optional(),
      darkTheme: z.string().max(80).optional(),
      lightTheme: z.string().max(80).optional(),
      density: z.string().max(32).optional(),
      canvasColor: z.string().max(40).optional(),
      canvasCustomColor: z.string().max(32).optional(),
      canvasBorder: z.string().max(32).optional(),
      uiFontSize: z.string().max(16).optional(),
      uiScale: z.union([z.string(), z.number()]).optional(),
      showCanvasDots: z.boolean().optional(),
      showTooltips: z.boolean().optional(),
      clipThumbnailsToLayerBounds: z.boolean().optional(),
      notificationAutoHide: z.boolean().optional(),
      notificationDurationSeconds: z.number().optional(),
    })
    .catch({}),
  cursors: values.optional(),
  unitsAndRulers: values.optional(),
  transparencyAndGamut: values.optional(),
  guidesGridAndSlices: values.optional(),
});
const key = "photocraft.preferences";
function settings(text: string | null) {
  try {
    return sections.parse(JSON.parse(text ?? "{}"));
  } catch {
    return { interface: {} };
  }
}

export function editorPreferences(storage: Storage | undefined, dark: boolean) {
  const restored = settings(storage?.getItem(key) ?? null);
  // PhotoCraft's web build uses the desktop command registry for shortcuts.
  // These are session-only alternate chords for the WebShell commands.
  const state = new Map([
    [
      key,
      JSON.stringify({
        ...restored,
        // Work System owns recent files, updates and the document title.
        general: {
          autoShowHomeScreen: false,
          automaticallyCheckUpdates: false,
        },
        workspace: { enableNarrowOptionsBar: true },
        interface: {
          ...restored.interface,
          appearanceMode: dark ? "dark" : "light",
          showHomeRecentFiles: false,
          showFileNameInTitle: false,
          language: "en",
        },
        alternateShortcuts: {
          "file.export.quickExportAsPng": ["Alt+Shift+F8"],
          "layer.smartObjects.replaceContents": ["Alt+Shift+F10"],
        },
      }),
    ],
  ]);
  return {
    getItem: (name: string) => state.get(name) ?? null,
    setItem(name: string, value: string) {
      state.set(name, value);
      if (name === key) storage?.setItem(key, JSON.stringify(settings(value)));
    },
    removeItem(name: string) {
      state.delete(name);
      if (name === key) storage?.removeItem(name);
    },
  };
}
