import type { CraftAdapter } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

export type PhotoHost = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
const file = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  projectName: z.string(),
  projectId: z.string().optional(),
  source: z.enum(["local", "remote"]),
  kind: z.literal("file"),
  resourceUri: z.string().startsWith("ws-file://"),
});
const listed = z.object({ items: z.array(file) });
const read = z.object({
  contents: z.array(z.object({ uri: z.string(), blob: z.string().optional() })),
});
export type ListedPhoto = z.infer<typeof file>;

export async function available(host: PhotoHost, extension: string) {
  const root =
    typeof window !== "undefined"
      ? window.workSystemCraft?.resourceUri
      : undefined;
  const result = await host.request("work-system/command", {
    name: "customFile.list",
    input: { kind: "file", extension },
  });
  return listed
    .parse(result)
    .items.filter(
      (row) =>
        (!root ||
          (row.resourceUri !== root &&
            row.resourceUri.split("/")[2] === root.split("/")[2])) &&
        row.path.toLowerCase().endsWith(`.${extension}`) &&
        row.path.split("/").at(-1) === row.name,
    );
}

export async function readPhoto(host: PhotoHost, item: ListedPhoto) {
  const result = await host.request("resources/read", {
    uri: item.resourceUri,
  });
  const entry = read
    .parse(result)
    .contents.find((content) => content.uri === item.resourceUri);
  if (!entry?.blob) throw new Error("Work System couldn't read this photo.");
  return entry.blob;
}

export async function projectBytes(host: PhotoHost, item: ListedPhoto) {
  if (window.workSystemCraft?.projectFile) {
    const selected = await window.workSystemCraft.projectFile(item.resourceUri);
    return new Uint8Array(await selected.arrayBuffer());
  }
  const data = atob(await readPhoto(host, item));
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes;
}

// Query the file type the member chooses and read only the confirmed item.
export function choosePhoto(
  host: PhotoHost,
  types: readonly string[],
  apply: (entry: ListedPhoto, bytes: Uint8Array) => Promise<void>,
) {
  const dialog = document.createElement("dialog");
  dialog.className = "lightcraft-photos";
  dialog.ariaLabel = "Reference photo";
  const heading = document.createElement("h2");
  heading.textContent = "Reference photo";
  const type = document.createElement("select");
  type.ariaLabel = "Photo format";
  type.add(new Option("Choose format", ""));
  for (const extension of types)
    type.add(new Option(extension.toUpperCase(), extension));
  const photos = document.createElement("select");
  photos.ariaLabel = "Project photo";
  photos.disabled = true;
  const status = document.createElement("p");
  status.role = "status";
  status.textContent =
    "Only the selected photo is read. Its original stays in the project.";
  const buttons = document.createElement("div");
  const cancel = document.createElement("button");
  cancel.textContent = "Cancel";
  cancel.onclick = () => dialog.close();
  const use = document.createElement("button");
  use.textContent = "Use photo";
  use.disabled = true;
  let items: ListedPhoto[] = [];
  let seq = 0;
  type.onchange = async () => {
    const request = ++seq;
    const extension = type.value;
    photos.disabled = use.disabled = true;
    photos.replaceChildren();
    items = [];
    status.textContent = extension
      ? "Loading photos…"
      : "Choose a photo format.";
    if (!extension) return;
    try {
      const rows = await available(host, extension);
      if (request !== seq || !dialog.open) return;
      items = rows;
      for (const row of items)
        photos.add(
          new Option([row.projectName, row.path, row.source].join(" · ")),
        );
      photos.disabled = use.disabled = !items.length;
      status.textContent = items.length
        ? "Work System will check access again when you reopen this library."
        : "No accessible photos of this type.";
    } catch {
      if (request === seq) {
        type.value = "";
        status.textContent =
          "Couldn't list photos. Choose a format to try again.";
      }
    }
  };
  use.onclick = async () => {
    const entry = items[photos.selectedIndex];
    if (!entry || use.disabled) return;
    type.disabled = photos.disabled = use.disabled = true;
    status.textContent = "Opening photo…";
    try {
      const data = await projectBytes(host, entry);
      if (!dialog.open) return;
      cancel.disabled = true;
      await apply(entry, data);
      dialog.close();
    } catch {
      status.textContent =
        "Couldn't open that photo. Check access or choose another photo.";
      type.disabled = photos.disabled = use.disabled = cancel.disabled = false;
    }
  };
  dialog.oncancel = (event) => {
    if (cancel.disabled) event.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  buttons.append(cancel, use);
  dialog.append(heading, type, photos, status, buttons);
  document.body.append(dialog);
  dialog.showModal();
}
