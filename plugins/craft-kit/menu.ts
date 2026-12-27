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
  /** Contiguous leaves share up to two submenu triggers under menu. */
  menuPath?: readonly { label: string; icon: FileIcon; separator?: boolean }[];
  /** Adjacent icon actions use their labels and shortcuts as tooltips. */
  menuRow?: "icons";
  /** One-based dimensions in a complete row-major block, up to 10 by 8. */
  menuCell?: { column: number; row: number };
  /** A resolved #RRGGBB chip, or "none" for a normal menu row. */
  swatch?: string;
  /** Consecutive color choices sharing a heading form a ten-column palette. */
  swatchGroup?: string;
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
    menuPath,
    menuRow,
    menuCell,
    swatch,
    swatchGroup,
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
      ...(menuPath && {
        menuPath: menuPath.map(({ label, icon, separator }) => ({
          label,
          icon,
          ...(separator !== undefined && { separator }),
        })),
      }),
      ...(menuRow && { menuRow }),
      ...(menuCell && {
        menuCell: { column: menuCell.column, row: menuCell.row },
      }),
      ...(swatch && { swatch }),
      ...(swatchGroup && { swatchGroup }),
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
    action.menuPath ||
    action.menuRow ||
    action.menuCell ||
    action.swatch ||
    action.swatchGroup ||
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

type Registration = { actions: FileAction[]; legacy?: FileAction[] };
const entries = new Map<string, Registration>();
const listeners = new Set<() => void>();
function changed() {
  for (const notify of listeners) notify();
}
/** For dense choices supply the owner's full flat menu, including exports. */
export function setFileActions(
  owner: string,
  actions: FileAction[],
  legacyActions?: FileAction[],
) {
  const current = { actions: actions.slice(), legacy: legacyActions?.slice() };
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
export function fileActions(legacy = false) {
  return Array.from(entries.values()).flatMap((entry) => {
    if (!legacy) return entry.actions;
    return (
      entry.legacy ??
      entry.actions.filter((item) => !item.swatchGroup && !item.menuCell)
    );
  });
}
