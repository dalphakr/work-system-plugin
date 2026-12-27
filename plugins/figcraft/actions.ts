import type { FileAction } from "../craft-kit/menu.ts";

// Keep host callbacks closed over a known action, never over a command name or
// arbitrary arguments supplied by the parent. Rust checks the archive UID again.
const designTools = [
  [
    "Move",
    [
      ["move", "Move"],
      ["hand", "Hand"],
      ["scale", "Scale"],
    ],
  ],
  [
    "Frame",
    [
      ["frame", "Frame"],
      ["section", "Section"],
      ["slice", "Slice"],
    ],
  ],
  [
    "Rectangle",
    [
      ["rectangle", "Rectangle"],
      ["line", "Line"],
      ["arrow", "Arrow"],
      ["ellipse", "Ellipse"],
      ["polygon", "Polygon"],
      ["star", "Star"],
    ],
  ],
  [
    "Pen",
    [
      ["pen", "Pen"],
      ["pencil", "Pencil"],
      ["shapeBuilder", "Shape builder"],
    ],
  ],
] as const;

export function editorActions(
  board: boolean,
  writable: boolean,
  compact: boolean,
  run: (action: string, needsEdit: boolean) => Promise<void>,
) {
  const actions: FileAction[] = [];
  function add(
    id: string,
    label: string,
    options: Pick<
      FileAction,
      "icon" | "menu" | "placement" | "presentation"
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

  if (!board) {
    if (!compact) {
      for (const [menu, items] of designTools) {
        for (const [id, label] of items) {
          add(
            id,
            label,
            {
              placement: "toolbar",
              menu,
              presentation: "icon",
              icon: (
                {
                  Move: "cursor",
                  Frame: "frame",
                  Rectangle: "rectangle",
                  Pen: "path",
                } as const
              )[menu],
            },
            true,
          );
        }
      }
      add(
        "text",
        "Text",
        { placement: "toolbar", icon: "type", presentation: "icon" },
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
    add("design", "Design mode", { menu: "Mode" });
    add("draw", "Draw mode", { menu: "Mode", icon: "pencil" }, true);
    add("prototype", "Prototype mode", { menu: "Mode" });
    add(
      "motion",
      "Toggle animation timeline",
      { menu: "Mode", icon: "video" },
      true,
    );
    add("dev", "Dev mode", { menu: "Mode" });
    add("comment", "Add canvas comment", { menu: "Design tools" }, true);
    add("annotation", "Annotation", { menu: "Design tools" }, true);
  } else {
    add("timer", "Timer", {}, true);
  }
  add("commands", "Editor commands");
  add("quick", "Quick actions", { icon: "find" });
  add("history", "Version history");
  add("variables", "Local variables");
  add("check", "Find hard-coded values", { icon: "find" });
  add("comments", "Show or hide canvas comments");
  if (!compact) add("minimize", "Toggle side panels");
  add("preferences", "Preferences…", { icon: "settings" });
  return actions;
}
