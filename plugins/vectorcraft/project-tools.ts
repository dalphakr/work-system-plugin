import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import {
  imageTypes,
  listImages,
  type ProjectHost,
  type ProjectImage,
  type ProjectImages,
} from "./project-images.ts";

function element<T extends keyof HTMLElementTagNameMap>(
  name: T,
  text?: string,
) {
  const node = document.createElement(name);
  if (text) node.textContent = text;
  return node;
}
function action(name: string, click: () => void) {
  const button = element("button", name);
  button.type = "button";
  button.addEventListener("click", click);
  return button;
}
export function projectTools(
  page: CraftPage,
  host: ProjectHost,
  workspace: CraftWorkspace,
  images: ProjectImages,
  enabled: () => boolean,
  interacting: () => boolean,
) {
  const stage = document.getElementById("craft-stage");
  if (!stage) throw Error("Missing drawing stage.");
  const bar = element("div");
  bar.className = "vc-actions";
  const dialog = element("dialog");
  dialog.className = "vc-images";
  dialog.setAttribute("aria-labelledby", "vc-image-title");
  const title = element("h2", "Project images");
  title.id = "vc-image-title";
  const type = element("select");
  type.setAttribute("aria-label", "Image format");
  for (const ext of imageTypes) type.add(new Option(ext.toUpperCase(), ext));
  const source = element("select");
  source.setAttribute("aria-label", "Project image");
  const catalog = element("div");
  catalog.append(type, source);
  const status = element("p");
  status.setAttribute("role", "status");
  const links = element("section");
  const footer = element("footer");
  let disposed = false;
  let active = false;
  let loading = false;
  let pending = false;
  let files: ProjectImage[] = [];
  let request = 0;
  const valid = () => !disposed && enabled();
  const pick = action("Project images…", () => {
    if (!valid() || images.busy) return;
    dialog.showModal();
    void browse();
  });
  const run = async (command: string) => {
    if (!valid() || images.busy) return;
    try {
      await page.execute(command, {});
      document.getElementById("vectorcraft_canvas")?.focus();
    } catch {
      workspace.notice("Finish the active drawing operation and try again.");
    }
  };
  bar.append(
    pick,
    action("Save As…", () => void run("file.saveAs")),
    action("Export…", () => void run("file.exportAs")),
  );
  const close = action("Close", () => dialog.close());
  const place = action("Place and link", () => connect(false));
  const replace = action("Replace selected", () => connect(true));
  const refresh = action(
    "Refresh",
    () =>
      void perform(async () => {
        const count = await images.refresh();
        return count
          ? "Project images updated."
          : "Project images are up to date.";
      }),
  );
  footer.append(close, replace, place);
  dialog.append(
    title,
    element(
      "p",
      "Link a project image to a new or selected embedded image. Changes refresh when this drawing opens or regains focus. Unlink keeps the embedded image.",
    ),
    catalog,
    links,
    status,
    footer,
  );
  stage.before(bar);
  document.body.append(dialog);
  function update() {
    const locked = loading || pending;
    place.disabled = replace.disabled = locked || !files.length;
    type.disabled = pending;
    source.disabled = locked || !files.length;
    close.disabled = pending;
    refresh.disabled = locked;
    links.replaceChildren();
    if (images.links.length) links.append(refresh);
    for (const row of images.links) {
      const line = element("div");
      const remove = action(
        "Unlink",
        () =>
          void perform(async () => {
            await images.unlink(row.id);
            return "Project link removed.";
          }),
      );
      remove.disabled = locked;
      remove.setAttribute("aria-label", `Unlink image #${row.id}`);
      line.append(
        element("span", `Image #${row.id} · ${row.type.toUpperCase()}`),
        remove,
      );
      links.append(line);
    }
  }
  async function browse() {
    const stamp = ++request;
    files = [];
    source.replaceChildren();
    loading = true;
    status.textContent = "Loading project images…";
    update();
    try {
      await images.load();
      const list = await listImages(host, type.value, workspace.resourceUri);
      if (!valid() || stamp !== request || !dialog.open) return;
      files = list;
      for (const item of files)
        source.add(new Option(`${item.path} (${item.source})`));
      status.textContent = files.length
        ? ""
        : "No accessible images of this type in this project.";
    } catch {
      if (stamp === request)
        status.textContent =
          "Couldn't load project images. Check access and try again.";
    } finally {
      if (stamp === request) {
        loading = false;
        update();
      }
    }
  }
  async function perform(work: () => Promise<string>) {
    if (!valid() || pending || loading || !dialog.open) return;
    pending = true;
    status.textContent = "Updating…";
    update();
    try {
      status.textContent = await work();
    } catch (e) {
      status.textContent =
        e instanceof Error && !e.name.includes("Zod")
          ? e.message
          : "Couldn’t update the project link.";
    } finally {
      pending = false;
      update();
    }
  }
  function connect(replace: boolean) {
    const item = files[source.selectedIndex];
    if (item)
      void perform(async () => {
        await images.link(item, replace);
        dialog.close();
        return "Project image linked.";
      });
  }
  type.addEventListener("change", () => void browse());
  dialog.addEventListener("cancel", (e) => {
    if (pending) e.preventDefault();
  });
  dialog.addEventListener("close", () => {
    ++request;
    files = [];
    source.replaceChildren();
    loading = false;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (
        !valid() ||
        document.hidden ||
        images.busy ||
        interacting() ||
        dialog.open
      )
        return;
      void images
        .refresh(true)
        .then((count) => {
          if (valid() && count)
            workspace.notice(
              "Project images updated. Use Undo to revert a replacement.",
            );
        })
        .catch(() => {
          if (valid())
            workspace.notice(
              "Some project images couldn't be refreshed. Check Project images and try again.",
            );
        });
    }, 400);
  }
  function accessChanged() {
    const allowed = valid();
    bar.hidden = !allowed;
    if (!allowed) dialog.close();
    if (allowed && !active) schedule();
    active = allowed;
  }
  accessChanged();
  window.addEventListener("focus", schedule);
  document.addEventListener("visibilitychange", schedule);
  return {
    accessChanged,
    busy: () => images.busy || dialog.open,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
      dialog.close();
      dialog.remove();
      bar.remove();
    },
  };
}
