import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

// The member's CADCraft settings across Work System sessions: what the desktop
// app and the web app keep in their settings (the interface preferences, the
// panel layout and the OPTIONS profile). The web engine can't store them in a
// sandboxed frame, so they go to the host's per-member preferences.

export const preferencesKey = "cadcraft.preferences";
const version = 1;
/** The host keeps at most 512 KiB of preferences per plugin. */
const maxBytes = 256 * 1024;

/**
 * Interface settings (ui.set) kept with the member. Not kept: the theme and
 * language (the host's), file tabs and the in-window menu (the screen's),
 * dialogs, recent files and folders (paths of a desktop).
 */
export const uiKeys = [
  "animations",
  "collapsedGroups",
  "docking",
  "hatchPatterns",
  "hiddenTools",
  "historyLines",
  "propertiesAll",
  "saveFormat",
  "saveVersion",
  "shortcuts",
  "showCommandLine",
  "showLayerList",
  "showPalettes",
  "showStatusBar",
  "showToolbar",
  "showToolsets",
  "showViewcube",
  "systemCursor",
  "toolsetTab",
] as const;

/** OPTIONS entries of the interface's own, besides the profile variables. */
export const optionKeys = [
  "interfaceScale",
  "modelBackground",
  "paperBackground",
  "rightClickCommand",
  "rightClickDefault",
  "rightClickDuration",
  "rightClickEdit",
  "selectionColor",
  "snapMarkerSize",
  "timeSensitiveRightClick",
] as const;

/**
 * Profile variables not kept: SNAPUNIT and GRIDUNIT are in the drawing's
 * header, so restoring them would change the drawing. The others name
 * desktop folders and files or the desktop's automatic saves.
 */
const drawingOrDesktop = new Set([
  "GRIDUNIT",
  "SNAPUNIT",
  "ISAVEBAK",
  "QNEWTEMPLATE",
  "SAVEFILEPATH",
  "SAVETIME",
]);

const json = z.json();
const saved = z.object({
  version: z.literal(version),
  ui: z.record(z.string(), json),
  options: z.record(z.string(), json),
});
export type Saved = z.output<typeof saved>;

/** The settings of ui.inspect and OPTIONS worth keeping. */
export function pick(
  ui: Record<string, unknown>,
  options: Record<string, unknown>,
): Saved {
  const keep = (from: Record<string, unknown>, key: string) =>
    json.safeParse(from[key]);
  const picked: Saved = { version, ui: {}, options: {} };
  for (const key of uiKeys) {
    const value = keep(ui, key);
    if (value.success && value.data !== undefined) picked.ui[key] = value.data;
  }
  for (const key of Object.keys(options).sort()) {
    const profile = /^[A-Z][A-Z0-9_]*$/.test(key) && !drawingOrDesktop.has(key);
    if (!profile && !(optionKeys as readonly string[]).includes(key)) continue;
    const value = keep(options, key);
    if (value.success && value.data !== undefined)
      picked.options[key] = value.data;
  }
  return picked;
}

/** Saved settings, or null for none or ones this version doesn't read. */
export function parse(text: string | null): Saved | null {
  if (!text || text.length > maxBytes) return null;
  try {
    const value = saved.safeParse(JSON.parse(text));
    return value.success ? value.data : null;
  } catch {
    return null;
  }
}

const record = z.record(z.string(), z.unknown());

/**
 * Keeps the member's settings while the File screen runs. In a narrow frame
 * the screen hides the side palettes; `shown` gives what the member had then.
 */
export class Preferences {
  private last?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private queue = Promise.resolve();

  constructor(
    private readonly page: CraftPage,
    private readonly storage: Storage,
    private readonly shown: () => Record<string, boolean>,
  ) {}

  /** Puts back what an earlier session kept; settings the app refuses are skipped. */
  async restore() {
    const kept = parse(this.read());
    if (!kept) return;
    // OPTIONS changes all or nothing, so a value a later version refuses
    // is skipped on its own.
    const options = Object.entries(kept.options);
    try {
      await this.page.execute("options", kept.options);
    } catch {
      for (const [key, value] of options)
        await this.page.execute("options", { [key]: value }).catch(() => {});
    }
    const ui = Object.fromEntries(
      Object.entries(kept.ui).filter(([key]) =>
        (uiKeys as readonly string[]).includes(key),
      ),
    );
    try {
      await this.page.request("ui.set", ui);
    } catch {
      for (const [key, value] of Object.entries(ui))
        await this.page.request("ui.set", { [key]: value }).catch(() => {});
    }
    this.last = JSON.stringify(kept);
  }

  /** Looks at the settings again a moment after the member's input. */
  later() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.queue = this.queue.then(() => this.capture()).catch(() => {});
    }, 1500);
  }

  async capture() {
    const [ui, options] = await Promise.all([
      this.page.uiInspect({}).then((value) => record.parse(value).ui),
      this.page.execute("options", {}),
    ]);
    const picked = pick(
      { ...record.parse(ui), ...this.shown() },
      record.parse(options),
    );
    const text = JSON.stringify(picked);
    if (text === this.last || text.length > maxBytes) return;
    this.storage.setItem(preferencesKey, text);
    this.last = text;
  }

  private read() {
    try {
      return this.storage.getItem(preferencesKey);
    } catch {
      return null;
    }
  }
}
