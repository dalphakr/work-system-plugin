import type { CraftWorkspace } from "@work-system/craft-plugin-kit/types";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { commandItems, layerSources } from "./commands.ts";
import {
  type Embedded,
  images,
  listImages,
  type Output,
  type Picked,
  type ProjectHost,
  type ProjectImage,
  type Recent,
  type Reference,
  readImage,
  recallImages,
  rememberImage,
} from "./workspace.ts";

type Actions = {
  exportCopy: (format: Output) => Promise<void>;
  place: (picked: Picked, replace: boolean, target?: string) => Promise<void>;
  command: (id: string) => void;
  selection: () => string;
  access: (editable: boolean, sources: string) => void;
  cancel: () => void;
};

function button(label: string, action: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.onclick = action;
  return element;
}
function select(label: string) {
  const control = document.createElement("select");
  control.ariaLabel = label;
  return control;
}
function field(name: string, control: HTMLElement) {
  const label = document.createElement("label");
  label.append(name, control);
  return label;
}
function panel(title: string, accept: string) {
  const dialog = document.createElement("dialog");
  dialog.className = "photo-panel";
  dialog.ariaLabel = title;
  const heading = document.createElement("h2");
  heading.textContent = title;
  const body = document.createElement("div");
  const note = document.createElement("p");
  note.role = "status";
  const footer = document.createElement("footer");
  const confirm = button(accept, () => {});
  const cancel = button("Cancel", () => dialog.close());
  footer.append(cancel, confirm);
  dialog.append(heading, body, note, footer);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  return { dialog, body, note, confirm };
}

export class FileTools {
  private unregister?: () => void;
  private placing = false;
  private exporting = false;
  private nested = false;
  private panel?: HTMLDialogElement;
  private active = true;
  private editable = false;
  private records: Recent[] = [];
  private refs: Reference[] = [];
  private revision = 0;
  private available = new Set<string>();
  private lastSources?: string;
  private loading?: Promise<void>;
  private readonly refreshOnFocus = () => {
    if (this.active && this.editable && !document.hidden && !this.panel?.open)
      void this.refresh();
  };

  constructor(
    private readonly api: CraftWorkspace,
    private readonly host: ProjectHost,
    private readonly native: boolean,
    private readonly embedded: () => Embedded[],
    private readonly actions: Actions,
  ) {
    this.updateMenu();
    window.addEventListener("focus", this.refreshOnFocus);
    document.addEventListener("visibilitychange", this.refreshOnFocus);
  }

  dispose() {
    this.active = false;
    this.panel?.close();
    this.unregister?.();
    window.removeEventListener("focus", this.refreshOnFocus);
    document.removeEventListener("visibilitychange", this.refreshOnFocus);
  }

  allowEditing(active: boolean) {
    if (this.editable === active) return;
    this.editable = active;
    this.available.clear();
    this.lastSources = undefined;
    this.syncSources();
    this.placing = false;
    if (active) void this.refresh();
    else {
      this.revision++;
      this.panel?.close();
      this.refs = [];
    }
    this.updateMenu();
  }

  placement(name?: string) {
    if (!this.active || this.placing === !!name) return;
    this.placing = !!name;
    this.updateMenu();
    if (name)
      this.api.notice(`Click the image to place ${name}, then press Enter.`);
  }

  child(active: boolean) {
    this.nested = active;
    if (active) this.panel?.close();
    this.updateMenu();
  }

  enabled(value: string) {
    if (!this.active || !this.editable) return;
    this.available = new Set(value.split(" ").filter(Boolean));
    this.updateMenu();
  }

  replace(target: string) {
    if (target && this.actions.selection() === target) this.choose(target);
  }

  syncSources() {
    if (!this.active) return;
    const sources = JSON.stringify(
      this.editable
        ? layerSources(this.embedded(), this.records, this.refs)
        : [],
    );
    if (sources === this.lastSources) return;
    this.lastSources = sources;
    this.actions.access(this.editable, sources);
  }

  private updateMenu() {
    if (!this.active) return;
    const items: FileAction[] = [];
    if (this.placing) {
      items.push({
        id: "cancel-placement",
        label: "Cancel placement",
        icon: "cancel",
        run: () => {
          if (this.active && this.placing) this.actions.cancel();
        },
      });
    } else {
      if (this.editable) {
        const commands = commandItems(this.available, (id) => {
          if (
            !this.active ||
            !this.editable ||
            this.placing ||
            this.exporting ||
            this.panel?.open ||
            !this.available.has(id)
          )
            return;
          this.actions.command(id);
        });
        if (this.exporting) for (const item of commands) item.disabled = true;
        items.push(...commands.filter((item) => item.placement === "toolbar"));
        items.push({
          id: "place-image",
          label: "Place image…",
          placement: "toolbar",
          separator: true,
          icon: "imagePlus",
          disabled: this.exporting || this.nested,
          run: () => this.choose(),
        });
        items.push(...commands.filter((item) => !item.placement));
      }
      const formats: [Output, string][] = [
        ["png", "PNG with alpha (.png)"],
        ["jpg", "JPEG on white (.jpg)"],
      ];
      if (this.native) formats.push(["pcraft", "Layered copy (.pcraft)"]);
      for (const [format, label] of formats) {
        items.push({
          id: `export-${format}`,
          label,
          group: "export",
          icon: format === "pcraft" ? "file" : "image",
          disabled: this.exporting || this.nested,
          run: () => this.export(format),
        });
      }
    }
    this.unregister = setFileActions("photocraft", items);
  }

  private async export(format: Output) {
    if (
      !this.active ||
      this.nested ||
      this.exporting ||
      this.placing ||
      this.panel?.open
    )
      return;
    this.exporting = true;
    this.updateMenu();
    try {
      await this.actions.exportCopy(format);
    } catch (error) {
      if (this.active)
        this.api.notice(
          error instanceof Error
            ? error.message
            : "Couldn’t export this image.",
        );
    } finally {
      this.exporting = false;
      this.updateMenu();
    }
  }

  private refresh() {
    if (this.loading) return this.loading;
    const id = ++this.revision;
    this.loading = recallImages(this.api, this.host, this.embedded())
      .then(({ links, accessible }) => {
        if (!this.active || !this.editable || id !== this.revision) return;
        this.records = links;
        this.refs = accessible;
        this.syncSources();
      })
      .catch(() => {
        if (!this.active || !this.editable || id !== this.revision) return;
        this.refs = [];
        this.syncSources();
      })
      .finally(() => {
        this.loading = undefined;
      });
    return this.loading;
  }

  record(reference: Recent) {
    this.revision++;
    const { next, write } = rememberImage(this.api, this.records, reference);
    this.records = next;
    this.refs = this.refs.filter(
      (ref) => ref.item.resourceUri !== reference.uri,
    );
    this.syncSources();
    void write
      .then(() => this.refresh())
      .catch(() =>
        this.api.notice("Couldn’t remember the project image on this device."),
      );
  }

  private choose(requestedLayer?: string) {
    if (
      !this.active ||
      !this.editable ||
      this.nested ||
      this.placing ||
      this.exporting ||
      this.panel?.open
    )
      return;
    const selected = requestedLayer ?? this.actions.selection();
    const { dialog, body, note, confirm } = panel(
      "Project image",
      "Place image",
    );
    this.panel = dialog;
    const format = select("Format");
    const file = select("Project file");
    const action = select("Action");
    action.add(new Option("Place as a new Smart Object", "place"));
    if (selected)
      action.add(new Option("Replace selected Smart Object", "replace"));
    if (requestedLayer) action.value = "replace";
    const describeAction = () => {
      confirm.textContent =
        action.value === "replace" ? "Replace selected" : "Place image";
      if (!confirm.disabled)
        note.textContent =
          action.value === "replace"
            ? "This replaces the contents of the selected Smart Object."
            : "Click the image to position the new layer.";
    };
    action.onchange = describeAction;
    body.append(
      field("Format", format),
      field("Project file", file),
      field("Action", action),
    );
    let rows: ProjectImage[] = [];
    let request = 0;
    const load = async () => {
      const sequence = ++request;
      file.disabled = confirm.disabled = true;
      file.replaceChildren();
      note.textContent = "Checking project access…";
      try {
        const recent = format.value === "recent";
        const available = recent
          ? this.refs.map((r) => r.item)
          : await listImages(this.host, format.value, this.api.resourceUri);
        if (!dialog.open || sequence !== request) return;
        rows = available;
        for (const [index, item] of rows.entries()) {
          const prefix =
            recent && this.refs[index]?.changed ? "Updated · " : "";
          file.add(
            new Option(`${prefix + item.path} · ${item.source}`, String(index)),
          );
        }
        file.disabled = confirm.disabled = !rows.length;
        if (rows.length) describeAction();
        else note.textContent = "No accessible images of this type.";
      } catch {
        if (dialog.open && sequence === request)
          note.textContent =
            "Couldn’t load project images. Choose a format to try again.";
      }
    };
    format.onchange = () => void load();
    confirm.onclick = async () => {
      const item = rows[file.selectedIndex];
      if (!item || confirm.disabled || !this.editable) return;
      const replace = action.value === "replace";
      format.disabled =
        file.disabled =
        action.disabled =
        confirm.disabled =
          true;
      note.textContent = "Reading image…";
      try {
        const picked = await readImage(this.api, item);
        if (!this.active || !this.editable || !dialog.open) return;
        dialog.close();
        await this.actions.place(picked, replace, selected);
      } catch (error) {
        if (!this.active || !this.editable) return;
        if (dialog.open) {
          note.textContent =
            "Couldn’t read this image. Check access or choose another file.";
          format.disabled =
            file.disabled =
            action.disabled =
            confirm.disabled =
              false;
        } else
          this.api.notice(
            error instanceof Error
              ? error.message
              : "Couldn’t place this image.",
          );
      }
    };
    format.disabled = file.disabled = confirm.disabled = true;
    dialog.showModal();
    void this.refresh().then(() => {
      if (!dialog.open) return;
      if (this.refs.length)
        format.add(new Option("Recent project images", "recent"));
      for (const type of images)
        format.add(new Option(type.toUpperCase(), type));
      format.disabled = false;
      void load();
    });
  }
}
