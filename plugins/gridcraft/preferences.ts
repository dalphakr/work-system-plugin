import { z } from "zod";

// GridCraft 0.20.0 also serializes recent paths, the author's name and custom
// dictionary. Keep only display and editing preferences on this device.
const ui = z
  .object({
    ribbonCollapsed: z.boolean(),
    formulaBarExpanded: z.boolean(),
    formulaBarLines: z.number().int(),
    statusBar: z.boolean(),
    animations: z.boolean(),
    autocomplete: z.boolean(),
    highlightActiveRow: z.boolean(),
    interfaceScale: z.number().int(),
  })
  .partial();
const editing = z
  .object({
    enterDirection: z.enum(["down", "right", "up", "left", "none"]),
    autocomplete: z.boolean(),
    defaultFont: z.string(),
    defaultFontSize: z.number(),
    sheetsInNewWorkbook: z.number().int(),
    r1c1: z.boolean(),
    formulaBar: z.boolean(),
    statusBar: z.record(z.string(), z.boolean()),
  })
  .partial();

function filtered(key: string, text: string | null) {
  const schema =
    key === "gridcraft.ui" ? ui : key === "gridcraft.prefs" ? editing : null;
  if (!schema || !text) return null;
  try {
    return JSON.stringify(schema.parse(JSON.parse(text)));
  } catch {
    return null;
  }
}

export function gridPreferences(store?: Pick<Storage, "getItem" | "setItem">) {
  return {
    getItem(key: string) {
      return filtered(key, store?.getItem(key) ?? null);
    },
    setItem(key: string, text: string) {
      const value = filtered(key, text);
      if (value !== null) store?.setItem(key, value);
    },
  };
}
