import type { FileAction } from "../craft-kit/menu.ts";

type Icon = NonNullable<FileAction["icon"]>;
type Entry = readonly [command: string, label: string, icon?: Icon];

// Only these local ids are published. The parent never supplies an engine
// command, path, selected page, URL or document id.
const annotate: Entry[] = [
  ["comment.highlight", "Highlight", "pencil"],
  ["comment.underline", "Underline", "text"],
  ["comment.strikeout", "Strikethrough", "text"],
  ["comment.note", "Note", "file"],
  ["comment.ink", "Draw", "pen"],
  ["color", "Color…", "format"],
  ["comment.list", "PDF annotations", "file"],
];
const fill: Entry[] = [
  ["sign.fill.text", "Add text", "pen"],
  ["sign.fill.signature", "Add signature", "pen"],
  ["sign.fill.initials", "Add initials", "text"],
  ["sign.fill.check", "Checkmark"],
  ["sign.fill.cross", "Cross"],
  ["sign.fill.dot", "Dot"],
  ["sign.fill.line", "Line"],
  ["sign.fill.date", "Date"],
  ["sign", "Manage signatures…", "settings"],
];
const insert: Entry[] = [
  ["page.insert_blank", "Blank page", "plus"],
  ["page.insert", "Pages from a PDF…", "plus"],
  ["comment.stamp", "Stamp…", "pencil"],
];
const pages: Entry[] = [
  ["page.rotate", "Rotate page", "refresh"],
  ["page.crop", "Crop pages…"],
  ["page.delete", "Delete page…", "cancel"],
  ["page.extract", "Extract pages…"],
  ["page.organize", "Organize pages"],
  ["pages-panel", "Toggle thumbnails"],
];
const protect: Entry[] = [
  ["redact.mark", "Redact", "pencil"],
  ["redact.apply", "Apply redactions…"],
  ["redact.clear", "Clear redaction marks"],
  ["protect.password", "Protect with password…"],
  ["protect.remove_hidden", "Remove hidden information…"],
  ["form.prepare", "Prepare form"],
  ["protect.properties", "Security properties…"],
];
const view: Entry[] = [
  ["view.first_page", "First page"],
  ["view.previous_page", "Previous page"],
  ["view.next_page", "Next page"],
  ["view.last_page", "Last page"],
  ["view.zoom.out", "Zoom out", "zoomOut"],
  ["view.zoom.in", "Zoom in", "zoomIn"],
  ["view.zoom.actual_size", "Actual size"],
  ["view.zoom.page_level", "Fit page"],
  ["view.zoom.fit_width", "Fit width"],
  ["view.layout.single", "Single page"],
  ["view.layout.two_up", "Two-page view"],
  ["view.continuous", "Continuous scrolling"],
  ["view.hand_tool", "Hand tool"],
  ["view.select_tool", "Select"],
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
  disabled: ReadonlySet<string>;
  invoke(command: string): Promise<void>;
}

export function pdfActions(context: ActionContext): FileAction[] {
  const actions: FileAction[] = [];
  function add(
    entries: Entry[],
    menu?: string,
    toolbar = false,
    exporting = false,
  ) {
    for (const [command, label, icon] of entries) {
      const gate = ["png", "jpeg", "tiff"].includes(command)
        ? "export.image"
        : command === "color"
          ? "comment.highlight"
          : command;
      actions.push({
        id: `pdf-${command.replaceAll(".", "-").replaceAll("_", "-")}`,
        label,
        icon,
        menu,
        placement: toolbar ? "toolbar" : undefined,
        presentation: command === "page-and-zoom" ? "label" : undefined,
        group: exporting ? "export" : "tools",
        disabled: context.disabled.has(gate),
        run: () => context.invoke(command),
      });
    }
  }
  const wide = context.width >= 900;
  if (context.width > 600) {
    const count = `${context.page} / ${context.pages}`;
    add(
      [["page-and-zoom", `${count} · ${Math.round(context.zoom)}%`, "zoomIn"]],
      undefined,
      true,
    );
  }
  if (context.writable && wide)
    add(
      [
        ["edit.undo", "Undo", "undo"],
        ["edit.redo", "Redo", "redo"],
      ],
      undefined,
      true,
    );
  add([["edit.find", "Find in PDF", "find"]], undefined, true);
  if (context.writable) {
    add(annotate, "Annotate", true);
    add(fill, "Fill & Sign", true);
    if (!wide)
      add([
        ["edit.undo", "Undo", "undo"],
        ["edit.redo", "Redo", "redo"],
      ]);
    add(insert, "Insert");
    add(pages, "Pages");
    add(protect, "Protect");
    add([["ocr.recognize", "Recognize text…", "text"]]);
  } else {
    add([
      ["pages-panel", "Toggle thumbnails"],
      ["comment.list", "PDF annotations"],
    ]);
  }
  add([["file.properties", "Document properties…"]]);
  add(view, "View");
  if (context.writable) {
    add(create, "Create PDF");
    add([
      ["edit", "Edit PDF", "pencil"],
      ["convert", "Convert", "file"],
      ["tools", "All PDF tools", "settings"],
      ["quick-tools", "Toggle quick tools", "settings"],
      ["view.palette", "Find tools and commands…", "find"],
      ["app.preferences", "Preferences…", "settings"],
      ["help.shortcuts", "Keyboard shortcuts…"],
    ]);
    add(output, undefined, false, true);
  }
  return actions;
}
