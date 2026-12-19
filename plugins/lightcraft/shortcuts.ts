// v0.23.0 menus/ui_commands.rs and engine/src/cmd/xmp.rs. The web command
// entry accepts IDs but has no equivalent of the desktop command registry.
export const fileCommands = [
  { id: "file.addPhotos", shortcut: "Cmd+Shift+I" },
  { id: "app.openLibrary", shortcut: "Cmd+O" },
  { id: "app.quit", shortcut: "Cmd+Q" },
  { id: "dialog.newAlbum", shortcut: "Cmd+N" },
  { id: "dialog.print", shortcut: "Cmd+P" },
  { id: "photo.saveMetadataToFile", shortcut: "Cmd+S" },
  { id: "photo.editInPhotoCraft", shortcut: "Cmd+Shift+E" },
  { id: "photo.editInExternal", shortcut: "Cmd+Alt+E" },
  { id: "app.exportPrevious", shortcut: "Cmd+Alt+Shift+E" },
  { id: "app.showInFinder", shortcut: "Cmd+R" },
];

// Browsing keys for the kit's read-only guard. Keep ratings, flags, edits
// and Undo away from read-only documents, even when the loupe has focus.
export function editsOnKey(event: KeyboardEvent) {
  if (event.isComposing) return true;
  const key = event.key.toLowerCase();
  if (["shift", "meta", "control", "alt", "escape", "tab"].includes(key))
    return false;
  if (event.metaKey || event.ctrlKey)
    return !["c", "a", "f", "i", "=", "-", "0"].includes(key);
  return ![
    "arrowleft",
    "arrowright",
    "arrowdown",
    "arrowup",
    "home",
    "end",
    "pageup",
    "pagedown",
    " ",
    "z",
    "d",
    "g",
    "y",
    "\\",
    "j",
    "f",
    "i",
    "/",
    "=",
    "-",
  ].includes(key);
}
