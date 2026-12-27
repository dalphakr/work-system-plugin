/** Commands are scoped to one open document. Only descriptions leave this sandbox. */
export type FileAction = {
  id: string;
  label: string;
  icon?:
    | "image"
    | "link"
    | "unlink"
    | "refresh"
    | "download"
    | "video"
    | "settings"
    | "cancel"
    | "file"
    | "plus"
    | "undo"
    | "redo"
    | "table"
    | "text"
    | "find"
    | "format"
    | "frame"
    | "cursor"
    | "rectangle"
    | "type"
    | "path"
    | "pen"
    | "pencil"
    | "zoomIn"
    | "zoomOut"
    | "play";
  group?: "tools" | "export";
  /** Primary actions may occupy the host's single file header. */
  placement?: "toolbar";
  presentation?: "icon" | "label";
  /** Actions sharing a label open from the same menu. */
  menu?: string;
  disabled?: boolean;
  run: () => unknown;
};
const entries = new Map<string, FileAction[]>();
const listeners = new Set<() => void>();
function changed() {
  for (const notify of listeners) notify();
}
export function setFileActions(owner: string, actions: FileAction[]) {
  const current = actions.slice();
  entries.set(owner, current);
  changed();
  return () => {
    if (entries.get(owner) !== current) return;
    entries.delete(owner);
    changed();
  };
}
export function observeFileActions(listener: () => void, signal: AbortSignal) {
  listeners.add(listener);
  signal.addEventListener("abort", () => listeners.delete(listener), {
    once: true,
  });
}
export function fileActions() {
  return Array.from(entries.values()).flat();
}
