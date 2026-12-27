import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import type { FileAction } from "../craft-kit/menu.ts";
import { notice, screen } from "./screen.ts";

type Item = [
  id: string,
  label: string,
  icon?: FileAction["icon"],
  detail?: Pick<
    FileAction,
    | "separator"
    | "menuIcon"
    | "shortcut"
    | "presentation"
    | "menuPath"
    | "menuCell"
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
  ["style", "Paragraph style", "pilcrow", { menuIcon: "letterText" }],
  ["alignment", "Alignment…", "textAlignStart"],
  ["spacing", "Line spacing…", "moveVertical"],
  ["bullets", "Bulleted list", "list", { separator: true, shortcut: "⇧⌘L" }],
  ["numbering", "Numbered list", "listOrdered"],
  ["outdent", "Decrease indent", "listIndentDecrease", { shortcut: "⇧⌘M" }],
  ["indent", "Increase indent", "listIndentIncrease", { shortcut: "⌘M" }],
  ["font", "Font…", "type", { separator: true, shortcut: "⌘D" }],
];
const review: Item[] = [
  [
    "track",
    "Track changes",
    "filePenLine",
    { menuIcon: "bookCheck", shortcut: "⇧⌘E" },
  ],
  ["accept-all", "Accept all changes", "checkCheck"],
  ["reject-all", "Reject all changes", "circleX"],
  ["spelling", "Spelling and grammar", "spellCheck", { separator: true }],
  ["language", "Language…", "languages"],
  ["comments", "Document comments", "messageSquareText", { separator: true }],
  ["review-tools", "More review tools", "panelsTopLeft"],
];
const tools: Item[] = [
  ["find", "Find and replace", "replace"],
  ["outline", "Outline", "listTree"],
  ["ruler", "Show ruler", "ruler"],
  ["page-setup", "Page setup…", "fileCog"],
  ["tools", "All editing tools", "panelsTopLeft"],
  ["insert-tools", "More insert tools", "panelsTopLeft"],
  ["footer", "Footer", "panelBottom"],
  ["commands", "Search commands…", "command"],
  ["info", "Document information", "info"],
  ["options", "Options…", "settings"],
  ["new", "New from template…", "filePlus2"],
  ["open", "Open temporary document…", "folderOpen"],
  ["recover", "Recover documents…", "archiveRestore"],
];

const table = [{ label: "Table", icon: "table" }] as const;
const quick = [
  ...table,
  { label: "Quick tables", icon: "layoutTemplate" },
] as const;
const cells: Item[] = Array.from({ length: 80 }, (_, i) => {
  const column = 1 + (i % 10),
    row = 1 + Math.floor(i / 10);
  const size = `${column}x${row}`;
  return [
    `table-${size}`,
    `${size} table`,
    undefined,
    {
      menuPath: table,
      menuCell: { column, row },
      ...(i === 0 ? { separator: true, menuIcon: "plus" } : {}),
    },
  ];
});
const nestedInsert: Item[] = [
  ...cells,
  ["table", "Insert table…", "table", { menuPath: table, separator: true }],
  ["draw-table", "Draw table", "penLine", { menuPath: table }],
  [
    "from-text",
    "Convert text to table…",
    "tableProperties",
    { menuPath: table },
  ],
  ["quick-tabular", "Tabular list", "table", { menuPath: quick }],
  ["quick-matrix", "Matrix", "table", { menuPath: quick }],
  ["quick-calendar", "Calendar", "table", { menuPath: quick }],
  ...insert.slice(1),
];

export const workspaceMenu = z.object({
  disabled: z.array(z.string()),
  checked: z.array(z.string()),
  styles: z.array(z.tuple([z.string(), z.string()])),
  style: z.string().nullable(),
  busy: z.boolean(),
  reading: z.boolean(),
});
type State = z.infer<typeof workspaceMenu>;

// Host-reserved labels cannot be menu commands. A style with one of
// these names remains available in the unfiltered Styles pane.
const reserved =
  /^(?:new tab|open in|open with|split (?:view|right)|print|save now|save a copy|open comments|copy (?:path|link)|reveal in finder|open on github|open in default app)(?:…|\.{3})?$/i;
function nestedFormat(styles: Map<string, string>, state?: State): Item[] {
  const style = [{ label: "Paragraph style", icon: "pilcrow" }] as const;
  const align = [{ label: "Alignment", icon: "textAlignStart" }] as const;
  const spacing = [{ label: "Line spacing", icon: "moveVertical" }] as const;
  const entries: Item[] = [];
  for (const [id, label] of state?.styles ?? []) {
    // Only short display names cross the host boundary. The original style
    // key stays in this adapter. More styles remain in the document pane.
    if (
      !label.trim() ||
      reserved.test(label.trim()) ||
      label.length > 64 ||
      /[\p{Cc}\p{Cf}]/u.test(label)
    )
      continue;
    const key = `style-${styles.size}`;
    styles.set(key, id);
    entries.push([key, label, "pilcrow", { menuPath: style }]);
    if (entries.length === 64) break;
  }
  entries.push([
    "style",
    "Styles…",
    "panelsTopLeft",
    { menuPath: style, separator: entries.length > 0 },
  ]);
  const first = entries[0];
  if (first) first[3] = { ...first[3], menuIcon: "letterText" };
  return [
    ...entries,
    [
      "align-left",
      "Align left",
      "textAlignStart",
      { menuPath: align, shortcut: "⌘L" },
    ],
    [
      "align-center",
      "Center",
      "textAlignStart",
      { menuPath: align, shortcut: "⌘E" },
    ],
    [
      "align-right",
      "Align right",
      "textAlignStart",
      { menuPath: align, shortcut: "⌘R" },
    ],
    [
      "align-justify",
      "Justify",
      "textAlignStart",
      { menuPath: align, shortcut: "⌘J" },
    ],
    [
      "alignment",
      "Paragraph…",
      "pilcrow",
      { menuPath: align, separator: true },
    ],
    ...["1", "1.15", "1.5", "2", "2.5", "3"].map(
      (value): Item => [
        `spacing-${value.replace(".", "-")}`,
        value,
        "moveVertical",
        { menuPath: spacing },
      ],
    ),
    [
      "space-before",
      "Add space before paragraph",
      "moveVertical",
      { menuPath: spacing, separator: true },
    ],
    [
      "space-after",
      "Remove space after paragraph",
      "moveVertical",
      { menuPath: spacing },
    ],
    ["spacing", "Line spacing options…", "pilcrow", { menuPath: spacing }],
    ...format.slice(3),
  ];
}

let access: ((readOnly: boolean) => void) | undefined;
let lastReadOnly = true;
let syncTools: ((expanded: boolean, state?: State) => void) | undefined;

// Native tab clicks, keyboard shortcuts and Close tools share the inspected
// state. Only the current document can change its host menu.
export function syncEditingTools(
  page: CraftPage,
  doc: number,
  collapsed: boolean | undefined,
  state?: State,
) {
  if (
    collapsed !== undefined &&
    screen.page === page &&
    screen.id === doc &&
    !screen.preview
  )
    syncTools?.(!collapsed, state);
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
  publish: (commands: FileAction[], legacy: FileAction[]) => void,
) {
  let locked = true;
  let state: State | undefined;
  let styles = new Map<string, string>();
  let running = false;
  function disabled(id: string, view: boolean, menu = state) {
    const key = id.startsWith("table-")
      ? "table-cell"
      : id.startsWith("style-")
        ? "style-pick"
        : id;
    return Boolean(
      menu?.busy ||
        (locked && !view) ||
        (menu?.reading && !view && id !== "tools") ||
        menu?.disabled.includes(key),
    );
  }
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
      const style = styles.get(id);
      const view = id === "outline" || id === "find" || id === "ruler";
      return {
        id,
        label: locked && id === "find" ? "Find…" : label,
        ...(icon ? { icon } : {}),
        ...detail,
        ...(name ? { menu: name } : {}),
        ...(toolbar ? { placement: "toolbar" as const } : {}),
        disabled: disabled(id, view),
        checked:
          (style !== undefined
            ? style === state?.style
            : state?.checked.includes(id)) || undefined,
        async run() {
          if (
            !current() ||
            screen.switching ||
            running ||
            disabled(id, view) ||
            styles.get(id) !== style
          )
            return;
          running = true;
          try {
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
            if (styles.get(id) !== style || disabled(id, view)) return;
            const live = workspaceMenu.safeParse(
              shown && typeof shown === "object" && "workspaceMenu" in shown
                ? shown.workspaceMenu
                : undefined,
            ).data;
            if (
              live &&
              (disabled(id, view, live) ||
                (style !== undefined &&
                  !live.styles.some(([key]) => key === style)))
            ) {
              setExpanded(expanded, live);
              return;
            }
            const result =
              style === undefined
                ? await invoke(id)
                : await invoke("style-pick", { style });
            if (
              current() &&
              version === serial &&
              result &&
              typeof result === "object" &&
              "expanded" in result &&
              typeof result.expanded === "boolean"
            )
              setExpanded(result.expanded);
            // A host-side activation need not produce a guest pointerup or
            // dirty event (for example, toggling the ruler).
            if (live && current() && version === serial) {
              const refreshed = await page.uiInspect({}).catch(() => undefined);
              if (
                current() &&
                version === serial &&
                refreshed &&
                typeof refreshed === "object" &&
                "workspaceMenu" in refreshed
              ) {
                const next = workspaceMenu.safeParse(
                  refreshed.workspaceMenu,
                ).data;
                if (next) setExpanded(expanded, next);
              }
            }
          } finally {
            running = false;
          }
        },
      };
    });
  const list = (legacy: boolean) => [
    ...menu([
      ["undo", "Undo", "undo", { presentation: "icon" }],
      ["redo", "Redo", "redo", { presentation: "icon" }],
    ]),
    ...(expanded
      ? []
      : [
          ...menu(legacy ? insert : nestedInsert, "Insert"),
          ...menu(legacy ? format : nestedFormat(styles, state), "Format"),
          ...menu(review, "Review"),
        ]),
    // The host supplies the Tools submenu for secondary actions.
    ...menu(
      expanded ? tools.filter(([id]) => id !== "tools") : tools,
      undefined,
      false,
    ),
  ];
  function render() {
    styles = new Map();
    publish(list(false), list(true));
  }
  function setExpanded(next: boolean, snapshot = state) {
    if (
      !current() ||
      (next === expanded && JSON.stringify(state) === JSON.stringify(snapshot))
    )
      return;
    state = snapshot;
    expanded = next && !locked;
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
  const mounted = await invoke("mount");
  if (mounted && typeof mounted === "object" && "menu" in mounted)
    state = workspaceMenu.safeParse(mounted.menu).data;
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
