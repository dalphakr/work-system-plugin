import { type FileIcon, legacyIcon } from "./menu-icons.ts";

/** Commands are scoped to one open document. Only descriptions leave this sandbox. */
export type FileAction = {
  id: string;
  label: string;
  icon?: FileIcon;
  /** A dropdown can use a different icon from its first command. */
  menuIcon?: FileIcon;
  /** Noninteractive text above the first command of a dropdown. */
  menuCaption?: string;
  checked?: boolean;
  shortcut?: string;
  counter?: { current: number; total: number };
  menuValue?: string;
  group?: "tools" | "export";
  /** Primary actions may occupy the host's single file header. */
  placement?: "toolbar" | "center";
  /** Start a toolbar group or separate rows within an open menu. */
  separator?: boolean;
  /** Keep the ordinary menu as a fallback for hosts without a center slot. */
  navigation?:
    | "previous"
    | "next"
    | { menu: string; name: string; current: number; total: number };
  presentation?: "icon" | "label";
  /** Actions sharing a label open from the same menu. */
  menu?: string;
  disabled?: boolean;
  run: (value?: number) => unknown;
};

/** Serialize only the public description. The document retains its handlers. */
export function describeFileAction(action: FileAction, legacy = false) {
  const { id, label, group, icon, disabled, placement, menu, presentation } =
    action;
  const base = {
    id,
    label,
    group,
    icon,
    disabled,
    placement,
    menu,
    presentation,
  };
  if (legacy) {
    if (placement === "center") base.placement = "toolbar";
    base.icon = legacyIcon(icon);
    return base;
  }
  const {
    navigation,
    separator,
    checked,
    shortcut,
    menuIcon,
    menuCaption,
    counter,
    menuValue,
  } = action;
  // Structured clone preserves undefined keys. Older strict hosts must never
  // see an extension that this action did not request.
  const item = {
    ...base,
    ...(separator !== undefined && { separator }),
    ...(checked !== undefined && { checked }),
    ...(shortcut && { shortcut }),
    ...(menuIcon && { menuIcon }),
    ...(menuCaption && { menuCaption }),
  };
  if (!navigation)
    return {
      ...item,
      ...(counter && { counter }),
      ...(menuValue && { menuValue }),
    };
  const center = { ...item, placement: "center" };
  if (typeof navigation === "string")
    return {
      ...center,
      menu: undefined,
      icon: navigation,
      presentation: "icon",
    };
  const { current, total, name } = navigation;
  return {
    ...center,
    menu: navigation.menu,
    menuValue: name,
    counter: { current, total },
  };
}

export function needsMenuFallback(action: FileAction) {
  return !!(
    action.menuIcon ||
    action.menuCaption ||
    action.counter ||
    action.menuValue ||
    action.navigation ||
    action.placement === "center" ||
    legacyIcon(action.icon) !== action.icon
  );
}

/** Validate the one optional parameter against the current registration. */
export function acceptsFileAction(
  action: FileAction,
  value: unknown,
  legacy = false,
) {
  if (action.disabled) return false;
  if (!action.counter || legacy) return value === undefined;
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= action.counter.total
  );
}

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
