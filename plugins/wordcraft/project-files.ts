import type {
  CraftAdapter,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { notice, screen } from "./screen.ts";

// WordCraft asks for a file (Insert › Pictures, Add Font, Select Recipients,
// Attach Template, Text from File and the others) with a file input it clicks.
// The build passes that click here (build.mjs). The member chooses a project
// file, which Work System reads with the member's access, or browses the
// computer as before. WordCraft then reads the chosen file as its own.

export type ProjectHost = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];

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

// customFile.list only covers types registered by the editor. Use the
// host picker to explicitly authorize a picture, font or data source.
const picks = z.array(
  z.object({
    fileId: z.string().startsWith("ws-file://"),
    fileName: z.string().min(1).max(255),
  }),
);

export function selectedFiles(
  value: unknown,
  types: string[],
  multiple: boolean,
) {
  const entries = picks.parse(value);
  if (!multiple && entries.length > 1) throw new Error("Choose a single file.");
  if (
    types.length &&
    entries.some(
      ({ fileName }) =>
        !types.some((type) => fileName.toLowerCase().endsWith(`.${type}`)),
    )
  )
    throw new Error("Choose a file of a supported type.");
  return entries.map(({ fileId, fileName }) => ({
    uri: fileId,
    name: fileName,
  }));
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

async function fontLinks(): Promise<FontLink[]> {
  const value = await window.workSystemCraft.recall(FONTS);
  return z.array(fontLink).safeParse(value).data ?? [];
}

async function keepFontLinks(links: FontLink[]) {
  try {
    hasProjectFonts = !!links.length;
    await window.workSystemCraft.remember(
      FONTS,
      links.length ? links.slice(-40) : null,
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
  const links = await fontLinks();
  if (!links.length) return;
  hasProjectFonts = true;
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
  if (kept.length !== links.length) await keepFontLinks(kept);
}

/** Linked fonts WordCraft has listed as added in this visit. */
const listedFonts = new Set<string>();
let hasProjectFonts = false;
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
  if (!hasProjectFonts) return;
  const links = await fontLinks();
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
  if (kept.length !== links.length) await keepFontLinks(kept);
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
  const status = document.createElement("p");
  status.role = "status";
  status.hidden = true;
  const buttons = document.createElement("div");
  const browse = button("Browse this computer…");
  const cancel = button("Cancel");
  const project = button("Choose from project…");
  let given = false;
  cancel.onclick = () => dialog.close();
  browse.onclick = () => {
    given = true;
    dialog.close();
    HTMLElement.prototype.click.call(input);
    if (fonts)
      notice("Fonts from this computer last until you close the file.");
  };
  project.onclick = async () => {
    const picker = (
      window as Window & { openai?: { selectFiles(): Promise<unknown> } }
    ).openai;
    if (!picker?.selectFiles) {
      status.textContent =
        "This host cannot pick project files. Browse this computer instead.";
      status.hidden = false;
      return;
    }
    browse.disabled = project.disabled = true;
    status.hidden = true;
    try {
      const entries = selectedFiles(
        await picker.selectFiles(),
        types,
        input.multiple,
      );
      if (!dialog.open || !entries.length) return;
      status.textContent = "Reading…";
      status.hidden = false;
      const files = await Promise.all(
        entries.map(({ uri, name }) => readProjectFile(uri, name, connection)),
      );
      if (!dialog.open) return;
      if (fonts) {
        const links = (await fontLinks()).filter(
          (link) => !entries.some(({ uri }) => uri === link.uri),
        );
        if (!dialog.open) return;
        await keepFontLinks([...links, ...entries]);
      }
      if (!dialog.open) return;
      given = true;
      dialog.close();
      give(input, files);
    } catch (error) {
      status.textContent =
        error instanceof Error && error.message.startsWith("Choose a ")
          ? error.message
          : "Couldn’t read the file. Check your access or choose another file.";
      status.hidden = false;
    } finally {
      browse.disabled = project.disabled = false;
    }
  };
  dialog.onclose = () => {
    dialog.remove();
    if (!given) input.dispatchEvent(new Event("cancel"));
  };
  buttons.append(browse, cancel, project);
  dialog.append(heading, kinds, status, buttons);
  document.body.append(dialog);
  dialog.showModal();
}

declare global {
  var __wordcraftClick: ((element: HTMLElement) => void) | undefined;
}

/** Puts the project file dialog in front of WordCraft's file inputs. */
export function installPicker() {
  globalThis.__wordcraftClick = (element) => {
    if (screen.preview) return;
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
