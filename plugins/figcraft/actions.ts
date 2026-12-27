import type { FileAction } from "../craft-kit/menu.ts";

// Keep host callbacks closed over a known action, never over a command name or
// arbitrary arguments supplied by the parent. Rust checks the archive UID again.
const designTools = [
  [
    "Move",
    [
      ["move", "Move", "cursor"],
      ["hand", "Hand", "move"],
      ["scale", "Scale", "scaling"],
    ],
  ],
  [
    "Frame",
    [
      ["frame", "Frame", "frame"],
      ["section", "Section", "squareDashed"],
      ["slice", "Slice", "scissors"],
    ],
  ],
  [
    "Rectangle",
    [
      ["rectangle", "Rectangle", "rectangleHorizontal"],
      ["line", "Line", "slash"],
      ["arrow", "Arrow", "moveUpRight"],
      ["ellipse", "Ellipse", "circle"],
      ["polygon", "Polygon", "triangle"],
      ["star", "Star", "star"],
    ],
  ],
  [
    "Pen",
    [
      ["pen", "Pen", "path"],
      ["pencil", "Pencil", "pencil"],
      ["shapeBuilder", "Shape builder", "squaresUnite"],
    ],
  ],
] as const;

export function editorActions(
  board: boolean,
  writable: boolean,
  compact: boolean,
  run: (action: string, needsEdit: boolean) => Promise<void>,
  tool?: string,
  bindings: Readonly<Record<string, string>> = {},
) {
  const actions: FileAction[] = [];
  function add(
    id: string,
    label: string,
    options: Pick<
      FileAction,
      | "icon"
      | "menu"
      | "placement"
      | "presentation"
      | "menuIcon"
      | "checked"
      | "shortcut"
    > = {},
    needsEdit = false,
  ) {
    if (needsEdit && !writable) return;
    actions.push({
      id,
      label,
      ...options,
      run: () => run(id, needsEdit),
    });
  }

  function hint(id: string) {
    const value = bindings[id];
    return value && /^(?:[A-Z]|[⌘⌥⇧⌃]{1,4}[A-Z0-9])$/.test(value)
      ? value
      : undefined;
  }
  if (!board) {
    if (!compact) {
      for (const [menu, items] of designTools) {
        for (const [id, label, icon] of items) {
          add(
            id,
            label,
            {
              placement: "center",
              checked: tool === id,
              menu,
              presentation: "icon",
              icon,
              ...(id === items[0][0] ? { menuIcon: icon } : {}),
              shortcut: hint(id),
            },
            true,
          );
        }
      }
      add(
        "text",
        "Text",
        {
          placement: "center",
          checked: tool === "text",
          shortcut: hint("text"),
          icon: "type",
          presentation: "icon",
        },
        true,
      );
      add(
        "textOnPath",
        "Text on a path",
        { menu: "Design tools", icon: "text" },
        true,
      );
      add("document", "Document", { menu: "Design tools", icon: "file" }, true);
    }
    add("present", "Present prototype", { placement: "toolbar", icon: "play" });
    add("preview", "Toggle prototype preview", { icon: "play" });
    add("design", "Design mode", {
      menu: "Mode",
      menuIcon: "appWindow",
      icon: "shapes",
    });
    add("draw", "Draw mode", { menu: "Mode", icon: "pencil" }, true);
    add("prototype", "Prototype mode", { menu: "Mode", icon: "workflow" });
    add(
      "motion",
      "Toggle animation timeline",
      { menu: "Mode", icon: "video" },
      true,
    );
    add("dev", "Dev mode", { menu: "Mode", icon: "codeXml" });
    add(
      "comment",
      "Add canvas comment",
      { menu: "Design tools", icon: "messageSquareText" },
      true,
    );
    add(
      "annotation",
      "Annotation",
      { menu: "Design tools", icon: "penLine" },
      true,
    );
  } else {
    add("timer", "Timer", { icon: "timer" }, true);
  }
  add("commands", "Editor commands", { icon: "command" });
  add("quick", "Quick actions", { icon: "zap" });
  add("history", "Version history", { icon: "history" });
  add("variables", "Local variables", { icon: "variable" });
  add("check", "Find hard-coded values", { icon: "scanSearch" });
  add("comments", "Show or hide canvas comments", { icon: "messagesSquare" });
  if (!compact) add("minimize", "Toggle side panels", { icon: "panelRight" });
  add("preferences", "Preferences…", { icon: "slidersHorizontal" });
  return actions;
}
