import type { FileAction } from "../craft-kit/menu.ts";

type Icon = NonNullable<FileAction["icon"]>;
type Entry = readonly [command: string, label: string, icon?: Icon];

// Only these local ids are published. The parent never supplies an engine
// command, path, selected page, URL or document id.
const annotate: Entry[] = [
  ["comment.highlight", "Highlight", "highlighter"],
  ["comment.underline", "Underline", "underline"],
  ["comment.strikeout", "Strikethrough", "strikethrough"],
  ["comment.note", "Note", "stickyNote"],
  ["comment.ink", "Draw", "pen"],
  ["color", "Color", "palette"],
  ["comment.list", "PDF annotations", "messagesSquare"],
];
const fill: Entry[] = [
  ["sign.fill.text", "Add text", "type"],
  ["sign.fill.signature", "Add signature", "signature"],
  ["sign.fill.initials", "Add initials", "caseUpper"],
  ["sign.fill.check", "Checkmark"],
  ["sign.fill.cross", "Cross"],
  ["sign.fill.dot", "Dot"],
  ["sign.fill.line", "Line"],
  ["sign.fill.date", "Date"],
  ["sign", "Manage signatures…", "settings"],
];
const insert: Entry[] = [
  ["page.insert_blank", "Blank page", "filePlus2"],
  ["page.insert", "Pages from a PDF…", "files"],
  ["comment.stamp", "Stamp…", "stamp"],
];
const pagesActions: Entry[] = [
  ["page.rotate", "Rotate page", "rotate"],
  ["page.crop", "Crop pages…", "crop"],
  ["page.delete", "Delete page…", "fileX2"],
  ["page.extract", "Extract pages…", "fileOutput"],
  ["page.organize", "Organize pages", "layoutGrid"],
  ["pages-panel", "Toggle thumbnails", "panelRight"],
];
const protect: Entry[] = [
  ["redact.mark", "Redact", "eraser"],
  ["redact.apply", "Apply redactions…"],
  ["redact.clear", "Clear redaction marks"],
  ["protect.password", "Protect with password…", "lockKeyhole"],
  ["protect.remove_hidden", "Remove hidden information…"],
  ["form.prepare", "Prepare form", "textCursorInput"],
  ["protect.properties", "Security properties…", "shield"],
];
const view: Entry[] = [
  ["view.first_page", "First page"],
  ["view.previous_page", "Previous page"],
  ["view.next_page", "Next page"],
  ["view.last_page", "Last page"],
  ["view.layout.single", "Single page"],
  ["view.layout.two_up", "Two-page view"],
  ["view.continuous", "Continuous scrolling"],
  ["view.hand_tool", "Hand tool"],
  ["view.select_tool", "Select", "cursor"],
];
const zoomOut: Entry = ["view.zoom.out", "Zoom out", "zoomOut"];
const zoomIn: Entry = ["view.zoom.in", "Zoom in", "zoomIn"];
const zoomOptions: Entry[] = [
  ["view.zoom.actual_size", "Actual size", "scan"],
  ["view.zoom.page_level", "Fit page", "maximize"],
  ["view.zoom.fit_width", "Fit width", "expand"],
  ["custom-zoom", "Custom zoom…", "zoomIn"],
];
const create: Entry[] = [
  ["create.blank", "New blank PDF", "plus"],
  ["create.images", "PDF from images…", "image"],
  ["create.file", "PDF from file…"],
  ["create.clipboard", "PDF from clipboard"],
  ["page.combine", "Combine files…"],
];
const output: Entry[] = [
  ["file.save_as", "PDF (.pdf)", "file"],
  ["optimize.reduce", "Compressed PDF (.pdf)", "file"],
  ["export.text", "Text (.txt)", "text"],
  ["png", "PNG images (.png)", "image"],
  ["jpeg", "JPEG images (.jpg)", "image"],
  ["tiff", "TIFF images (.tiff)", "image"],
  ["export.all_images", "Embedded images…", "image"],
  ["comment.export", "PDF annotations (.xfdf)", "file"],
];

export interface ActionContext {
  page: number;
  pages: number;
  zoom: number;
  width: number;
  writable: boolean;
  tool: string;
  mode: string;
  selectedAnnotation?: string;
  disabled: ReadonlySet<string>;
  invoke(command: string, page?: number): Promise<void>;
}

const history: Entry[] = [
  ["edit.undo", "Undo", "undo"],
  ["edit.redo", "Redo", "redo"],
];
const annotationTools: Record<string, string> = {
  Highlight: "highlight",
  Underline: "underline",
  StrikeOut: "strikeout",
  Text: "note",
  Ink: "ink",
};
type Group = Pick<
  FileAction,
  | "placement"
  | "menu"
  | "menuIcon"
  | "menuValue"
  | "separator"
  | "presentation"
  | "group"
>;
export function pdfActions(context: ActionContext): FileAction[] {
  const actions: FileAction[] = [];
  const { page, pages, width, tool, mode, selectedAnnotation } = context;
  const active =
    tool === "select" && selectedAnnotation
      ? annotationTools[selectedAnnotation]
      : tool;
  const add = (entries: Entry[], options: Group = {}) => {
    for (const [index, [command, label, icon]] of entries.entries()) {
      const gate = ["png", "jpeg", "tiff"].includes(command)
        ? "export.image"
        : command === "color"
          ? "comment.highlight"
          : command;
      const counter = command === "page-and-zoom";
      const checked =
        options.menu === "Annotate"
          ? command === `comment.${active}`
          : options.menu === "Fill & Sign"
            ? (tool.startsWith("fill-") &&
                command === `sign.fill.${tool.slice(5)}`) ||
              (mode === "Sign" &&
                command === "sign" &&
                !tool.startsWith("fill-"))
            : false;
      const shortcut =
        command === "edit.undo"
          ? "⌘Z"
          : command === "edit.redo"
            ? "⇧⌘Z"
            : command === "edit.find"
              ? "⌘F"
              : undefined;
      actions.push({
        id: `pdf-${command.replaceAll(".", "-").replaceAll("_", "-")}`,
        label,
        icon,
        group: "tools",
        ...options,
        ...(counter && { counter: { current: page, total: pages } }),
        ...(index === 0 &&
          (options.menu === "Annotate" || options.menu === "Fill & Sign") && {
            menuCaption: "Saved in this PDF",
          }),
        menuIcon: index === 0 ? options.menuIcon : undefined,
        separator:
          (index === 0 && options.separator) ||
          command === "comment.note" ||
          command === "color" ||
          undefined,
        ...(checked && { checked }),
        ...(shortcut && { shortcut }),
        disabled: context.disabled.has(gate),
        run: (value) => {
          if (
            value !== undefined &&
            (!counter ||
              !Number.isSafeInteger(value) ||
              value < 1 ||
              value > pages)
          )
            return;
          return context.invoke(command, value);
        },
      });
    }
  };
  const center = width > 600;
  const buttons = width > 1000;
  if (center) {
    add([["page-and-zoom", "Page number"]], { placement: "center" });
    if (buttons)
      add([zoomOut], {
        placement: "center",
        presentation: "icon",
        separator: true,
      });
    add(buttons ? zoomOptions : [zoomOut, zoomIn, ...zoomOptions], {
      placement: "center",
      menu: "Zoom options",
      menuValue: `${Math.round(context.zoom)}%`,
      separator: buttons ? undefined : true,
    });
    if (buttons) add([zoomIn], { placement: "center", presentation: "icon" });
  }
  if (context.writable)
    add(
      history,
      width >= 900 ? { placement: "toolbar", presentation: "icon" } : {},
    );
  add([["edit.find", "Find in PDF", "find"]], {
    placement: "toolbar",
    presentation: "icon",
    separator: true,
  });
  if (context.writable) {
    add(annotate, {
      menu: "Annotate",
      menuIcon: "highlighter",
      placement: "toolbar",
      separator: true,
    });
    add(fill, {
      menu: "Fill & Sign",
      menuIcon: "signature",
      placement: "toolbar",
    });
    add(insert, { menu: "Insert", menuIcon: "plus" });
    add(pagesActions, { menu: "Pages", menuIcon: "layoutGrid" });
    add(protect, { menu: "Protect", menuIcon: "shield" });
    add([["ocr.recognize", "Recognize text", "scanText"]]);
  } else {
    add([
      ["pages-panel", "Toggle thumbnails", "panelRight"],
      ["comment.list", "PDF annotations", "messagesSquare"],
    ]);
  }
  add([["file.properties", "Document properties", "info"]]);
  add(center ? view : [...view, zoomOut, zoomIn, ...zoomOptions], {
    menu: "View",
  });
  if (context.writable) {
    add(create, { menu: "Create PDF", menuIcon: "filePlus2" });
    add([
      ["edit", "Edit PDF", "pencil"],
      ["convert", "Convert", "file"],
      ["tools", "All PDF tools", "settings"],
      ["quick-tools", "Toggle quick tools", "settings"],
      ["view.palette", "Find tools and commands…", "find"],
      ["app.preferences", "Preferences…", "settings"],
      ["help.shortcuts", "Keyboard shortcuts…", "keyboard"],
    ]);
    add(output, { group: "export" });
  }
  return actions;
}
