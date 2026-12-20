import { z } from "zod";
import { digest, type MediaLinks, notice, relativePath } from "./links.ts";

type Selected = { fileId: string; fileName: string };
type Picker = {
  selectFiles(): Promise<Selected[]>;
  getFileDownloadUrl?(request: {
    fileId: string;
  }): Promise<{ downloadUrl: string }>;
};

// Each guest owns one canvas and one engine. A picker can outlive a project.
let active: MediaLinks | undefined;
let importing: Promise<void> | undefined;

export function useMedia(links: MediaLinks | undefined) {
  active = links;
}
export function importingMedia() {
  return importing;
}

function readOnly() {
  const canvas = document.getElementById("filmcraft_canvas");
  return (
    canvas?.dataset.readOnly === "true" || canvas?.dataset.preview === "true"
  );
}

const projectHint = "Open FilmCraft projects from Work System.";
const isProject = (name: string) => /\.fcproj$/i.test(name);

// Both the native picker and a drop can replace the entire project, even
// during an unsaved edit. Reject a mixed batch before the engine sees it.
export function mediaFiles(files: FileList | null) {
  if (!active || !files || readOnly()) return null;
  if (Array.from(files).some((file) => isProject(file.name))) {
    notice(projectHint);
    return null;
  }
  return files;
}

async function selectedFile(picker: Picker, choice: Selected) {
  const { fileId, fileName } = choice;
  const workspace = window.workSystemCraft;
  if (workspace?.projectFile) {
    if (!workspace.resourceUri || !relativePath(workspace.resourceUri, fileId))
      throw new Error("Invalid media path.");
    const file = await workspace.projectFile(fileId);
    return new File([file], fileName, { type: file.type });
  }
  if (!picker.getFileDownloadUrl) throw new Error("Media unavailable.");
  const { downloadUrl } = await picker.getFileDownloadUrl({ fileId });
  if (!downloadUrl.startsWith("blob:"))
    throw new Error("Expected a local blob.");
  try {
    const response = await fetch(downloadUrl);
    if (!response.ok) throw new Error("File unavailable.");
    const blob = await response.blob();
    return new File([blob], fileName, { type: blob.type });
  } finally {
    URL.revokeObjectURL(downloadUrl);
  }
}

const draft = z.object({
  row: z.number().int().nonnegative(),
  skipped: z.array(z.number()),
  file_name: z.boolean(),
  extension: z.boolean(),
  clip_id: z.boolean(),
  duration: z.boolean(),
  media_start: z.boolean(),
  metadata: z.boolean(),
  align_timecode: z.boolean(),
  relink_others: z.boolean(),
});
const uiState = z.object({
  ui: z.object({ status: z.string(), link_media: draft.nullish() }),
});

async function target(app: Window["filmcraft"]) {
  const d = uiState.parse(await app.uiInspect({})).ui.link_media;
  if (!d) {
    const state = z
      .object({ project_selection: z.array(z.number()) })
      .parse(await app.execute("state.inspect", {}));
    return { item: state.project_selection[0] };
  }
  const { missing } = z
    .object({
      missing: z.array(z.object({ item: z.number(), status: z.string() })),
    })
    .parse(await app.execute("media.findMissing", {}));
  const item = missing.filter(
    (r) => r.status !== "proxyMissing" && !d.skipped.includes(r.item),
  )[d.row]?.item;
  return {
    item,
    params: {
      match: {
        fileName: d.file_name,
        extension: d.extension,
        clipId: d.clip_id,
        duration: d.duration,
        mediaStart: d.media_start,
        metadata: d.metadata,
      },
      alignTimecode: d.align_timecode,
      relinkOthers: d.relink_others,
    },
  };
}

// Unlike importFiles, the upstream single-file picker performs one immediate
// read without prewarming its Blob. Retry only a reported pending read of the
// newly allocated path. Never force a mismatched clip or replay a successful edit.
async function finishPicker(
  app: Window["filmcraft"],
  links: MediaLinks,
  entry: string,
  project: { path: string | null; revision: number },
  selection: Awaited<ReturnType<typeof target>>,
) {
  if (selection.item === undefined) return;
  for (let frame = 0; frame < 8; frame++) {
    const {
      ui: { status },
    } = uiState.parse(await app.uiInspect({}));
    if (
      !status.includes(entry) ||
      !status.includes("media data is still loading")
    )
      continue;
    const command = selection.params
      ? "media.relink"
      : status.startsWith(`${entry}: `)
        ? "media.attachProxies"
        : status.includes(`can't read ${entry}`)
          ? "media.reconnectFullRes"
          : null;
    if (!command) return;
    for (let attempt = 0; attempt < 64; attempt++) {
      const doc = await app.docInspect();
      if (
        active !== links ||
        readOnly() ||
        doc.path !== project.path ||
        doc.revision !== project.revision
      )
        return;
      try {
        await app.execute(command, {
          ...selection.params,
          item: selection.item,
          path: entry,
        });
        return;
      } catch (e) {
        if (!String(e).includes("media data is still loading")) {
          notice(
            e instanceof Error ? e.message : "Couldn’t verify this media file.",
          );
          return;
        }
      }
    }
    notice("The media is still loading. Try linking it again.");
    return;
  }
}

async function importSelection(
  input: HTMLInputElement,
  links: MediaLinks,
  picker: Picker,
  selected: Selected[],
  project: { path: string | null; revision: number },
  selection?: Awaited<ReturnType<typeof target>>,
) {
  const app = window.filmcraft;
  const files: File[] = [];
  const sources = [];
  for (const choice of selected) {
    const file = await selectedFile(picker, choice);
    files.push(file);
    sources.push({ uri: choice.fileId, sha256: await digest(file) });
  }
  const current = await app.docInspect();
  if (
    readOnly() ||
    active !== links ||
    current.path !== project.path ||
    (selection && current.revision !== project.revision)
  )
    return;
  if (input.multiple) {
    // Same entry point as a native drop. Its returned paths disambiguate
    // files of the same name in different project folders.
    const result = await app.importFiles(files);
    for (const [index, source] of sources.entries()) {
      const allocated = result.paths[index];
      if (allocated) links.picked(allocated, source);
    }
    if (result.errors.length) notice(result.errors[0] ?? "Import failed.");
    return;
  }
  // Locate and Attach Proxies keep a pending native RelinkHint. Run the
  // original change handler so FilmCraft checks identity, duration and rate.
  const [file] = files;
  const [source] = sources;
  if (!file || !source) return;
  const before = new Set(app.files().map((row) => row.path));
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change"));
  await app.docInspect();
  const added = app
    .files()
    .filter((row) => row.kind === "blob" && !before.has(row.path));
  const [entry] = added;
  if (added.length !== 1 || !entry || entry.size !== file.size) {
    notice(
      "Couldn’t identify the replacement media. Check Relink media before saving.",
    );
    return;
  }
  links.picked(entry.path, source);
  if (selection) await finishPicker(app, links, entry.path, project, selection);
}

export async function pickMedia(input: HTMLInputElement) {
  if (input.type !== "file") return input.click();
  const links = active;
  if (!links || readOnly() || importing) return;
  if (input.accept === ".fcproj") return notice(projectHint);
  const picker = (window as Window & { openai?: Picker }).openai;
  if (!picker?.selectFiles) return input.click();
  try {
    const project = await window.filmcraft.docInspect();
    if (!project.path) return;
    const selection = input.multiple
      ? undefined
      : await target(window.filmcraft);
    const selected = await picker.selectFiles();
    if (!selected.length || readOnly() || active !== links || importing) return;
    if (selected.some(({ fileName }) => isProject(fileName)))
      return notice(projectHint);
    if (!input.multiple && selected.length > 1)
      return notice("Choose one replacement file for this clip.");
    importing = importSelection(
      input,
      links,
      picker,
      selected,
      project,
      selection,
    );
    await importing.finally(() => {
      importing = undefined;
    });
  } catch {
    notice(
      "Couldn’t load the selected media. Check your access and try again.",
    );
  }
}
