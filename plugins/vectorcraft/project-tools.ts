import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { displayDiagnostic } from "./artwork-container.ts";
import {
  type Boards,
  boardActions,
  chooseList,
  editorMenu,
} from "./editor-menu.ts";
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
  uid: number,
  initial: Boards,
  readable: () => boolean,
  enabled: () => boolean,
  interacting: () => boolean,
  exportArt: (format: string) => Promise<void>,
) {
  let unregister: (() => void) | undefined;
  let exporting = false;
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
  const live = () => !disposed && readable();
  const controls = editorMenu(
    page,
    workspace,
    uid,
    () => valid() && !dialog.open && !images.busy && !exporting,
  );
  let boards = initial;
  let picker: HTMLDialogElement | undefined;
  const outputAllowed = () =>
    live() &&
    !images.busy &&
    !dialog.open &&
    !picker?.open &&
    !controls.busy() &&
    !exporting;
  async function go(index: number | string) {
    if (!outputAllowed()) return;
    const state = (await page.docInspect({ limit: 0 })) as {
      uid: number;
      artboards: Array<{ name: string }>;
    };
    if (!live() || state.uid !== uid) return;
    if (
      typeof index === "number" &&
      (state.artboards.length !== boards.names.length ||
        state.artboards[index]?.name !== boards.names[index])
    ) {
      workspace.notice("Artboards changed. Choose the artboard again.");
      return;
    }
    await page.execute("view.goToArtboard", { index });
    if (live())
      syncBoards({
        names: state.artboards.map((b) => b.name),
        current: ((await page.uiInspect({})) as { view: { artboard: number } })
          .view.artboard,
      });
  }
  function showBoards() {
    if (!outputAllowed()) return;
    picker = chooseList(
      "Artboards",
      boards.names.map((name, index) => ({
        title: `${index + 1}. ${name}`,
        select: () => go(index),
      })),
      () => workspace.notice("Couldn’t select the artboard."),
    );
  }
  const available = () => valid() && outputAllowed();
  function pick() {
    if (!available()) return;
    dialog.showModal();
    void browse();
  }
  async function run(command: string) {
    if (!available()) return;
    try {
      await page.execute(command, {});
      if (valid()) document.getElementById("vectorcraft_canvas")?.focus();
    } catch {
      if (valid())
        workspace.notice("Finish the active drawing operation and try again.");
    }
  }
  function commands() {
    const actions: FileAction[] = [];
    if (valid())
      actions.push({
        id: "project-images",
        label: "Project images",
        placement: "toolbar",
        icon: "imagePlus",
        run: pick,
      });
    if (!small.matches) actions.push(...boardActions(boards, go, showBoards));
    if (valid())
      actions.push(...controls.commands, {
        id: "vc-refresh",
        label: "Refresh linked images",
        icon: "refresh",
        run: async () => {
          if (!available()) return;
          const count = await images.refresh();
          if (valid())
            workspace.notice(
              count
                ? "Project images updated."
                : "Project images are up to date.",
            );
        },
      });
    for (const format of [
      "vectorcraft",
      "drawcraft",
      "ai",
      "eps",
      "svg",
      "pdf",
      "png",
      "jpg",
      "webp",
    ]) {
      actions.push({
        id: `export-${format}`,
        group: "export",
        icon: "download",
        label:
          (format === "vectorcraft"
            ? "Vector"
            : format === "drawcraft"
              ? "DrawCraft"
              : format === "ai"
                ? "Illustrator"
                : format === "webp"
                  ? "WebP"
                  : format === "jpg"
                    ? "JPEG"
                    : format.toUpperCase()) +
          " (." +
          format +
          ")",
        run: async () => {
          if (!outputAllowed()) return;
          exporting = true;
          try {
            await exportArt(format);
          } catch (error) {
            if (live())
              workspace.notice(
                error instanceof Error && error.name === "Error"
                  ? displayDiagnostic(error.message)
                  : "Couldn’t export this drawing.",
              );
          } finally {
            exporting = false;
          }
        },
      });
    }
    if (valid())
      actions.push(
        {
          id: "save-as",
          group: "export",
          label: "Save as…",
          icon: "file",
          run: () => run("file.saveAs"),
        },
        {
          id: "export-options",
          group: "export",
          label: "Export options…",
          icon: "settings",
          run: () => run("file.exportAs"),
        },
      );
    return actions;
  }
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
          ? displayDiagnostic(e.message)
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
        exporting ||
        images.busy ||
        controls.busy() ||
        picker?.open ||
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
  const small = window.matchMedia("(max-width: 600px)");
  function publish() {
    if (live()) unregister = setFileActions("vectorcraft", commands());
    else {
      unregister?.();
      unregister = undefined;
    }
  }
  function syncBoards(next: Boards) {
    const changed =
      next.current !== boards.current ||
      next.names.length !== boards.names.length ||
      next.names.some((name, i) => name !== boards.names[i]);
    boards = next;
    if (changed) {
      picker?.close();
      if (!small.matches && live()) publish();
    }
  }
  function accessChanged() {
    const allowed = valid();
    if (!allowed && (active || !live())) {
      dialog.close();
      controls.close();
      picker?.close();
    }
    if (!unregister || allowed !== active || !live()) publish();
    if (allowed && !active) schedule();
    active = allowed;
  }
  small.addEventListener("change", publish);
  accessChanged();
  window.addEventListener("focus", schedule);
  document.addEventListener("visibilitychange", schedule);
  return {
    accessChanged,
    busy: () => images.busy || dialog.open || controls.busy() || !!picker?.open,
    syncBoards,
    dispose() {
      disposed = true;
      small.removeEventListener("change", publish);
      picker?.close();
      controls.close();
      clearTimeout(timer);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", schedule);
      dialog.close();
      dialog.remove();
      unregister?.();
    },
  };
}
