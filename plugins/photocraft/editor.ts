import type { CraftDocument } from "@work-system/craft-plugin-kit/types";
import { bundle, type PhotoDocument } from "./bundle.ts";
import { imageSize, type Size } from "./image.ts";
import { checkedPhotoshop, isPhotoshop } from "./photoshop.ts";
import { editorPreferences } from "./preferences.ts";
import { FileTools } from "./tools.ts";
import {
  jpeg,
  type Output,
  outputName,
  type Picked,
  PlacementFile,
  type ProjectHost,
  placedSource,
} from "./workspace.ts";

// Menu accelerators from crates/ui-egui/src/menu_catalog.rs, plus the
// application's alternate file gestures. The host owns the file lifecycle.
export const shortcuts = [
  "Cmd+N",
  "Cmd+O",
  "Cmd+Alt+Shift+O",
  "Cmd+W",
  "Cmd+Alt+W",
  "Cmd+Alt+P",
  "Cmd+S",
  "Cmd+Shift+S",
  "Cmd+Alt+S",
  "F12",
  "Cmd+Alt+Shift+W",
  "Cmd+Alt+Shift+S",
  "Cmd+Alt+Shift+I",
  "Cmd+P",
  "Cmd+Alt+Shift+P",
  "Cmd+Q",
];

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
async function settle() {
  for (let frame = 0; frame < 3; frame++)
    await Promise.race([
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
      wait(100),
    ]);
}

// Only charge time between consecutive visible frames. A hidden host
// pane can suspend animation while ordinary timers continue to fire.
export class FrameBudget {
  private previous?: number;
  private elapsed = 0;
  constructor(private readonly limit: number) {}
  tick(time: number, visible: boolean) {
    if (visible && this.previous !== undefined)
      this.elapsed += Math.min(time - this.previous, 250);
    this.previous = visible ? time : undefined;
    return this.elapsed >= this.limit;
  }
}

function decode(text: string) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type Capture = ReturnType<typeof bundle> | ReturnType<typeof checkedPhotoshop>;
type Source = {
  name: string;
  target: string;
  clean: string;
  latest: Capture;
  lossless: boolean;
};

export function checkedSave(
  expected: string,
  download: string,
  bytes: Uint8Array,
  id?: string,
) {
  if (download !== expected)
    throw new Error("Return to the linked Photo document before saving.");
  const capture = bundle(bytes);
  if (capture.info.name !== expected || (id !== undefined && capture.id !== id))
    throw new Error("The saved document is not the linked document.");
  return capture;
}

// This build exposes only its browser services. Scope every hook to the
// pinned wasm-bindgen module. No patched DOM prototypes or network requests.
export class Editor {
  painted = false;
  private input?: { file: File; complete: () => void };
  private output?: (name: string, blob: Blob) => void;
  // egui checks the active widget on the next frame. In an opaque guest
  // a host file operation can arrive before the canvas has keyboard focus.
  // Route only our queued application commands to the canvas. DOM focus
  // and normal user key events stay with their real target.
  focusTarget(element: Element | null) {
    return this.opening || this.output || this.input ? this.canvas : element;
  }

  private object?: { url: string; blob: Blob };
  private unload?: EventListener;
  private gated = true;
  private preview = false;
  private opening = false;
  private pressed = false;
  private composing = false;
  private pending = false;
  private child = false;
  private commandQueued = false;
  private sequence = 0;

  private generation = 0;
  private importedSize?: Size;
  private source?: Source;
  private checking?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private failed = false;
  private changed = false;
  private tools?: FileTools;
  private placing?: Picked;
  private delivered?: Picked;
  private exporting = false;
  private drop?: DragEvent;
  private currentUri?: string;
  private currentName?: string;
  readonly preferences = editorPreferences(
    window.workSystemCraft?.preferences,
    document.documentElement.classList.contains("dark"),
  );

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly native: typeof import("craft-native"),
  ) {
    // rfd 0.17 presents a separate in-page picker on initial navigation.
    // Both paths receive only the linked File. Dismiss unrelated Open
    // requests, including those initiated by the application menu.
    const handled = new WeakSet<HTMLInputElement>();
    const chooser = new MutationObserver(() => {
      const input = document.querySelector(
        "#rfd-card > input#rfd-input[type=file]",
      );
      if (!(input instanceof HTMLInputElement) || handled.has(input)) return;
      const action = this.input ? "Ok" : "Cancel";
      const button = Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          "#rfd-card > button.rfd-button",
        ),
      ).find((item) => item.textContent === action);
      if (!button) return;
      handled.add(input);
      if (this.input) this.click(input);
      if (button.isConnected) button.click();
    });
    chooser.observe(document.body, { childList: true, subtree: true });
    canvas.addEventListener(
      "pointerdown",
      (event) => {
        if (!this.placing || this.gated || event.button !== 0) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const picked = this.placing;
        this.cancelPlacement();
        this.delivered = picked;
        const transfer = new DataTransfer();
        transfer.items.add(
          new PlacementFile([picked.file], picked.file.name, {
            type: picked.file.type,
          }),
        );
        this.drop = new DragEvent("drop", {
          dataTransfer: transfer,
          clientX: event.clientX,
          clientY: event.clientY,
          cancelable: true,
        });
        try {
          canvas.dispatchEvent(this.drop);
          canvas.focus({ preventScroll: true });
        } finally {
          this.drop = undefined;
        }
      },
      true,
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") this.delivered = undefined;
        if (event.key === "Escape" && this.placing) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.cancelPlacement();
        }
      },
      true,
    );
    for (const kind of [
      "pointerdown",
      "touchstart",
      "mousedown",
      "dblclick",
      "drop",
      "contextmenu",
    ]) {
      canvas.addEventListener(
        kind,
        (event) => {
          if (
            this.opening ||
            this.gated ||
            (kind === "drop" && event !== this.drop)
          ) {
            event.preventDefault();
            event.stopImmediatePropagation();
          } else if (kind === "pointerdown") this.pressed = true;
        },
        true,
      );
    }
    for (const kind of [
      "pointerup",
      "pointercancel",
      "keyup",
      "input",
      "paste",
      "cut",
      "compositionend",
      "blur",
    ]) {
      window.addEventListener(
        kind,
        (event) => {
          // Using the project chooser or host controls isn't an edit.
          if (
            !(
              this.pressed &&
              (kind === "pointerup" || kind === "pointercancel")
            ) &&
            event.target instanceof Element &&
            event.target.closest(".photo-panel,#craft-banners,#rfd-card")
          )
            return;
          if (kind === "blur" && event.target !== window) return;
          if (kind === "compositionend" || kind === "blur")
            this.composing = false;
          if (
            kind === "pointerup" ||
            kind === "pointercancel" ||
            kind === "blur"
          )
            this.pressed = false;
          this.activity();
        },
        true,
      );
    }
    window.addEventListener(
      "compositionstart",
      () => {
        this.composing = true;
      },
      true,
    );
  }

  bind() {
    this.native.photo_bind((kind, value) => {
      // The native frame must finish before a dialog, focus change or host
      // update can reenter wasm. A reload invalidates the captured tools.
      const tools = this.tools;
      queueMicrotask(() => {
        if (!tools || tools !== this.tools || this.opening || this.gated)
          return;
        if (kind === "revision") this.activity();
        if (kind === "enabled") tools.enabled(value);
        if (kind === "activity") {
          this.commandQueued = false;
          this.activity();
        }
        if (kind === "child") {
          this.child = value === "open";
          tools.child(this.child);
          this.activity();
        }
        if (kind === "replace" && this.native.photo_selection() === value)
          tools.replace(value);
      });
    });
  }

  theme(dark: boolean) {
    this.native.photo_theme(dark);
  }

  private command(id: string) {
    if (
      this.gated ||
      this.opening ||
      this.pressed ||
      this.composing ||
      this.placing ||
      this.input ||
      this.exporting ||
      this.output ||
      this.commandQueued ||
      this.currentUri !== window.workSystemCraft?.resourceUri
    )
      throw new Error(
        "Finish the current operation before running this command.",
      );
    this.canvas.focus({ preventScroll: true });
    if (!this.native.photo_command(id))
      throw new Error("This command is unavailable.");
    this.commandQueued = true;
  }

  listen(
    target: EventTarget,
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ) {
    if (target === window && type === "beforeunload") {
      // Upstream's unsaved flag is updated at the end of each egui frame.
      // Work System handles the actual unload and conflict prompts.
      this.unload = listener;
      return;
    }
    if (target === this.canvas && (type === "keydown" || type === "keyup")) {
      this.canvas.addEventListener(`photocraft:${type}`, listener);
    }
    target.addEventListener(type, listener, options);
  }

  url(blob: Blob) {
    const url = URL.createObjectURL(blob);
    this.object = { url, blob };
    return url;
  }

  click(element: HTMLElement) {
    if (element instanceof HTMLInputElement && element.type === "file") {
      const input = this.input;
      this.input = undefined;
      if (!input) {
        element.dispatchEvent(new Event("cancel"));
        return;
      }
      const transfer = new DataTransfer();
      transfer.items.add(input.file);
      element.files = transfer.files;
      element.dispatchEvent(new Event("change", { bubbles: true }));
      input.complete();
      return;
    }
    if (element instanceof HTMLAnchorElement) {
      const object = this.object;
      this.object = undefined;
      if (object && element.href === object.url && element.download) {
        // A capture is internal, including the baseline at open. An
        // unsolicited native Save (even a late one) never creates a copy.
        if (this.output) this.output(element.download, object.blob);
        else if (
          this.tools &&
          !this.opening &&
          !this.gated &&
          !this.exporting &&
          /\.(png|jpe?g|webp|tiff?|tga|ico)$/i.test(element.download)
        ) {
          const api = window.workSystemCraft;
          if (api?.resourceUri === this.currentUri)
            void api
              .exportFile(element.download, object.blob)
              .catch(() => api.notice("Couldn’t export this image."));
        }
      }
      return;
    }
    element.click();
  }

  private key(key: string, command = true, shift = false, alt = false) {
    for (const type of ["keydown", "keyup"]) {
      this.canvas.dispatchEvent(
        new KeyboardEvent(`photocraft:${type}`, {
          key,
          ctrlKey: command,
          altKey: alt,
          shiftKey: shift,
          cancelable: true,
        }),
      );
    }
  }

  private unsaved() {
    const event = new Event("beforeunload", { cancelable: true });
    this.unload?.(event);
    return event.defaultPrevented;
  }

  private visible() {
    return (
      !document.hidden &&
      this.canvas.isConnected &&
      this.canvas.clientWidth > 1 &&
      this.canvas.clientHeight > 1 &&
      this.canvas.width > 1 &&
      this.canvas.height > 1
    );
  }

  // Do not send Ctrl+O into egui's startup/layout pass. The frame after
  // the first real draw also gives egui a turn to synchronize focus.
  private async waitForCanvas() {
    const budget = new FrameBudget(12000);
    let ready = false;
    for (;;) {
      const time = await new Promise<number>((resolve) =>
        requestAnimationFrame(resolve),
      );
      const visible = this.visible();
      if (budget.tick(time, visible))
        throw new Error("Photo could not render the document canvas.");
      const drawn = visible && this.painted;
      if (ready && drawn) return;
      ready = drawn;
    }
  }

  private deadline(ms: number, expire: () => void) {
    const budget = new FrameBudget(ms);
    const tick = (time: number) => {
      if (budget.tick(time, this.visible())) expire();
      else frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }

  private async pick(file: File, replace = false) {
    await new Promise<void>((resolve, reject) => {
      const cancel = this.deadline(6000, () => {
        this.input = undefined;
        reject(new Error("Photo could not open the file picker."));
      });
      this.input = {
        file,
        complete: () => {
          cancel();
          resolve();
        },
      };
      if (replace) this.key("F10", false, true, true);
      else this.key("o");
    });
    await settle();
  }

  private async download(action: "save" | "png") {
    if (this.output)
      throw new Error("Wait for the current file operation to finish.");
    return new Promise<{ blob: Blob; name: string }>((resolve, reject) => {
      const cancel = this.deadline(6000, () => {
        this.output = undefined;
        reject(
          new Error("Finish the current operation in Photo and try again."),
        );
      });
      this.output = (name, blob) => {
        this.output = undefined;
        cancel();
        resolve({ blob, name });
      };
      if (action === "png") this.key("F8", false, true, true);
      else this.key("s");
    });
  }

  private photoshop(name: string, input = new Uint8Array(), id = "") {
    return new Promise<ReturnType<typeof checkedPhotoshop>>(
      (resolve, reject) => {
        const cancel = this.deadline(12000, () =>
          reject(new Error("Photo did not finish the Photoshop request.")),
        );
        const queued = this.native.photo_psd(
          name,
          id,
          input,
          (metadata, bytes) => {
            cancel();
            try {
              resolve(checkedPhotoshop(name, id, input, metadata, bytes));
            } catch (error) {
              reject(error);
            }
          },
        );
        if (!queued) {
          cancel();
          reject(new Error("Finish the current Photoshop operation first."));
        }
      },
    );
  }

  private async snapshot(target: string, id?: string): Promise<Capture> {
    if (isPhotoshop(target) && id) return this.photoshop(target, undefined, id);
    const file = await this.download("save");
    return checkedSave(
      target,
      file.name,
      new Uint8Array(await file.blob.arrayBuffer()),
      id,
    );
  }

  canSaveOpened(name: string) {
    return !!this.source?.lossless && this.source.name === name;
  }

  readOnly(active: boolean) {
    this.gated = active || this.preview || !this.source?.lossless;
    this.tools?.allowEditing(!this.gated);
    if (this.gated) {
      this.cancelPlacement();
      this.commandQueued = false;
      this.delivered = undefined;
      clearTimeout(this.timer);
      this.pressed = this.pending = this.composing = false;
    }
  }

  async open(
    name: string,
    base64: string,
    preview: boolean,
    host?: ProjectHost,
  ) {
    if (preview) throw new Error("Photo previews do not use the editor.");
    if (this.child) throw new Error("Return to the image before reopening it.");
    this.commandQueued = false;
    this.native.photo_access(false, "[]");
    this.tools?.dispose();
    this.tools = undefined;
    this.placing = this.delivered = undefined;
    const api = window.workSystemCraft;
    this.currentUri = api?.resourceUri;
    this.currentName = undefined;
    this.opening = true;
    this.preview = preview;
    this.gated = true;
    clearTimeout(this.timer);
    try {
      await this.checking;
      this.sequence = 0;
      this.source = undefined;
      this.changed = false;
      this.pending = false;
      this.failed = false;
      this.pressed = this.composing = false;
      const bytes = decode(base64);
      if (!bytes.length) throw new Error("The image file is empty.");
      const native = /\.pcraft$/i.test(name);
      const input = native ? bundle(bytes) : null;
      this.importedSize = input ? undefined : (imageSize(bytes) ?? undefined);

      await this.waitForCanvas();
      if (this.generation) {
        // Web saves are unconfirmed downloads from egui's perspective.
        // Allow its modal to finish opening before addressing it. Only
        // discard on a host-directed replacement of this frame's document.
        this.key("w");
        await settle();
        await wait(500);
        if (this.unsaved()) {
          this.key("d");
          for (let attempt = 0; attempt < 20 && this.unsaved(); attempt++)
            await wait(80);
          if (this.unsaved())
            throw new Error("Finish the active operation before reloading.");
          await wait(400);
        }
      }
      this.native.photo_release();
      const number = ++this.generation;
      const stem = name.slice(0, name.lastIndexOf("."));
      const session = number === 1 ? stem : `${stem} (${number})`;
      if (isPhotoshop(name)) {
        const latest = await this.photoshop(name, bytes);
        this.source = {
          name,
          target: name,
          latest,
          clean: latest.manifest,
          lossless: latest.writable,
        };
      } else {
        // Web opens carry no path. In save_dialog_flow, a pathless .pdn
        // document suggests the lossless .pcraft writer. Only the in-memory
        // display name needs this hint. The actual file remains a native ZIP.
        const file = new File(
          [input ? input.rename(`${session}.pdn`) : bytes],
          name,
        );
        await this.pick(file);
        await wait(200);
        await this.waitForCanvas();
        if (input) {
          const target = `${session}.pcraft`;
          const latest = await this.snapshot(target);
          this.source = {
            name,
            target,
            latest,
            clean: latest.manifest,
            lossless: input.equivalent(latest.manifest),
          };
          // Remain locked until the kit reports the file's actual editability.
        }
      }
      if (host && api && this.currentUri?.startsWith("ws-file://")) {
        this.tools = new FileTools(
          api,
          host,
          native && !!this.source?.lossless,
          () => this.source?.latest.embedded ?? [],
          {
            exportCopy: (format) => this.exportCopy(name, format),
            place: (picked, replace, target) =>
              this.place(picked, replace, target),
            command: (id) => this.command(id),
            selection: () => this.native.photo_selection(),
            access: (editable, sources) =>
              this.native.photo_access(editable, sources),
            cancel: () => this.cancelPlacement(),
          },
        );
      }
      // Fit to the actual pane, including small image bundles. The web
      // layout is single-document from the first frame, even on reload.
      this.fit();
      await settle();
      this.currentName = name;
    } finally {
      this.opening = false;
    }
  }

  private cancelPlacement() {
    this.placing = undefined;
    this.tools?.placement();
  }

  private async place(picked: Picked, replace: boolean, target?: string) {
    const source = this.source;
    if (
      !source ||
      this.child ||
      this.commandQueued ||
      this.gated ||
      this.opening ||
      this.exporting ||
      this.input ||
      this.composing ||
      this.pressed
    )
      throw new Error("Finish the current operation before placing an image.");
    this.canvas.focus({ preventScroll: true });
    await this.refresh();
    if (
      source !== this.source ||
      this.gated ||
      this.currentUri !== window.workSystemCraft.resourceUri
    )
      return;
    if (!replace) {
      this.placing = picked;
      this.tools?.placement(picked.file.name);
      return;
    }
    if (!target || this.native.photo_selection() !== target)
      throw new Error("Select the original Smart Object and try again.");
    this.delivered = picked;
    this.native.photo_replace(target);
    try {
      await this.pick(picked.file, true);
      this.activity();
    } catch {
      this.delivered = undefined;
      throw new Error(
        "Select an embedded Smart Object before replacing its contents.",
      );
    } finally {
      this.native.photo_replace("");
    }
  }

  // Shift+Alt+F8 is the pinned engine's full-size composite encoder.
  // download() consumes its Blob inside the bridge, before any host handoff.
  private async composite() {
    const png = await this.download("png");
    if (
      png.blob.type !== "image/png" ||
      !png.name.toLowerCase().endsWith(".png")
    )
      throw new Error("Photo didn’t return a PNG image.");
    return png.blob;
  }

  async print(name: string) {
    const generation = this.generation;
    if (
      this.child ||
      this.commandQueued ||
      name !== this.currentName ||
      this.currentUri !== window.workSystemCraft?.resourceUri ||
      this.opening ||
      this.exporting ||
      this.placing ||
      this.input ||
      this.output ||
      this.checking ||
      this.failed ||
      this.pressed ||
      this.composing
    )
      throw new Error("Finish the current operation before printing.");
    // The engine only receives the composite shortcut while its canvas owns focus.
    this.canvas.focus({ preventScroll: true });
    await settle();
    if (generation !== this.generation || this.opening) return undefined;
    this.exporting = true;
    try {
      const png = await this.composite();
      const bytes = new Uint8Array(await png.arrayBuffer());
      if (
        generation !== this.generation ||
        this.currentUri !== window.workSystemCraft?.resourceUri ||
        this.opening
      )
        return undefined;
      if (!imageSize(bytes) || bytes[0] !== 0x89)
        throw new Error("Photo could not render the image for printing.");
      return bytes;
    } finally {
      this.exporting = false;
      if (this.pending) this.activity();
    }
  }

  private async exportCopy(name: string, format: Output) {
    const api = window.workSystemCraft;
    const generation = this.generation;
    const source = this.source;
    if (
      !api ||
      !this.tools ||
      this.child ||
      this.commandQueued ||
      this.exporting ||
      this.placing ||
      this.input ||
      this.pressed ||
      this.composing
    )
      throw new Error("Finish the current operation before exporting.");
    this.canvas.focus({ preventScroll: true });
    if (!this.gated && source) this.pending = true;
    await this.refresh();
    if (
      generation !== this.generation ||
      api.resourceUri !== this.currentUri ||
      this.opening
    )
      return;
    if (this.failed || this.pending || this.output)
      throw new Error(
        "Return to the linked document and finish the current operation.",
      );
    const filename = outputName(name, format);
    this.exporting = true;
    let bytes: Blob | Uint8Array;
    try {
      if (format === "pcraft") {
        if (!source?.lossless)
          throw new Error("A layered copy is unavailable for this file.");
        bytes = source.latest.rename(filename);
      } else {
        const png = await this.composite();
        bytes = format === "png" ? png : await jpeg(png);
      }
    } finally {
      this.exporting = false;
      if (this.pending) this.activity();
    }
    if (
      generation !== this.generation ||
      this.currentUri !== api.resourceUri ||
      this.opening
    )
      return;
    await api.exportFile(filename, bytes);
  }

  private activity() {
    if (this.opening || this.gated || !this.source) return;

    this.pending = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), 250);
  }

  private dirty(value: boolean) {
    if (this.changed === value) return;
    this.changed = value;
    this.canvas.dispatchEvent(
      new CustomEvent("photocraft:dirty", { detail: { dirty: value } }),
    );
  }

  private async check(source: Source) {
    await settle();
    if (this.gated || this.source !== source || this.opening) return;
    if (this.child || this.commandQueued || this.composing || this.pressed) {
      if (this.child && this.unsaved()) this.dirty(true);
      this.pending = true;
      return;
    }
    if (!this.unsaved() && !this.sequence && !this.failed) return;
    try {
      const capture = await this.snapshot(source.target, source.latest.id);
      if (this.source !== source || this.gated) return;
      this.failed = false;
      if (source.latest.manifest !== capture.manifest) {
        this.sequence++;
        if (this.delivered) {
          const linked = placedSource(
            source.latest.embedded,
            capture.embedded,
            this.delivered,
          );
          this.delivered = undefined;
          if (linked) this.tools?.record(linked);
        }
      }
      source.latest = capture;
      this.tools?.syncSources();
      this.dirty(capture.manifest !== source.clean);
    } catch (error) {
      if (this.source !== source || this.gated) return;
      if (!this.failed && isPhotoshop(source.name) && error instanceof Error)
        window.workSystemCraft?.notice(error.message);
      this.failed = true;
      this.dirty(true);
    }
  }

  private async refresh() {
    if (this.checking) await this.checking;
    if (
      this.pending &&
      !this.commandQueued &&
      !this.gated &&
      !this.exporting &&
      !this.pressed &&
      !this.composing &&
      this.source
    ) {
      this.pending = false;
      this.checking = this.check(this.source).finally(() => {
        this.checking = undefined;
      });
      await this.checking;
    }
  }

  async inspect(): Promise<CraftDocument> {
    await this.refresh();
    return {
      token: String(this.sequence),
      undo: 0,
      busy:
        this.child ||
        this.commandQueued ||
        this.exporting ||
        this.pressed ||
        this.composing ||
        this.pending ||
        this.opening,
    };
  }

  async save() {
    const source = this.source;
    if (
      !source ||
      this.child ||
      this.commandQueued ||
      this.gated ||
      this.opening ||
      this.pressed ||
      this.composing
    )
      throw new Error("This document cannot be saved now.");
    if (this.failed || isPhotoshop(source.name)) this.pending = true;
    await this.refresh();
    if (this.failed || this.gated || this.source !== source || this.pending)
      throw new Error("The current Photo document could not be saved.");
    if (this.currentUri !== window.workSystemCraft?.resourceUri)
      throw new Error("The linked image changed.");
    const bytes = source.latest.rename(source.name);
    source.clean = source.latest.manifest;
    this.canvas.dispatchEvent(
      new CustomEvent("photocraft:save", {
        detail: { name: source.name, bytes: bytes.buffer },
      }),
    );
    this.dirty(false);
  }

  fit() {
    this.key("0");
  }
  undo() {
    this.key("z");
  }
  redo() {
    this.key("z", true, true);
  }
  dimensions() {
    return this.source?.latest.info.size ?? this.importedSize;
  }
  docInspect(): PhotoDocument | null {
    return this.source?.latest.info ?? null;
  }
  uiInspect() {
    return { preview: this.preview, readOnly: this.gated, dirty: this.changed };
  }
  commands() {
    return shortcuts;
  }
  // Header actions use the closed native dispatcher. No general command server.
  request(): never {
    throw new Error("Photo Web has no control server.");
  }
  execute(): never {
    throw new Error("Photo Web has no command API.");
  }
}
