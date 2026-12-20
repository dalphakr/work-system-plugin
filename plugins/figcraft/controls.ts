import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import {
  type Asset,
  fonts,
  type Host,
  images,
  imports,
  listAssets,
  type ProjectAssets,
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
  const toolbar = document.createElement("div");
  toolbar.className = "fig-tools";
  const root = document.getElementById("craft-stage");
  root?.before(toolbar);
  let modal: HTMLDialogElement | undefined;
  let writable = false;
  let first = true;
  async function linked() {
    const doc = active.parse(
      await page.docInspect({ depth: 0, outline: true }),
    );
    if (!current() || doc.id !== source.id)
      throw new Error("Return to the linked main document.");
    return doc;
  }
  async function show(
    action: (doc: Active) => HTMLDialogElement | Promise<HTMLDialogElement>,
  ) {
    if (modal?.open) return;
    if (assets?.busy) {
      io.notice("Linked images are refreshing. Try again in a moment.");
      return;
    }
    try {
      const doc = await linked();
      if (modal?.open || assets?.busy || !current()) return;
      const next = await action(doc);
      if (!current() || modal?.open || assets?.busy) {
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
  function output(doc: Active, copy = false) {
    const { dialog, body, info, act } = prompt("Export a copy", "Export");
    const format = select("Format");
    for (const [id, caption] of Object.entries(exportTypes)) {
      if ((id === "jam" || id === "csv") && doc.kind !== "board") continue;
      if (["ios", "android", "flutter"].includes(id) && !doc.selection.length)
        continue;
      if ((id === "original" || id === "md") && doc.selection.length !== 1)
        continue;
      format.input.add(new Option(caption, id));
    }
    const scale = select("Scale");
    for (const n of [1, 2, 3, 4])
      scale.input.add(new Option(`${n}×`, String(n)));
    body.append(format.field, scale.field);
    function describe() {
      const fmt = format.input.value;
      scale.field.hidden = !["png", "jpg", "webp"].includes(fmt);
      const scope = doc.selection.length
        ? `Selected layers: ${doc.selection.length}.`
        : "Current page.";
      info(
        (
          {
            figcraft:
              "All pages, branches and saved versions in a separate native file.",
            fig: "Experimental conversion. Check the copy for unsupported features.",
            jam: "Experimental conversion. Check the board after export.",
            html: "Exports the current page as an interactive prototype. Some actions may be omitted.",
            frames: "Each top-level frame becomes a page.",
            original: "Keep the selected image’s original bytes and format.",
            assets: "Export assets under the selection or on this page.",
            flat: "Use the export settings on the selected layers, or all layers with export settings on this page.",
            ios: "Create an image set with PNGs at 1×, 2× and 3× for each selected layer.",
            flutter: "Include 1×, 2× and 3× PNGs for each selected layer.",
            android:
              "Include PNGs from mdpi through xxxhdpi for each selected layer.",
            md: "Export the Markdown source of the selected document.",
            csv: "Select a board table or sticky notes.",
          } as Record<string, string>
        )[fmt] ?? scope,
      );
    }
    format.input.value = copy ? "figcraft" : "png";
    describe();
    format.input.onchange = describe;
    act(async () => {
      const now = await linked();
      if (JSON.stringify(now.selection) !== JSON.stringify(doc.selection))
        throw new Error("The selection changed. Reopen Export.");
      info("Preparing the copy…");
      const accepted = await exportDesign(
        page,
        io,
        source.name,
        doc.id,
        format.input.value as ExportType,
        Number(scale.input.value),
        current,
      );
      if (!accepted) io.notice("No copy was saved.");
    }, "Couldn't export this file.");
    return dialog;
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
        if (request !== ticket || !dialog.open || !current()) return;
        const entry = io.resourceUri;
        rows = files.filter(
          (row) =>
            row.resourceUri !== entry &&
            (!entry || new URL(row.resourceUri).host === new URL(entry).host),
        );
        for (const row of rows)
          file.input.add(new Option([row.path, row.source].join(" · ")));
        updateTitle();
        file.input.disabled = confirm.disabled = !rows.length;
        info(
          !rows.length
            ? "No accessible files of this type."
            : fonts.includes(type)
              ? "Loads this font into FigCraft and checks access again when you reopen. Text may reflow."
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
      !writable ||
      !assets.linked ||
      assets.busy ||
      !current() ||
      modal?.open ||
      document.hidden
    )
      return;
    try {
      await linked();
      if (modal?.open || !current()) return;
      const ui = z
        .object({
          tool: z.object({ busy: z.boolean() }),
          pendingOpens: z.number(),
        })
        .parse(await page.uiInspect({}));
      if (ui.tool.busy || ui.pendingOpens || modal?.open || !current()) return;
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
      await assets?.unlink();
      render();
    }, "Couldn't remove project links.");
    return dialog;
  }
  const add = button("Add asset", () => void show(picker));
  const update = button("Refresh images", () => void refresh());
  const remove = button("Remove links", () => void show(unlink));
  const save = button("Export", () => void show((doc) => output(doc)));
  toolbar.append(add, update, remove, save);
  function render() {
    add.hidden = !host || !assets || !writable;
    update.hidden = !writable || !assets?.linked;
    remove.hidden = !writable || !assets?.count;
  }
  render();
  const onReturn = () => void refresh(true);
  window.addEventListener("focus", onReturn, { signal: abort.signal });
  document.addEventListener("visibilitychange", onReturn, {
    signal: abort.signal,
  });
  const copy = () => {
    if (!modal?.open && current()) void show((doc) => output(doc, true));
  };
  document.addEventListener("figcraft-copy", copy, { signal: abort.signal });
  return {
    protect(value: boolean) {
      writable = !value;
      assets?.setWritable(writable);
      render();
      if (first && writable) {
        first = false;
        setTimeout(onReturn, 0);
      }
    },
    dispose() {
      assets?.setWritable(false);
      abort.abort();
      modal?.close();
      toolbar.remove();
    },
  };
}
