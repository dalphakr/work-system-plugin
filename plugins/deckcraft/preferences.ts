import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { workspace } from "./outputs.ts";

const key = "deckcraft.view.v1";
// Only non-content settings with corresponding public setters. In particular,
// view.guides can add real guides to a deck, so do not restore that flag.
const settings = z.object({
  ribbonCollapsed: z.boolean(),
  notes: z.boolean(),
  ruler: z.boolean(),
  gridlines: z.boolean(),
  smartGuides: z.boolean(),
  grayscale: z.boolean(),
  presenterView: z.boolean(),
  showKeepCursor: z.boolean(),
  view: z.enum(["normal", "outline", "sorter", "notesPage"]),
  zoom: z.number().min(0.01).max(10).nullable(),
});
export async function restorePreferences(page: CraftPage) {
  const io = workspace();
  if (!io?.preferences) return;
  try {
    const value = io.preferences.getItem(key);
    if (!value) return;
    const parsed = settings.safeParse(JSON.parse(value));
    if (!parsed.success) return;
    const {
      notes,
      ribbonCollapsed,
      view,
      zoom,
      gridlines,
      smartGuides,
      ruler,
      grayscale,
      presenterView,
      showKeepCursor,
    } = parsed.data;
    await Promise.all([
      page.request("ui.set", { notes, ribbonCollapsed, view, zoom }),
      page.execute("view.gridOptions", { gridlines, smartGuides }),
      page.execute("view.ruler", { on: ruler }),
      page.execute("view.grayscale", { on: grayscale }),
      page.execute("show.presenter", { on: presenterView }),
      page.execute("show.keepCursor", { on: showKeepCursor }),
    ]);
  } catch {
    io.notice("Couldn't restore DeckCraft view settings.");
  }
}
export function savePreferences(raw: unknown) {
  const io = workspace();
  if (!io?.preferences) return;
  const value = settings.safeParse(raw);
  if (!value.success) return;
  try {
    const text = JSON.stringify(value.data);
    if (io.preferences.getItem(key) !== text) io.preferences.setItem(key, text);
  } catch {
    io.notice("Couldn't remember DeckCraft view settings.");
  }
}
export function trackPreferences(page: CraftPage) {
  if (typeof window === "undefined" || !workspace()?.preferences) return;
  let timer: number | undefined;
  const record = () => {
    void page
      .uiInspect({})
      .then((raw) =>
        savePreferences(z.object({ ui: z.unknown() }).parse(raw).ui),
      )
      .catch(() => {});
  };
  function later() {
    window.clearTimeout(timer);
    timer = window.setTimeout(record, 200);
  }
  for (const event of ["pointerup", "keyup", "wheel"])
    window.addEventListener(event, later, { capture: true, passive: true });
  window.addEventListener("blur", record);
}
