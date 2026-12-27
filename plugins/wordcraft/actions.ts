import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import type { FileAction } from "../craft-kit/menu.ts";
import { notice, screen } from "./screen.ts";

type Item = [
  id: string,
  label: string,
  icon?: FileAction["icon"],
  detail?: Pick<
    FileAction,
    "separator" | "menuIcon" | "shortcut" | "presentation"
  >,
];
const insert: Item[] = [
  ["table", "Table", "table", { separator: true, menuIcon: "plus" }],
  ["picture", "Picture…", "imagePlus"],
  [
    "page-break",
    "Page break",
    "separatorHorizontal",
    { separator: true, shortcut: "⌘↩" },
  ],
  ["footnote", "Footnote", "asterisk", { shortcut: "⌥⌘F" }],
  ["contents", "Table of contents", "tableOfContents"],
  ["header", "Header and footer", "panelTop"],
];
const format: Item[] = [
  ["style", "Paragraph style", "text", { menuIcon: "letterText" }],
  ["alignment", "Alignment…"],
  ["spacing", "Line spacing…"],
  ["bullets", "Bulleted list"],
  ["numbering", "Numbered list"],
  ["outdent", "Decrease indent"],
  ["indent", "Increase indent"],
  ["font", "Font…"],
];
const review: Item[] = [
  ["track", "Track changes", "pen", { menuIcon: "bookCheck" }],
  ["accept-all", "Accept all changes"],
  ["reject-all", "Reject all changes"],
  ["spelling", "Spelling and grammar"],
  ["language", "Language…"],
  ["comments", "Document comments"],
  ["review-tools", "More review tools"],
];
const tools: Item[] = [
  ["find", "Find and replace", "replace"],
  ["outline", "Outline", "listTree"],
  ["ruler", "Show ruler", "ruler"],
  ["page-setup", "Page setup…", "fileCog"],
  ["tools", "All editing tools", "settings"],
  ["footer", "Footer"],
  ["insert-tools", "More insert tools"],
  ["commands", "Search commands…"],
  ["info", "Document information"],
  ["options", "Options…", "settings"],
  ["new", "New from template…", "plus"],
  ["open", "Open temporary document…", "file"],
  ["recover", "Recover documents…", "refresh"],
];

let access: ((readOnly: boolean) => void) | undefined;
let lastReadOnly = true;
let syncTools: ((expanded: boolean) => void) | undefined;

// Native tab clicks, keyboard shortcuts and Close tools share the inspected
// state. Only the current document can change its host menu.
export function syncEditingTools(
  page: CraftPage,
  doc: number,
  collapsed: boolean | undefined,
) {
  if (
    collapsed !== undefined &&
    screen.page === page &&
    screen.id === doc &&
    !screen.preview
  )
    syncTools?.(!collapsed);
}
export function restoreAccess() {
  access?.(lastReadOnly);
}
export function applyAccess(readOnly: boolean) {
  lastReadOnly = readOnly;
  access?.(readOnly);
}
export function detachActions() {
  access = undefined;
  syncTools = undefined;
}

/** Do not expose an editing action until the kit has checked the current
 * revision and the engine has acknowledged the matching document id. */
export async function attachActions(
  page: CraftPage,
  doc: number,
  publish: (commands: FileAction[]) => void,
) {
  let locked = true;
  let expanded = false;
  let requested: boolean | undefined;
  let serial = 0;
  const current = () =>
    access === update &&
    !screen.preview &&
    page === screen.page &&
    doc === screen.id;
  const invoke = (action: string, extra: Record<string, unknown> = {}) =>
    page.execute("ui.workSystem", { action, doc, ...extra });
  const menu = (items: Item[], name?: string, toolbar = true): FileAction[] =>
    items.map(([id, label, icon, detail]) => {
      const view = id === "outline" || id === "find" || id === "ruler";
      return {
        id,
        label: locked && id === "find" ? "Find…" : label,
        ...(icon ? { icon } : {}),
        ...detail,
        ...(name ? { menu: name } : {}),
        ...(toolbar ? { placement: "toolbar" as const } : {}),
        disabled: locked && !view,
        async run() {
          if (!current() || screen.switching || (locked && !view)) return;
          const version = serial;
          const shown = await page.uiInspect({});
          if (!current() || screen.switching || version !== serial) return;
          if (!isActive(shown, doc)) {
            notice(
              "Return to the project document and close any dialog first.",
            );
            return;
          }
          // The engine checks the id again as the request leaves its queue.
          globalThis.document
            ?.getElementById("wordcraft_canvas")
            ?.focus({ preventScroll: true });
          const result = await invoke(id);
          if (
            current() &&
            version === serial &&
            result &&
            typeof result === "object" &&
            "expanded" in result &&
            typeof result.expanded === "boolean"
          )
            setExpanded(result.expanded);
        },
      };
    });
  const render = () =>
    publish([
      ...menu([
        ["undo", "Undo", "undo", { presentation: "icon" }],
        ["redo", "Redo", "redo", { presentation: "icon" }],
      ]),
      ...(expanded
        ? []
        : [
            ...menu(insert, "Insert"),
            ...menu(format, "Format"),
            ...menu(review, "Review"),
          ]),
      // The host supplies the Tools submenu for secondary actions.
      ...menu(
        expanded ? tools.filter(([id]) => id !== "tools") : tools,
        undefined,
        false,
      ),
    ]);
  function setExpanded(next: boolean) {
    if (!current() || next === expanded || (next && locked)) return;
    expanded = next;
    render();
  }
  function update(next: boolean) {
    if (!current() || requested === next) return;
    requested = next;
    const version = ++serial;
    if (next) {
      locked = true;
      expanded = false;
      render();
    }
    void invoke("access", { readOnly: next })
      .then((result) => {
        if (!current() || version !== serial) return;
        if (
          !result ||
          typeof result !== "object" ||
          !("readOnly" in result) ||
          result.readOnly !== next
        )
          throw new Error("The editor did not confirm access.");
        if (locked !== next) {
          locked = next;
          render();
        }
      })
      .catch(() => {
        if (!current() || version !== serial) return;
        requested = undefined;
        locked = true;
        render();
        notice("Docs couldn't confirm editing access. Reopen the document.");
      });
  }
  access = update;
  syncTools = setExpanded;
  await invoke("mount");
  if (current()) render();
}

function isActive(value: unknown, doc: number) {
  if (
    !value ||
    typeof value !== "object" ||
    !("documents" in value) ||
    !Array.isArray(value.documents)
  )
    return false;
  if (
    "dialogs" in value &&
    Array.isArray(value.dialogs) &&
    value.dialogs.length
  )
    return false;
  return value.documents.some(
    (item) => item?.active === true && item.id === doc,
  );
}
