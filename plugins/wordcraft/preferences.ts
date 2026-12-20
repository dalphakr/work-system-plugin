import { notice, screen } from "./screen.ts";

// WordCraft's web build keeps its preferences (wordcraft/config.toml) and the
// Normal template (wordcraft.normal, Normal.dotx as base64) in localStorage,
// which the host's opaque sandbox denies. The build points the glue's
// localStorage at this store (build.mjs). The session keeps every key in
// memory. The host keeps the member's preferences and Normal template in
// workSystemCraft.preferences, for this member, workspace and plugin.

const CONFIG = "wordcraft/config.toml";
const NORMAL = "wordcraft.normal";
/** The keys in workSystemCraft.preferences. */
export const KEPT = {
  config: "wordcraft.preferences",
  normal: "wordcraft.normal",
};
/** The largest Normal template kept, in base64 characters, within the host's 512 KiB. */
export const NORMAL_LIMIT = 256 * 1024;
const CONFIG_LIMIT = 64 * 1024;

// Settings that belong to one visit: the host signs with the member's name on
// every visit (and WordCraft rewrites author each frame), File stays closed,
// and recent documents are other files' names that the web build can't open.
const visitKeys = new Set(["author", "backstage", "backstagePage", "recent"]);
// Desktop agent control (ports and folders) has no meaning in the browser.
const visitSections = new Set(["integrations"]);

/** Bracket depth change of a TOML line, outside strings. */
function depthOf(line: string) {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") break;
    else if (c === "[") depth++;
    else if (c === "]") depth--;
  }
  return depth;
}

/**
 * WordCraft's settings file without what belongs to one visit. It is written
 * line by line as WordCraft writes it: keys, then [section] tables.
 */
export function keptConfig(config: string) {
  const kept: string[] = [];
  let section = "";
  let skipping = 0;
  for (const line of config.split("\n")) {
    if (skipping > 0) {
      skipping += depthOf(line);
      continue;
    }
    const table = /^\s*\[\[?([^\]]+)\]\]?\s*$/.exec(line);
    if (table) {
      section = (table[1] ?? "").trim().split(".")[0] ?? "";
      if (!visitSections.has(section)) kept.push(line);
      continue;
    }
    if (visitSections.has(section)) continue;
    const key = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line)?.[1];
    if (!section && key && visitKeys.has(key)) {
      skipping = Math.max(0, depthOf(line.slice(line.indexOf("=") + 1)));
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

function prefs() {
  if (screen.preview) return undefined;
  const host = globalThis.window?.workSystemCraft;
  try {
    return host?.preferences;
  } catch {
    return undefined;
  }
}

function quota(message: string) {
  return new DOMException(message, "QuotaExceededError");
}

// Set the page host's defaults before the first frame, including on upgrades.
// Only replace top-level UI fields. Keep every document and proofing setting.
function editorConfig(config: string | null) {
  const text = config ?? "schema_version = 1";
  const start = text.search(/^\s*\[/m);
  const header = start < 0 ? text : text.slice(0, start);
  return (
    "showDiscord = false\nquickAccessToolbar = false\n" +
    header.replace(
      /^[ \t]*(?:showDiscord|quickAccessToolbar)\s*=.*(?:\n|$)/gm,
      "",
    ) +
    text.slice(header.length)
  );
}

/** The Storage WordCraft's glue gets for window.localStorage. */
export class WordStorage {
  private readonly memory = new Map<string, string>();
  private lastConfig?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private warned = false;

  get length() {
    return this.memory.size;
  }

  key(index: number) {
    return [...this.memory.keys()][index] ?? null;
  }

  clear() {
    this.memory.clear();
  }

  getItem(key: string): string | null {
    const value = this.memory.get(key);
    if (value !== undefined) return value;
    if (key === CONFIG) {
      const kept = prefs()?.getItem(KEPT.config) ?? null;
      const config = kept && kept.length <= CONFIG_LIMIT ? kept : null;
      this.lastConfig = config ?? undefined;
      return screen.preview ? null : editorConfig(config);
    }
    if (key === NORMAL) {
      const kept = prefs()?.getItem(KEPT.normal) ?? null;
      return kept !== null && kept.length <= NORMAL_LIMIT ? kept : null;
    }
    return null;
  }

  setItem(key: string, value: string) {
    const text = String(value);
    if (key === NORMAL) {
      if (text.length > NORMAL_LIMIT)
        throw quota(
          "The Normal template is too large for Work System to keep. Remove pictures from it.",
        );
      try {
        prefs()?.setItem(KEPT.normal, text);
      } catch {
        throw quota("Work System couldn't keep the Normal template.");
      }
      this.memory.set(key, text);
      return;
    }
    this.memory.set(key, text);
    if (key === CONFIG) this.keepLater(text);
  }

  removeItem(key: string) {
    this.memory.delete(key);
    if (key === NORMAL) prefs()?.removeItem(KEPT.normal);
  }

  /** Writes the preferences once they settle. WordCraft rewrites its file often. */
  private keepLater(config: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.keep(config), 400);
  }

  /** Keeps the latest preferences now, when they changed. */
  flush() {
    clearTimeout(this.timer);
    const config = this.memory.get(CONFIG);
    if (config !== undefined) this.keep(config);
  }

  private keep(config: string) {
    const kept = keptConfig(config);
    if (kept === this.lastConfig || kept.length > CONFIG_LIMIT) return;
    const storage = prefs();
    if (!storage) return;
    try {
      storage.setItem(KEPT.config, kept);
      this.lastConfig = kept;
    } catch {
      if (!this.warned) notice("WordCraft couldn't keep your preferences.");
      this.warned = true;
    }
  }
}

declare global {
  var __wordcraftStorage: WordStorage | undefined;
}

/** Gives WordCraft's glue the store. Call before the engine starts. */
export function installStorage() {
  const storage = new WordStorage();
  globalThis.__wordcraftStorage = storage;
  addEventListener("pagehide", () => storage.flush());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) storage.flush();
  });
  return storage;
}
