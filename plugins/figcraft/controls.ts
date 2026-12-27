import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { editorActions } from "./actions.ts";
import {
  type Asset,
  fonts,
  type Host,
  images,
  imports,
  listAssets,
  type ProjectAssets,
  projectAsset,
  type ReplaceTarget,
} from "./assets.ts";
import { type ExportType, exportDesign, exportTypes } from "./output.ts";

function button(label: string, activate: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = activate;
  return b;
}
function select(caption: string) {
  const field = document.createElement("label");
  field.textContent = caption;
  const input = document.createElement("select");
  field.append(input);
  return { field, input };
}
function prompt(title: string, submit: string) {
  const dialog = document.createElement("dialog");
  dialog.className = "fig-dialog";
  dialog.ariaLabel = title;
  const heading = document.createElement("h2");
  heading.textContent = title;
  const body = document.createElement("section");
  const hint = document.createElement("p");
  hint.role = "status";
  const actions = document.createElement("footer");
  const cancel = button("Cancel", () => dialog.close());
  const confirm = button(submit, () => {});
  actions.append(cancel, confirm);
  dialog.append(heading, body, hint, actions);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.oncancel = (event) => {
    if (cancel.disabled) event.preventDefault();
  };
  const info = (text: string, error = false) => {
    hint.textContent = text;
    hint.toggleAttribute("data-error", error);
  };
  const act = (job: () => Promise<void>, failure: string) => {
    confirm.onclick = async () => {
      if (confirm.disabled) return;
      confirm.disabled = cancel.disabled = true;
      const controls = Array.from(
        body.querySelectorAll("select,input,button"),
      ).filter((x) => !x.hasAttribute("disabled"));
      for (const c of controls) c.setAttribute("disabled", "");
      try {
        await job();
        dialog.close();
      } catch (error) {
        info(
          failure +
            (error instanceof Error && !(error instanceof z.ZodError)
              ? ` ${error.message.slice(0, 180)}`
              : ""),
          true,
        );
      } finally {
        for (const c of controls) c.removeAttribute("disabled");
        confirm.disabled = cancel.disabled = false;
      }
    };
  };
  return { dialog, body, confirm, info, act };
}

const active = z.object({
  id: z.number(),
  kind: z.string(),
  selection: z.array(z.number()),
});
type Active = z.output<typeof active>;

export function attachTools(
  page: CraftPage,
  io: CraftWorkspace,
  host: Host | undefined,
  source: { name: string; id: number },
  assets: ProjectAssets | undefined,
  current: () => boolean,
) {
  const abort = new AbortController();
  let unregister: (() => void) | undefined;
  let scale = 1;
  let exporting = false;
  let disposed = false;
  let board = false;
  let compact = window.innerWidth <= 720;
  let selected = 0;
  let tool: string | undefined;
  let bindings: Record<string, string> = {};
  const available = () => !disposed && current();
  let modal: HTMLDialogElement | undefined;
  let writable = false;
  let first = true;
  let guardSet = false;
  async function linked() {
    const doc = active.parse(
      await page.docInspect({ depth: 0, outline: true }),
    );
    if (!available() || doc.id !== source.id)
      throw new Error("Return to the linked main document.");
    return doc;
  }
  async function show(
    action: (doc: Active) => HTMLDialogElement | Promise<HTMLDialogElement>,
  ) {
    if (modal?.open || exporting || !available()) return;
    if (assets?.busy) {
      io.notice("Linked images are refreshing. Try again in a moment.");
      return;
    }
    try {
      const doc = await linked();
      if (modal?.open || assets?.busy || !available()) return;
      const next = await action(doc);
      if (!available() || modal?.open || assets?.busy) {
        next.remove();
        return;
      }
      modal = next;
      modal.showModal();
      modal.dispatchEvent(new Event("fig-ready"));
    } catch {
      io.notice("Open the linked main document first.");
    }
  }
  function scaleDialog() {
    const { dialog, body, info, act } = prompt("Image export scale", "Apply");
    const field = select("Scale");
    for (const n of [1, 2, 3, 4])
      field.input.add(new Option(`${n}×`, String(n)));
    field.input.value = String(scale);
    body.append(field.field);
    info("Applies to PNG, JPEG and WebP in this tab.");
    act(async () => {
      scale = Number(field.input.value);
      render();
    }, "Couldn’t set the export scale.");
    return dialog;
  }
  function supports(type: ExportType, isBoard: boolean, count: number) {
    if (type === "jam" || type === "csv") return isBoard;
    if (["ios", "android", "flutter"].includes(type)) return count > 0;
    if (type === "original" || type === "md") return count === 1;
    return true;
  }
  async function output(type: ExportType) {
    if (!available() || exporting || modal?.open || assets?.busy) return;
    exporting = true;
    render();
    try {
      const doc = await linked();
      if (!available()) return;
      if (!supports(type, doc.kind === "board", doc.selection.length)) {
        io.notice("Select the required layers in the linked design first.");
        return;
      }
      const accepted = await exportDesign(
        page,
        io,
        source.name,
        doc.id,
        type,
        scale,
        available,
      );
      if (!accepted && available()) io.notice("No copy was saved.");
    } catch {
      if (available())
        io.notice(
          "Couldn’t export this format. Check the linked design and selection.",
        );
    } finally {
      exporting = false;
      render();
    }
  }
  async function picker(doc: Active) {
    const target: ReplaceTarget | undefined = await assets
      ?.target(doc.id, doc.selection)
      .catch(() => undefined);
    const { dialog, body, confirm, info, act } = prompt(
      "Add a project asset",
      "Add asset",
    );
    const format = select("File type");
    const file = select("Project file");
    file.input.dataset.workSystemFile = "";
    confirm.dataset.workSystemConfirmFile = "";
    function updateTitle() {
      file.input.title = file.input.selectedOptions[0]?.text ?? "";
    }
    file.input.onchange = updateTitle;
    const link = document.createElement("input");
    link.type = "checkbox";
    link.checked = true;
    const label = document.createElement("label");
    label.className = "fig-check";
    label.append(link, "Keep linked to the project image");
    for (const type of [...imports, ...fonts])
      format.input.add(new Option(type.toUpperCase(), type));
    const replace = document.createElement("input");
    replace.type = "checkbox";
    const replaceLabel = document.createElement("label");
    replaceLabel.className = "fig-check";
    replaceLabel.append(replace, "Replace the selected image");
    body.append(format.field, file.field, replaceLabel, label);
    let rows: Asset[] = [];
    let request = 0;
    const load = async () => {
      const ticket = ++request;
      const type = format.input.value;
      file.input.replaceChildren();
      updateTitle();
      rows = [];
      file.input.disabled = confirm.disabled = true;
      label.hidden = !images.includes(type);
      replaceLabel.hidden = label.hidden || !target;
      info("Loading project files…");
      try {
        if (!host) throw new Error();
        const files = await listAssets(host, type);
        if (request !== ticket || !dialog.open || !available()) return;
        const entry = io.resourceUri;
        rows = files.filter((row) => projectAsset(entry, row.resourceUri));
        for (const row of rows) {
          const option = new Option([row.path, row.source].join(" · "));
          option.dataset.workSystemUri = row.resourceUri;
          file.input.add(option);
        }
        updateTitle();
        file.input.disabled = confirm.disabled = !rows.length;
        info(
          !rows.length
            ? "No accessible files of this type."
            : fonts.includes(type)
              ? "Loads this font into Design and checks access again when you reopen. Text may reflow."
              : images.includes(type)
                ? "Linked images refresh on reopen and on return to this tab. An embedded copy stays in the design."
                : "Import a copy into this design. The project file stays unchanged.",
        );
      } catch {
        if (request === ticket)
          info("Couldn't list project files. Check your access.", true);
      }
    };
    format.input.onchange = load;
    dialog.addEventListener("fig-ready", () => void load(), { once: true });
    act(async () => {
      const asset = rows[file.input.selectedIndex];
      if (!asset || !assets || !writable)
        throw new Error("This design is read-only.");
      const now = await linked();
      const replacement =
        !replaceLabel.hidden && replace.checked ? target : undefined;
      if (
        replacement &&
        (now.selection.length !== 1 || now.selection[0] !== replacement.id)
      )
        throw new Error("Select the image again.");
      info("Reading the project file…");
      const message = await assets.place(
        doc.id,
        asset,
        !label.hidden && link.checked,
        replacement,
      );
      io.notice(message);
      render();
    }, "Couldn't add the project asset.");
    return dialog;
  }
  async function refresh(auto = false) {
    if (
      !assets ||
      exporting ||
      !writable ||
      !assets.linked ||
      assets.busy ||
      !available() ||
      modal?.open ||
      document.hidden
    )
      return;
    try {
      await linked();
      if (modal?.open || !available() || !writable) return;
      const ui = z
        .object({
          tool: z.object({ busy: z.boolean() }),
          pendingOpens: z.number(),
        })
        .parse(await page.uiInspect({}));
      if (ui.tool.busy || ui.pendingOpens || modal?.open || !available())
        return;
      const result = await assets.refresh(source.id);
      if (result && current() && (!auto || result.updated || result.skipped)) {
        io.notice(
          `Updated ${result.updated} linked image(s).` +
            (result.skipped
              ? ` Kept ${result.skipped} unavailable or locally changed image(s).`
              : ""),
        );
      }
    } catch {
      if (!auto)
        io.notice(
          "Couldn't refresh linked images. Check the active file and your access.",
        );
    }
  }
  function unlink() {
    const { dialog, info, act } = prompt(
      "Remove project links?",
      "Remove links",
    );
    info(
      `Remove all ${assets?.count} links from ${source.name} on this device. Embedded images stay. Loaded fonts remain until you close the editor.`,
    );
    act(async () => {
      await linked();
      if (!writable) throw new Error("This design is read-only.");
      await assets?.unlink();
      render();
    }, "Couldn't remove project links.");
    return dialog;
  }
  async function invoke(action: string, needsEdit: boolean) {
    if (
      !available() ||
      (needsEdit && !writable) ||
      modal?.open ||
      exporting ||
      assets?.busy
    )
      return;
    // Keep keyboard actions in the document after a Work System menu closes.
    document.getElementById("figcraft_canvas")?.focus({ preventScroll: true });
    await page.request("ui.set", { workSystem: { source: source.id, action } });
    syncSelection();
  }
  function bindEditor() {
    if (available()) {
      void page
        .request("ui.set", {
          workSystem: { source: source.id, action: "bind", writable, compact },
        })
        .catch(() => {
          if (available())
            io.notice("Couldn’t connect the design tools. Reopen the file.");
        });
    }
  }
  function render() {
    if (!available()) return;
    const actions: FileAction[] = editorActions(
      board,
      writable,
      compact,
      invoke,
      tool,
      bindings,
    );
    if (writable && host && assets) {
      actions.splice(
        Math.max(
          0,
          actions.findIndex((item) => item.id === "present"),
        ),
        0,
        {
          id: "add-asset",
          label: "Add asset",
          placement: "toolbar",
          icon: "imagePlus",
          run: () => writable && show(picker),
        },
      );
      if (assets.linked)
        actions.push({
          id: "refresh-images",
          label: "Refresh images",
          icon: "refresh",
          run: () => refresh(),
        });
      if (assets.count)
        actions.push({
          id: "remove-links",
          label: "Remove links…",
          icon: "unlinkChain",
          run: () => writable && show(unlink),
        });
    }
    actions.push({
      id: "image-scale",
      label: "Image export scale…",
      icon: "settings",
      run: () => show(scaleDialog),
    });
    for (const type of Object.keys(exportTypes) as ExportType[]) {
      if (!supports(type, board, selected)) continue;
      const raster = ["png", "jpg", "webp"].includes(type);
      actions.push({
        id: `export-${type}`,
        group: "export",
        icon: raster ? "image" : "download",
        label:
          exportTypes[type] + (raster && scale !== 1 ? ` · ${scale}×` : ""),
        disabled: exporting,
        run: () => output(type),
      });
    }
    unregister = setFileActions("figcraft", actions);
  }
  function updateTool(
    next: string | undefined,
    hints?: Record<string, string>,
  ) {
    if (!available() || !next) return;
    const changed = hints && JSON.stringify(hints) !== JSON.stringify(bindings);
    if (!changed && next === tool) return;
    if (hints) bindings = hints;
    tool = next;
    if (!board && !compact && writable) render();
  }
  function selection(doc: Active) {
    if (!available() || doc.id !== source.id) return;
    const count = Math.min(2, doc.selection.length);
    if (board === (doc.kind === "board") && selected === count && unregister)
      return;
    board = doc.kind === "board";
    selected = count;
    render();
  }
  render();
  window.addEventListener(
    "resize",
    () => {
      const narrow = window.innerWidth <= 720;
      if (compact !== narrow) {
        compact = narrow;
        bindEditor();
        render();
        if (!compact && writable) syncSelection();
      }
    },
    { signal: abort.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !available() ||
        event.defaultPrevented ||
        event.isComposing ||
        modal?.open ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        !event.shiftKey ||
        event.code !== "KeyS"
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) void output("figcraft");
    },
    { capture: true, signal: abort.signal },
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const syncSelection = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (available() && !modal?.open) void refreshSelection();
    }, 80);
  };
  for (const type of ["pointerup", "keyup"])
    window.addEventListener(type, syncSelection, {
      capture: true,
      signal: abort.signal,
    });
  async function refreshSelection() {
    try {
      const doc = await linked();
      selection(doc);
      if (board || compact || !writable || !available()) return;
      const state = z
        .object({
          status: z.object({ tool: z.string() }),
          workspaceShortcuts: z.record(z.string(), z.string()).optional(),
        })
        .safeParse(await page.uiInspect({}));
      if (state.success)
        updateTool(state.data.status.tool, state.data.workspaceShortcuts);
    } catch {
      // A tab switch can retire the document during either query.
    }
  }
  void refreshSelection();
  const onReturn = () => void refresh(true);
  window.addEventListener("focus", onReturn, { signal: abort.signal });
  document.addEventListener("visibilitychange", onReturn, {
    signal: abort.signal,
  });
  return {
    updateTool,
    protect(value: boolean) {
      if (guardSet && writable === !value) return;
      guardSet = true;
      writable = !value;
      if (!writable) modal?.close();
      assets?.setWritable(writable);
      bindEditor();
      render();
      if (writable) syncSelection();
      if (first && writable) {
        first = false;
        setTimeout(onReturn, 0);
      }
    },
    dispose() {
      clearTimeout(timer);
      assets?.setWritable(false);
      abort.abort();
      modal?.close();
      disposed = true;
      unregister?.();
    },
  };
}
