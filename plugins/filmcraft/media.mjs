function readOnly() {
  const canvas = document.getElementById("filmcraft_canvas");
  return (
    canvas?.dataset.readOnly === "true" || canvas?.dataset.preview === "true"
  );
}

function notice(text) {
  document.getElementById("filmcraft-notice")?.remove();
  const status = document.createElement("output");
  status.id = "filmcraft-notice";
  status.textContent = text;
  document.getElementById("craft-root")?.append(status);
  setTimeout(() => status.remove(), 8000);
}

const projectHint = "Open FilmCraft projects from Work System.";
const isProject = (name) => /\.fcproj$/i.test(name);

// Both the native picker and a drop can replace the entire project, even
// during an unsaved edit. Reject a mixed batch before the engine sees it.
export function mediaFiles(files) {
  if (!files || readOnly()) return null;
  if (Array.from(files).some((file) => isProject(file.name))) {
    notice(projectHint);
    return null;
  }
  return files;
}

// Feed the web app's own input handler so the pending import bin or relink
// operation is still applied by FilmCraft. Only user-selected files are read.
export async function pickMedia(input) {
  if (input.type !== "file") return input.click();
  if (readOnly()) return;
  if (input.accept === ".fcproj") return notice(projectHint);
  const host = window.openai;
  if (!host?.selectFiles || !host.getFileDownloadUrl) return input.click();
  try {
    const project = await window.filmcraft.docInspect();
    const selected = await host.selectFiles();
    if (!selected.length || readOnly()) return;
    if (selected.some(({ fileName }) => isProject(fileName)))
      return notice(projectHint);
    if (!input.multiple && selected.length > 1)
      return notice("Choose one replacement file for this clip.");
    const transfer = new DataTransfer();
    for (const { fileId, fileName } of selected) {
      const { downloadUrl } = await host.getFileDownloadUrl({ fileId });
      if (!downloadUrl.startsWith("blob:"))
        throw new Error("Expected a local blob.");
      try {
        const response = await fetch(downloadUrl);
        if (!response.ok) throw new Error("File unavailable.");
        const blob = await response.blob();
        transfer.items.add(new File([blob], fileName, { type: blob.type }));
      } finally {
        URL.revokeObjectURL(downloadUrl);
      }
    }
    const current = await window.filmcraft.docInspect();
    if (readOnly() || !project.path || project.path !== current.path) return;
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
    notice(
      "Media files are session-only. Use Link Media to reconnect them after reopening.",
    );
  } catch {
    notice("Couldn’t load the selected media. Try again or drop a local file.");
  }
}

export function reportOutput(name) {
  if (isProject(name)) {
    notice(
      "This project copy is temporary. Use the FilmCraft skill to save a separate project.",
    );
  } else {
    notice(
      "This export is temporary. Use the FilmCraft skill to render a file in the workspace.",
    );
  }
}
