// Craft apps have no view-only mode, so a read-only screen keeps the input
// that edits from the app, and undoes what still got through, such as a
// ribbon click.

type Key = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
>;

const moves = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Tab",
  "Enter",
  "Escape",
]);
// Copy, select all, find, go to, and selecting around the active cell.
const commandKeys = new Set(["c", "a", "f", "g", ".", "[", "]", " "]);
const editKeys = new Set([
  "Backspace",
  "Delete",
  "F2",
  "F3",
  "F7",
  "F11",
  "Process",
]);

/** Whether a key would change the document in a grid or canvas app. */
export function editsOnKey(event: Key) {
  if (event.isComposing) return true;
  const { key } = event;
  if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta")
    return false;
  if (event.metaKey || event.ctrlKey)
    return !(moves.has(key) || commandKeys.has(key.toLowerCase()));
  if (moves.has(key)) return false;
  // Shift+Space selects the row.
  if (key === " ") return !event.shiftKey;
  return key.length === 1 || editKeys.has(key);
}

/** A shortcut like "Cmd+Shift+S" as the key and modifiers it needs. */
export function shortcutMatcher(shortcuts: readonly string[]) {
  const parsed = shortcuts
    .flatMap((value) => value.split(/\s+\/\s+/))
    .flatMap((shortcut) => {
      const parts = shortcut
        .trim()
        .split("+")
        .map((part) => part.trim());
      const key = parts.pop()?.toLowerCase();
      if (!key) return [];
      const mods = new Set(parts.map((part) => part.toLowerCase()));
      // Never turn an unknown modifier into a plain printable key.
      if (
        parts.some(
          (part) =>
            !["cmd", "ctrl", "mod", "shift", "alt"].includes(
              part.toLowerCase(),
            ),
        )
      )
        return [];
      return [
        {
          key,
          command: mods.has("cmd") || mods.has("ctrl") || mods.has("mod"),
          shift: mods.has("shift"),
          alt: mods.has("alt"),
        },
      ];
    });
  return (event: Key) =>
    parsed.some(
      (shortcut) =>
        shortcut.key === event.key.toLowerCase() &&
        shortcut.command === (event.metaKey || event.ctrlKey) &&
        shortcut.shift === event.shiftKey &&
        shortcut.alt === event.altKey,
    );
}

type Guarded = {
  /** How many steps the app can undo now. */
  undoDepth: () => Promise<number>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** Tells the member the file is read-only. */
  notice: () => void;
  editsOnKey: (event: KeyboardEvent) => boolean;
};

const blocked = [
  "paste",
  "cut",
  "drop",
  "compositionstart",
  "compositionupdate",
  "compositionend",
  "beforeinput",
  "input",
];
const inputs = ["pointerup", "keyup", "dragend", "touchend"];

export class ReadOnlyGuard {
  private active = false;
  private depth?: number;
  private timer?: ReturnType<typeof setTimeout>;
  private noticed = 0;
  private checking?: Promise<void>;
  private readonly abort = new AbortController();

  constructor(private readonly app: Guarded) {
    const options = { capture: true, signal: this.abort.signal };
    for (const type of blocked)
      window.addEventListener(type, (event) => this.block(event), options);
    for (const type of inputs)
      window.addEventListener(type, () => this.later(), options);
  }

  /** Starts or stops guarding. Undo depth is measured when guarding starts. */
  async set(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    clearTimeout(this.timer);
    this.depth = undefined;
    if (active) {
      const depth = await this.app.undoDepth().catch(() => undefined);
      if (this.active) this.depth = depth;
    }
  }

  /** Checks for an edit that got past the keys, such as from the app's menus. */
  check() {
    if (!this.active) return Promise.resolve();
    this.checking ??= this.revert().finally(() => {
      this.checking = undefined;
    });
    return this.checking;
  }

  dispose() {
    this.abort.abort();
    clearTimeout(this.timer);
  }

  /**
   * Whether the app must not get this key. The key still reaches the host,
   * so its shortcuts such as Close Tab keep working.
   */
  holdsKey(event: KeyboardEvent) {
    if (!this.active || !this.app.editsOnKey(event)) return false;
    // A plain key would type into the app's text input.
    if (!event.metaKey && !event.ctrlKey) event.preventDefault();
    this.tell();
    return true;
  }

  private block(event: Event) {
    if (!this.active) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "compositionupdate" && event.type !== "compositionend")
      this.tell();
  }

  private later() {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), 150);
  }

  private tell() {
    const now = Date.now();
    if (now - this.noticed < 2000) return;
    this.noticed = now;
    this.app.notice();
  }

  private async revert() {
    const depth = this.depth;
    if (depth === undefined) return;
    let current = await this.app.undoDepth();
    if (current === depth) return;
    this.tell();
    // Undo what was added, or redo what an undo took away.
    for (let step = 0; step < 100 && this.active && current !== depth; step++) {
      if (current > depth) await this.app.undo();
      else await this.app.redo();
      const next = await this.app.undoDepth();
      if (next === current) break;
      current = next;
    }
  }
}
