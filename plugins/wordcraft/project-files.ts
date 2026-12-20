import type {
  CraftAdapter,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { notice } from "./screen.ts";

// WordCraft asks for a file (Insert › Pictures, Add Font, Select Recipients,
// Attach Template, Text from File and the others) with a file input it clicks.
// The build passes that click here (build.mjs). The member chooses a project
// file, which Work System reads with the member's access, or browses the
// computer as before. WordCraft then reads the chosen file as its own.

export type ProjectHost = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];

const listedFile = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  projectName: z.string(),
  source: z.string().optional(),
  kind: z.literal("file"),
  resourceUri: z.string().startsWith("ws-file://"),
});
export type ListedFile = z.output<typeof listedFile>;
const listed = z.object({ items: z.array(z.unknown()) });
const read = z.object({
  contents: z.array(z.object({ uri: z.string(), blob: z.string().optional() })),
});
const fontLink = z.object({
  uri: z.string().startsWith("ws-file://"),
  name: z.string().min(1).max(255),
});
type FontLink = z.output<typeof fontLink>;

/** The project file types a picker's accept attribute names, at most 16. */
export function acceptedTypes(accept: string) {
  const types = accept
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => /^\.[a-z0-9]{1,10}$/.test(item))
    .map((item) => item.slice(1));
  return [...new Set(types)].slice(0, 16);
}

const fontTypes = new Set(["ttf", "otf", "ttc", "otc", "woff", "woff2"]);

/** Whether a picker asks for fonts (Home › Font › Add Font). */
export function asksForFonts(types: string[]) {
  return types.length > 0 && types.every((type) => fontTypes.has(type));
}

/** Project files of the types, as customFile.list gives them, in path order. */
export async function projectFiles(host: ProjectHost, types: string[]) {
  const lists = await Promise.all(
    types.map(async (extension) => {
      const result = listed.parse(
        await host.request("work-system/command", {
          name: "customFile.list",
          input: { kind: "file", extension },
        }),
      );
      return result.items.flatMap((item) => {
        const file = listedFile.safeParse(item);
        return file.success &&
          file.data.path.toLowerCase().endsWith(`.${extension}`) &&
          file.data.path.split("/").at(-1) === file.data.name
          ? [file.data]
          : [];
      });
    }),
  );
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((file) => !seen.has(file.resourceUri) && seen.add(file.resourceUri))
    .sort(
      (a, b) =>
        a.projectName.localeCompare(b.projectName) ||
        a.path.localeCompare(b.path),
    )
    .slice(0, 500);
}

function bytesOf(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A project file, read again with the member's current access. */
export async function readProjectFile(
  uri: string,
  name: string,
  host?: ProjectHost,
) {
  const workspace = globalThis.window?.workSystemCraft;
  if (typeof workspace?.projectFile === "function") {
    const file = await workspace.projectFile(uri);
    return file.name === name
      ? file
      : new File([file], name, { type: file.type });
  }
  if (!host) throw new Error("Work System can't read project files here.");
  const entry = read
    .parse(await host.request("resources/read", { uri }))
    .contents.find((content) => content.uri === uri);
  if (!entry?.blob) throw new Error("Work System couldn't read that file.");
  return new File([bytesOf(entry.blob)], name);
}

const FONTS = "wordcraft.fonts";

function fontLinks(): FontLink[] {
  try {
    const raw = globalThis.window?.workSystemCraft?.preferences?.getItem(FONTS);
    const links = z.array(fontLink).safeParse(raw ? JSON.parse(raw) : []);
    return links.success ? links.data : [];
  } catch {
    return [];
  }
}

function keepFontLinks(links: FontLink[]) {
  try {
    globalThis.window?.workSystemCraft?.preferences?.setItem(
      FONTS,
      JSON.stringify(links.slice(-40)),
    );
  } catch {
    notice("WordCraft couldn't remember the fonts you added.");
  }
}

/**
 * Fonts added from project files come back on the next visit: their files are
 * read again with the member's current access. A font WordCraft no longer
 * lists as added, or that can't be read, is forgotten.
 */
export async function restoreFonts(page: CraftPage) {
  const links = fontLinks();
  if (!links.length) return;
  const kept: FontLink[] = [];
  for (const link of links) {
    try {
      const file = await readProjectFile(link.uri, link.name, host);
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await page.execute("font.add", { data: btoa(binary), name: link.name });
      kept.push(link);
    } catch (error) {
      // Already there (another font with the family) still counts as kept.
      if (error instanceof Error && /already/i.test(error.message))
        kept.push(link);
    }
  }
  if (kept.length !== links.length) keepFontLinks(kept);
}

/** Linked fonts WordCraft has listed as added in this visit. */
const listedFonts = new Set<string>();
const addedFonts = z.object({
  fonts: z.array(z.object({ file: z.string() }).passthrough()),
});

/**
 * The stem WordCraft gives an added font's file (the fonts crate's
 * stored_name): at most 64 characters, other than letters, digits, spaces,
 * hyphens and underscores made underscores. The extension follows the font's
 * data, so a .woff2 is listed as a .ttf.
 */
export function addedFontStem(name: string) {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  const stem = dot < 0 ? base : base.slice(0, dot);
  let clean = Array.from(stem)
    .slice(0, 64)
    .map((c) => (/^[\p{Alphabetic}\p{N} _-]$/u.test(c) ? c : "_"))
    .join("")
    .trim();
  if (!clean || clean.startsWith("-")) clean = `font${clean}`;
  return clean;
}

/**
 * Drops the links of fonts the member removed in WordCraft (Remove Added
 * Font). Only a font listed earlier in this visit counts as removed: one that
 * is still being read or added stays linked.
 */
export async function forgetRemovedFonts(page: CraftPage) {
  const links = fontLinks();
  if (!links.length) return;
  const added = addedFonts.safeParse(
    await page.execute("font.list", {}).catch(() => null),
  );
  if (!added.success) return;
  const files = new Set(
    added.data.fonts.map((font) => addedFontStem(font.file)),
  );
  const listed = (link: FontLink) => files.has(addedFontStem(link.name));
  for (const link of links) if (listed(link)) listedFonts.add(link.uri);
  const kept = links.filter(
    (link) => listed(link) || !listedFonts.has(link.uri),
  );
  if (kept.length !== links.length) keepFontLinks(kept);
}

let host: ProjectHost | undefined;

/** The host the kit lends a File screen for project files (bindHost). */
export function bindProjectFiles(next: ProjectHost) {
  host = next;
}

/** Hands the chosen files to WordCraft's input, as a browser's picker does. */
function give(input: HTMLInputElement, files: File[]) {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function button(text: string) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  return element;
}

/** The project file dialog for one of WordCraft's file inputs. */
function choose(input: HTMLInputElement, connection: ProjectHost) {
  const types = acceptedTypes(input.accept);
  const fonts = asksForFonts(types);
  const dialog = document.createElement("dialog");
  dialog.className = "wordcraft-files";
  dialog.ariaLabel = "Choose a file";
  const heading = document.createElement("h2");
  heading.textContent = input.multiple ? "Choose files" : "Choose a file";
  const kinds = document.createElement("p");
  kinds.textContent = types.length
    ? `Project files: ${types.map((type) => `.${type}`).join(" ")}`
    : "Project files";
  const list = document.createElement("select");
  list.ariaLabel = "Project file";
  list.multiple = input.multiple;
  list.size = 8;
  list.disabled = true;
  const status = document.createElement("p");
  status.role = "status";
  status.textContent = "Loading project files…";
  const buttons = document.createElement("div");
  const browse = button("Browse this computer…");
  const cancel = button("Cancel");
  const use = button(input.multiple ? "Use files" : "Use file");
  use.disabled = true;
  let items: ListedFile[] = [];
  let given = false;

  const chosen = () =>
    Array.from(list.selectedOptions, (option) => items[option.index]).filter(
      (item): item is ListedFile => !!item,
    );
  list.onchange = () => {
    use.disabled = chosen().length === 0;
  };
  list.ondblclick = () => {
    if (!use.disabled) use.click();
  };
  cancel.onclick = () => dialog.close();
  browse.onclick = () => {
    given = true;
    dialog.close();
    // The member's click lets the browser's own picker open.
    HTMLElement.prototype.click.call(input);
    if (fonts)
      notice(
        "Fonts from this computer last until you close the file. Add fonts from project files to keep them.",
      );
  };
  use.onclick = async () => {
    const entries = chosen();
    if (!entries.length) return;
    list.disabled = use.disabled = browse.disabled = true;
    status.textContent = "Reading…";
    try {
      const files = await Promise.all(
        entries.map((entry) =>
          readProjectFile(entry.resourceUri, entry.name, connection),
        ),
      );
      if (!dialog.open) return;
      given = true;
      dialog.close();
      give(input, files);
      if (fonts) {
        const links = fontLinks().filter(
          (link) => !entries.some((entry) => entry.resourceUri === link.uri),
        );
        keepFontLinks([
          ...links,
          ...entries.map((entry) => ({
            uri: entry.resourceUri,
            name: entry.name,
          })),
        ]);
      }
    } catch {
      status.textContent =
        "Couldn't read that file. Check your access or choose another file.";
      list.disabled = browse.disabled = false;
      use.disabled = chosen().length === 0;
    }
  };
  dialog.onclose = () => {
    dialog.remove();
    // WordCraft waits for its picker to answer: a cancel lets it ask again.
    if (!given) input.dispatchEvent(new Event("cancel"));
  };
  buttons.append(browse, cancel, use);
  dialog.append(heading, kinds, list, status, buttons);
  document.body.append(dialog);
  dialog.showModal();

  projectFiles(connection, types)
    .then((files) => {
      if (!dialog.open) return;
      items = files;
      for (const file of files)
        list.add(new Option(`${file.projectName} · ${file.path}`));
      list.disabled = !files.length;
      status.textContent = files.length
        ? "WordCraft reads the file you choose. The project keeps the original."
        : "No project files of these types. Browse this computer instead.";
    })
    .catch(() => {
      if (dialog.open)
        status.textContent =
          "Couldn't list project files. Browse this computer instead.";
    });
}

declare global {
  var __wordcraftClick: ((element: HTMLElement) => void) | undefined;
}

/** Puts the project file dialog in front of WordCraft's file inputs. */
export function installPicker() {
  globalThis.__wordcraftClick = (element) => {
    const connection = host;
    if (
      connection &&
      element instanceof HTMLInputElement &&
      element.type === "file" &&
      !document.querySelector("dialog.wordcraft-files")
    )
      choose(element, connection);
    else element.click();
  };
}
