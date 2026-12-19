import type {
  CraftAdapter,
  CraftFormat,
  CraftPage,
  CraftPlace,
  CraftStart,
  Json,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

// WordCraft's page commands (wordcraft-cli commands, window.wordcraft) behind
// the kit's adapter. The command ids and parameters are WordCraft 0.21.0's.

const story = z.union([
  z.literal("body"),
  z.object({ part: z.number().int().nonnegative() }),
]);
const pos = z.object({
  story,
  path: z.array(z.number().int().nonnegative()).min(1),
  off: z.number().int().nonnegative(),
});
type Pos = z.output<typeof pos>;
const selected = z.object({
  anchor: pos,
  focus: pos,
  text: z.string().catch(""),
  format: z.object({ styleName: z.string().nullish() }).nullish(),
});
const opened = z.object({ id: z.number().int() });
const screen = z.object({
  caret: z.unknown(),
  dialogs: z.array(z.unknown()).catch([]),
  documents: z
    .array(
      z.object({
        id: z.number().int(),
        active: z.boolean(),
        path: z.string().nullish(),
      }),
    )
    .catch([]),
  ui: z
    .object({ backstage: z.boolean().catch(false) })
    .catch({ backstage: false }),
  view: z
    .object({ readMode: z.boolean().catch(false) })
    .catch({ readMode: false }),
});
const history = z.object({
  depth: z.number().int().nonnegative(),
  undo: z.array(z.unknown()).catch([]),
  redo: z.unknown(),
});
const commands = z.array(
  z.object({ id: z.string(), shortcut: z.string().nullish() }),
);
const documentText = z.object({ text: z.string() });
const paragraph = z.object({
  paragraph: z.object({ text: z.string().catch("") }),
});
const layout = z.object({
  caret: z.object({ page: z.number().int() }).nullish(),
  pages: z.array(z.unknown()).catch([]),
});
const outline = z.object({
  words: z.number().int().nullish(),
  comments: z.number().int().nullish(),
  trackChanges: z.boolean().nullish(),
  blocks: z
    .array(
      z.object({
        index: z.number().int(),
        type: z.string(),
        style: z.string().nullish(),
        text: z.string().nullish(),
      }),
    )
    .catch([]),
});

/** A comment's place: the selection's ends and the text it covered then. */
const place = z.object({
  story,
  anchor: pos,
  focus: pos,
  quote: z.string().min(1),
});
export type WordPlace = z.output<typeof place>;

/**
 * The types WordCraft opens. Save writes the formats that keep the whole
 * document (WordCraft's keeps_everything) back under their own name. Word
 * 97-2003 files are import-only: WordCraft saves them as .docx, a new file.
 */
export const formats: Record<string, CraftFormat> = {
  docx: { save: "app" },
  docm: { save: "app" },
  dotx: { save: "app" },
  dotm: { save: "app" },
  odt: { save: "app" },
  ott: { save: "app" },
  fodt: { save: "app" },
  rtf: { save: "app" },
  doc: {},
  dot: {},
};

/** Text compared the same way however it was read: one space for any run of spacing. */
export function normalizeText(text: string) {
  return text
    .replace(/[\uFFFC\u200B]/g, "")
    .replace(/\s+/gu, " ")
    .trim();
}

const QUOTE_CHARS = 400;
const LABEL_CHARS = 120;

/** At most length characters, the last one an ellipsis when cut. */
export function clip(text: string, length: number) {
  const chars = Array.from(text);
  return chars.length > length
    ? `${chars.slice(0, length - 1).join("")}…`
    : text;
}

/** A selection as a comment place, or null when it covers no text. */
export function anchorPlace(
  anchor: Pos,
  focus: Pos,
  text: string,
): CraftPlace | null {
  const quote = clip(normalizeText(text), QUOTE_CHARS);
  if (!quote) return null;
  const data: WordPlace = { story: anchor.story, anchor, focus, quote };
  return { data: data as Json, label: `“${clip(quote, LABEL_CHARS)}”` };
}

/** The quoted text without the ellipsis a long quote ends with. */
export function quoteText(quote: string) {
  return quote.endsWith("…") ? quote.slice(0, -1).trimEnd() : quote;
}

/** Whether a place's quoted text is still in the document's text. */
export function quoteFound(text: string, quote: string) {
  return normalizeText(text).includes(normalizeText(quoteText(quote)));
}

/** The text WordCraft's select.text looks for: at most 255 characters of the quote. */
export function searchText(quote: string) {
  return Array.from(quoteText(quote)).slice(0, 255).join("").trim();
}

/** A WordCraft shortcut list ("Mod+O / Mod+F12") as the kit's ("Cmd+O", "Cmd+F12"). */
export function shortcutsOf(shortcut: string) {
  return shortcut
    .split(" / ")
    .map((one) =>
      one
        .trim()
        .split("+")
        .map((part) => (part === "Mod" ? "Cmd" : part))
        .join("+"),
    )
    .filter((one) => one && one !== "None");
}

type Key = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
>;

const moves = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Escape",
  "ContextMenu",
]);
// Copy (Mod+C, Mod+Insert), Select All, Find, Find Next.
const commandKeys = new Set(["c", "a", "f", "g", "insert"]);
// Help, Go To, the next pane, Extend Selection and the menu keys.
const viewKeys = new Set(["F1", "F5", "F6", "F8", "F10"]);

/**
 * Whether a key changes a WordCraft document. Unlike a grid, Enter, Tab and
 * Space type into the page, and so do most Mod and Alt shortcuts (formatting,
 * fields, moving paragraphs with Alt+Shift+arrows).
 */
export function editsOnKey(event: Key) {
  if (event.isComposing) return true;
  const { key } = event;
  if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta")
    return false;
  if (moves.has(key)) return event.altKey && event.shiftKey;
  if (event.metaKey || event.ctrlKey)
    return !commandKeys.has(key.toLowerCase());
  if (/^F[0-9]{1,2}$/.test(key)) return !(viewKeys.has(key) && !event.altKey);
  return true;
}

/** The engine's document each page shows: the file the screen opened. */
const shown = new WeakMap<CraftPage, number>();
const previews = new WeakSet<CraftPage>();
/** The opened file's name, which every save of the screen goes back to. */
let openedName: string | undefined;
/** The screen is asking WordCraft to save (the kit waits for its bytes). */
let saving = false;

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function fileNameOf(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

const posted = z
  .object({
    name: z.string(),
    saveAs: z.boolean().optional(),
    bytes: z.instanceof(ArrayBuffer),
  })
  .passthrough();

/**
 * WordCraft's File tab can still Save As or Export to another Word or
 * OpenDocument file. That posts wordcraft:save with saveAs, which the kit
 * drops because only the host makes files, and the app then reports no
 * unsaved changes, which would hide edits the stored file doesn't have. The
 * save reaches the kit as the opened file's own: the kit counts the app as
 * saved but still stores the edits, and the screen's next save goes back to
 * the opened file's name. Bytes of another type never stand in for a save the
 * screen asked for.
 */
export function routeSaveAs(canvas: EventTarget | null) {
  canvas?.addEventListener("wordcraft:save", (event) => {
    if (!(event instanceof CustomEvent)) return;
    const save = posted.safeParse(event.detail);
    const name = openedName;
    if (!save.success || !save.data.saveAs || !name) return;
    if (saving && extensionOf(save.data.name) !== extensionOf(name)) return;
    event.stopImmediatePropagation();
    canvas.dispatchEvent(
      new CustomEvent("wordcraft:save", {
        detail: { ...save.data, name, saveAs: false },
      }),
    );
  });
}

async function inspectScreen(page: CraftPage) {
  return screen.parse(await page.uiInspect({}));
}

/** Runs a command on the screen's document, whichever document the app shows. */
async function onShown(
  page: CraftPage,
  command: string,
  params: Record<string, unknown> = {},
) {
  const doc = shown.get(page);
  if (doc === undefined) return page.execute(command, params);
  return page.request("engine.execute", { command, params, doc });
}

async function selectionOf(page: CraftPage) {
  return selected.parse(await onShown(page, "document.selection"));
}

async function paragraphText(page: CraftPage, at: Pos) {
  const result = paragraph.safeParse(
    await onShown(page, "document.paragraph", {
      path: at.path,
      story: at.story,
    }).catch(() => null),
  );
  return result.success ? result.data.paragraph.text : "";
}

/** Shows the screen's document in the app's one window: the others close. */
async function closeOthers(page: CraftPage, keep: number) {
  const { documents } = await inspectScreen(page);
  if (!documents.some((doc) => doc.id === keep && doc.active))
    await page.execute("view.switchWindows", { id: keep });
  for (const doc of documents)
    if (doc.id !== keep)
      await page.execute("file.closeDocument", { id: doc.id, force: true });
}

async function settleView(page: CraftPage) {
  // file.open leaves File › Home up when the app started on it.
  await page.execute("ui.backstage", { value: false });
  if (previews.has(page)) {
    const { view } = await inspectScreen(page);
    // A Preview reads: Read Mode has no ribbon and lays the text out for the frame.
    if (!view.readMode) await onShown(page, "view.readMode");
  }
}

export const wordcraft: CraftAdapter = {
  id: "wordcraft",
  title: "WordCraft",
  formats,
  emptyTitle: "No documents yet",

  // Page host mode needs no flag (data-host="page" on the canvas). The member
  // signs this visit's comments and tracked changes.
  query({ author }: CraftStart) {
    return author ? `?${new URLSearchParams({ author }).toString()}` : "";
  },

  async ready(page, { preview }) {
    if (preview) previews.add(page);
    await page.execute("ui.language", { value: "en" });
  },

  async theme(page, theme) {
    await page.execute("ui.theme", { value: theme });
  },

  async open(page, name, base64) {
    const result = opened.parse(
      await page.execute("file.open", { path: name, data: base64 }),
    );
    shown.set(page, result.id);
    openedName = name;
    await closeOthers(page, result.id);
    await settleView(page);
  },

  // Save writes the opened file under its own name: wordcraft:save with
  // saveAs false, and the document counts as saved. After a Save As in the
  // File tab the document has another name: saving it under the opened name
  // again (routeSaveAs passes that save on) makes it the opened file again.
  async save(page) {
    saving = true;
    try {
      const doc = shown.get(page);
      const { documents } = await inspectScreen(page);
      const path = documents.find((item) => item.id === doc)?.path;
      const name = openedName;
      if (name && path && fileNameOf(path) !== name)
        await onShown(page, "file.save", { path: name });
      else await onShown(page, "file.save");
    } finally {
      saving = false;
    }
  },

  async encode(_page, format) {
    throw new Error(
      `WordCraft keeps each file in its own format, not ${format}.`,
    );
  },

  async inspect(page) {
    const [undo, state] = await Promise.all([
      onShown(page, "edit.undoHistory"),
      inspectScreen(page),
    ]);
    const steps = history.parse(undo);
    return {
      // Typing merges into one undo step, so the caret tells those edits apart.
      token: JSON.stringify([steps.depth, steps.undo, steps.redo, state.caret]),
      undo: steps.depth,
      busy: state.dialogs.length > 0 || state.ui.backstage,
    };
  },

  // WordCraft's Save asks nothing in a host page: it posts the file or fails.
  async holdsSave() {
    return false;
  },

  async undo(page) {
    await onShown(page, "edit.undo");
  },

  async redo(page) {
    await onShown(page, "edit.redo");
  },

  async fileShortcuts(page) {
    return commands
      .parse(await page.commands())
      .flatMap(({ id, shortcut }) =>
        id.startsWith("file.") && shortcut ? shortcutsOf(shortcut) : [],
      );
  },

  editsOnKey,

  // The selected text, or the paragraph at the caret when nothing is selected.
  async selection(page) {
    const selection = await selectionOf(page);
    if (normalizeText(selection.text))
      return anchorPlace(selection.anchor, selection.focus, selection.text);
    const text = await paragraphText(page, selection.anchor);
    const length = new TextEncoder().encode(text).length;
    return anchorPlace(
      { ...selection.anchor, off: 0 },
      { ...selection.anchor, off: length },
      text,
    );
  },

  // The place as it was selected if it still holds the quoted text, else the
  // first match of the text, else nothing (the comment is Outdated).
  async reveal(page, data) {
    const target = place.safeParse(data);
    if (!target.success) return;
    const { anchor, focus, quote } = target.data;
    const selectedText = await onShown(page, "select.range", { anchor, focus })
      .then(async () => (await selectionOf(page)).text)
      .catch(() => "");
    if (selectedText && quoteFound(selectedText, quote)) return;
    await onShown(page, "select.text", { text: searchText(quote) }).catch(
      () => {},
    );
  },

  // A comment whose text is gone is Outdated: the body's text, or for a
  // header, footer or note the paragraph it was in.
  async missing(page, places) {
    let body: string | undefined;
    const result: boolean[] = [];
    for (const data of places) {
      const target = place.safeParse(data);
      if (!target.success) {
        result.push(true);
        continue;
      }
      const { anchor, quote } = target.data;
      if (anchor.story === "body") {
        body ??= documentText.parse(await onShown(page, "document.text")).text;
        result.push(!quoteFound(body, quote));
      } else result.push(!quoteFound(await paragraphText(page, anchor), quote));
    }
    return result;
  },

  async context(page, name) {
    const [selection, pages, doc] = await Promise.all([
      selectionOf(page),
      onShown(page, "document.layout").then((value) => layout.parse(value)),
      onShown(page, "document.inspect").then((value) => outline.parse(value)),
    ]);
    const pageCount = pages.pages.length;
    const current = pages.caret ? pages.caret.page + 1 : null;
    const headings = doc.blocks
      .flatMap((block) => {
        const level =
          block.style === "Title"
            ? 0
            : Number(
                /^Heading([1-9])$/.exec(block.style ?? "")?.[1] ?? Number.NaN,
              );
        const text = normalizeText(block.text ?? "");
        return Number.isNaN(level) || !text
          ? []
          : [{ level, text: clip(text, 120), block: block.index }];
      })
      .slice(0, 60);
    const structured: Record<string, Json> = {
      file: name,
      pages: pageCount,
      words: doc.words ?? null,
      page: current,
      trackChanges: doc.trackChanges ?? false,
      comments: doc.comments ?? 0,
      headings,
    };
    const lines = [
      name +
        " is open in WordCraft: " +
        pageCount +
        (pageCount === 1 ? " page" : " pages") +
        (doc.words != null ? `, ${doc.words} words` : "") +
        (current ? `, the caret on page ${current}` : "") +
        ".",
    ];
    if (doc.trackChanges) lines.push("Track Changes is on.");
    if (doc.comments)
      lines.push(`The file has ${doc.comments} WordCraft comments of its own.`);
    const style = selection.format?.styleName ?? null;
    const text = normalizeText(selection.text);
    if (text) {
      structured.selection = {
        text: clip(text, 4000),
        story: selection.anchor.story,
        style,
      };
      lines.push(
        "Selected" + (style ? ` (${style})` : "") + ": " + clip(text, 4000),
      );
    } else {
      const current = normalizeText(
        await paragraphText(page, selection.anchor),
      );
      structured.paragraph = {
        text: clip(current, 1000),
        story: selection.anchor.story,
        style,
      };
      if (current)
        lines.push(
          "The caret is in this paragraph" +
            (style ? ` (${style})` : "") +
            ": " +
            clip(current, 1000),
        );
    }
    if (headings.length)
      lines.push(
        "Headings:\n" +
          headings
            .map(
              (heading) =>
                "  ".repeat(Math.max(0, heading.level - 1)) + heading.text,
            )
            .join("\n"),
      );
    return { text: lines.join("\n"), structured };
  },
};
