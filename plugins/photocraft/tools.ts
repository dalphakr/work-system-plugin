import type { CraftWorkspace } from "@work-system/craft-plugin-kit/types";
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
  place: (picked: Picked, replace: boolean) => Promise<void>;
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
  private readonly bar = document.createElement("div");
  private readonly exportButton = button("Export copy…", () =>
    this.exportDialog(),
  );
  private readonly add = button("Place image…", () => this.choose());
  private readonly prompt = document.createElement("span");
  private readonly cancel = button("Cancel", () => this.actions.cancel());
  private panel?: HTMLDialogElement;
  private active = true;
  private editable = false;
  private records: Recent[] = [];
  private refs: Reference[] = [];
  private revision = 0;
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
    this.bar.className = "photo-tools";
    this.prompt.role = "status";
    this.prompt.hidden = this.cancel.hidden = true;
    this.add.hidden = true;
    this.bar.append(this.prompt, this.cancel, this.add, this.exportButton);
    document.getElementById("craft-stage")?.before(this.bar);
    window.addEventListener("focus", this.refreshOnFocus);
    document.addEventListener("visibilitychange", this.refreshOnFocus);
  }

  dispose() {
    this.active = false;
    this.panel?.close();
    this.bar.remove();
    window.removeEventListener("focus", this.refreshOnFocus);
    document.removeEventListener("visibilitychange", this.refreshOnFocus);
  }

  allowEditing(active: boolean) {
    if (this.editable === active) return;
    this.editable = active;
    this.add.hidden = !active;
    if (active) void this.refresh();
    else {
      this.revision++;
      this.panel?.close();
      this.prompt.hidden = this.cancel.hidden = true;
      this.refs = [];
    }
  }

  placement(name?: string) {
    this.prompt.hidden = this.cancel.hidden = !name;
    this.add.hidden = !this.editable || !!name;
    this.exportButton.hidden = !!name;
    this.prompt.textContent = name
      ? `Click the image to place ${name}, then press Enter.`
      : "";
  }

  private refresh() {
    if (this.loading) return this.loading;
    const id = ++this.revision;
    this.loading = recallImages(this.api, this.host, this.embedded())
      .then(({ links, accessible }) => {
        if (!this.active || !this.editable || id !== this.revision) return;
        this.records = links;
        this.refs = accessible;
        const changed = accessible.filter((r) => r.changed).length;
        this.add.textContent = changed
          ? `Project images (${changed} updated)…`
          : "Place image…";
      })
      .catch(() => {
        this.refs = [];
        this.add.textContent = "Place image…";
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
    this.add.textContent = "Place image…";
    void write.catch(() =>
      this.api.notice("Couldn’t remember the project image on this device."),
    );
  }

  private exportDialog() {
    if (this.panel?.open) return;
    const { dialog, body, note, confirm } = panel("Export a copy", "Export");
    this.panel = dialog;
    const format = select("Format");
    if (this.native)
      format.add(new Option("PhotoCraft · editable layers", "pcraft"));
    format.add(new Option("PNG · transparency", "png"));
    format.add(new Option("JPEG · white background", "jpg"));
    const last = this.api.preferences.getItem("photocraft.exportFormat");
    if (last && Array.from(format.options).some((o) => o.value === last))
      format.value = last;
    body.append(field("Format", format));
    const update = () => {
      note.textContent =
        format.value === "pcraft"
          ? "Preserve layers and embedded Smart Objects."
          : format.value === "jpg"
            ? "Flatten the image on white at 92% quality."
            : "Flatten visible layers and preserve transparency.";
    };
    update();
    format.onchange = update;
    confirm.onclick = () => {
      const choice = format.value;
      if (choice !== "pcraft" && choice !== "png" && choice !== "jpg") return;
      dialog.close();
      this.exportButton.disabled = true;
      void this.actions
        .exportCopy(choice)
        .catch((error) =>
          this.api.notice(
            error instanceof Error
              ? error.message
              : "Couldn’t export this image.",
          ),
        )
        .finally(() => {
          this.exportButton.disabled = false;
        });
    };
    dialog.showModal();
  }

  private choose() {
    if (!this.editable || this.panel?.open) return;
    const { dialog, body, note, confirm } = panel(
      "Project image",
      "Place image",
    );
    this.panel = dialog;
    const format = select("Format");
    const file = select("Project file");
    const action = select("Action");
    action.add(new Option("Place as a new Smart Object", "place"));
    action.add(new Option("Replace selected Smart Object", "replace"));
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
        await this.actions.place(picked, replace);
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
