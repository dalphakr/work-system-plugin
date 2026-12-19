// 07 PB-16: the shell's shortcuts (02 S-80, S-81) go to the host, not the
// screen. The host's frame script (apps/web/src/features/plugins/guest-input.js)
// passes a shortcut the screen left unhandled. egui stops every key it gets,
// handled or not, so the kit keeps these keys from the app and lets them reach
// that script. The list follows hostShortcut there. Escape stays with the app,
// which cancels a cell input or closes a dialog with it.

type Key = Pick<
  KeyboardEvent,
  "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(
  (n) => `Digit${n}`,
);
const commandKeys = new Set([
  "KeyT",
  "KeyW",
  "KeyR",
  "KeyY",
  "KeyK",
  "KeyN",
  "KeyJ",
  "KeyS",
  "Comma",
  "Backslash",
  "BracketLeft",
  "BracketRight",
  ...digits,
]);
const shiftCommandKeys = new Set([
  "KeyT",
  "KeyI",
  "KeyC",
  "KeyJ",
  "BracketLeft",
  "BracketRight",
]);

/** Whether a key is a Work System shortcut the host runs for the frame. */
export function hostShortcut(event: Key) {
  const { code, metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey } = event;
  // The web app uses Ctrl+Alt for Cmd (02 S-81).
  const command = meta || (ctrl && alt);
  if (ctrl && !meta && !alt)
    return (code === "KeyT" && !shiftKey) || digits.includes(code);
  if (!command) return false;
  if (code === "ArrowLeft" || code === "ArrowRight") return alt;
  return (shiftKey ? shiftCommandKeys : commandKeys).has(code);
}
