import { z } from "zod";
import type { FileAction } from "../craft-kit/menu.ts";

// The guest retains the target. Only the public descriptions go to the host.
// Theme identities and explicit RGB identities can share the same display color.
const currentColor = z.number().int().min(-1).max(69).nullable();
export const sheetMenu = z.object({
  target: z.string(),
  busy: z.boolean(),
  undo: z.boolean(),
  redo: z.boolean(),
  frozen: z.boolean(),
  protected: z.boolean(),
  bold: z.boolean(),
  italic: z.boolean(),
  underline: z.boolean(),
  strike: z.boolean(),
  wrap: z.boolean(),
  text: currentColor,
  fill: currentColor,
  colors: z.array(z.string().regex(/^#[0-9A-F]{6}$/i)).length(70),
});
export type SheetMenu = z.infer<typeof sheetMenu>;
type Item = Omit<FileAction, "run">;
type Icon = NonNullable<Item["icon"]>;

const labels = [
  "Background 1",
  "Text 1",
  "Background 2",
  "Text 2",
  "Accent 1",
  "Accent 2",
  "Accent 3",
  "Accent 4",
  "Accent 5",
  "Accent 6",
];
const tones = [
  "",
  ", lighter 80%",
  ", lighter 60%",
  ", lighter 40%",
  ", darker 25%",
  ", darker 50%",
];

function palette(item: Item, state: SheetMenu): Item[] {
  const text = item.id === "text-color";
  const current = text ? state.text : state.fill;
  const root = {
    menu: item.menu,
    placement: item.placement,
    menuPath: [
      {
        label: item.label,
        icon: text ? "baseline" : "paintBucket",
        separator: item.separator,
      },
    ],
  } as const;
  return [
    {
      ...root,
      id: `${item.id}-reset`,
      label: text ? "Automatic" : "No fill",
      swatch: text ? "#000000" : "none",
      checked: current === -1,
    },
    ...state.colors.map((swatch, i) => ({
      ...root,
      id: `${item.id}-${i}`,
      label:
        i < 60
          ? (labels[i % 10] ?? "") +
            (tones[Math.floor(i / 10)] ?? "") +
            " " +
            swatch
          : `Standard ${swatch}`,
      swatch,
      swatchGroup: i < 60 ? "Theme colors" : "Standard colors",
      separator: i === 0,
      checked: i === current,
    })),
    {
      ...root,
      id: `${item.id}-more`,
      label: "More colors…",
      icon: "palette",
      separator: true,
    },
  ];
}

// These are the same presets exposed by the ribbon. Keep the detailed editors
// available at the end of their corresponding groups.
const children = {
  borders: [
    ["bottom", "Bottom border"],
    ["top", "Top border"],
    ["left", "Left border"],
    ["right", "Right border"],
    ["none", "No border"],
    ["all", "All borders"],
    ["outside", "Outside borders"],
    ["thickOutside", "Thick outside borders"],
    ["doubleBottom", "Bottom double border"],
    ["thickBottom", "Thick bottom border"],
    ["topBottom", "Top and bottom border"],
    ["topThickBottom", "Top and thick bottom border"],
    ["topDoubleBottom", "Top and double bottom border"],
    ["inside", "Inside borders"],
    ["more", "More borders…"],
  ],
  alignment: [
    ["left", "Align left"],
    ["center", "Center"],
    ["right", "Align right"],
    ["top", "Top align"],
    ["middle", "Middle align"],
    ["bottom", "Bottom align"],
    ["wrap", "Wrap text"],
    ["more", "Format cell alignment…"],
  ],
  freeze: [
    ["panes", "Freeze panes"],
    ["row", "Freeze top row"],
    ["column", "Freeze first column"],
    ["none", "Unfreeze panes"],
  ],
} as const;

function choices(
  item: Item,
  key: keyof typeof children,
  icon: Icon,
  state: SheetMenu,
): Item[] {
  return children[key].map(([suffix, label]) => ({
    id: `${key}-${suffix}`,
    label,
    placement: item.placement,
    menu: item.menu,
    menuPath: [{ label: item.label, icon }],
    icon: suffix === "more" ? "tableProperties" : icon,
    separator: suffix === "more" || (key === "alignment" && suffix === "top"),
    checked: suffix === "wrap" ? state.wrap : undefined,
    disabled: key === "freeze" && suffix === "none" && !state.frozen,
  }));
}

const hints = { bold: "⌘B", italic: "⌘I", underline: "⌘U", strike: "⇧⌘X" };
const glyph = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strike: "strikethrough",
} as const;

export function menuItems(commands: Item[], state: SheetMenu): Item[] {
  return commands.flatMap((item): Item[] => {
    const id = item.id;
    switch (id) {
      case "undo":
      case "redo":
        return [{ ...item, disabled: !state[id] }];
      case "bold":
      case "italic":
      case "underline":
      case "strike":
        return [
          {
            ...item,
            menuRow: "icons",
            menuIcon: id === "bold" ? "letterText" : undefined,
            icon: glyph[id],
            checked: state[id],
            shortcut: hints[id],
          },
        ];
      case "text-color":
      case "fill-color":
        return palette(item, state);
      case "borders":
        return choices(item, id, "grid2x2", state);
      case "alignment":
        return choices(item, id, "textAlignStart", state);
      case "freeze":
        return choices(item, id, "snowflake", state);
      case "conditional":
        return [{ ...item, icon: "palette" }];
      case "format-cells":
        return [{ ...item, icon: "tableProperties", shortcut: "⌘1" }];
      case "clear-formats":
        return [{ ...item, icon: "removeFormatting" }];
      case "sort-asc":
        return [{ ...item, menuIcon: "table2", icon: "arrowDownAZ" }];
      case "sort-desc":
        return [{ ...item, icon: "arrowDownZA" }];
      case "filter":
        return [{ ...item, icon: "listFilter", shortcut: "⇧⌘F" }];
      case "validation":
        return [{ ...item, icon: "listChecks" }];
      case "names":
        return [{ ...item, icon: "tag" }];
      case "find":
        return [{ ...item, icon: "replace" }];
      case "page-setup":
        return [{ ...item, icon: "fileCog" }];
      case "protect":
        return [
          {
            ...item,
            icon: "lockKeyhole",
            id: state.protected ? "unprotect" : "protect",
            label: state.protected ? "Unprotect sheet…" : item.label,
          },
        ];
      case "tools":
        return [{ ...item, icon: "panelsTopLeft" }];
      default:
        return [item];
    }
  });
}
