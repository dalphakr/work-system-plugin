import type { CraftDocument } from "@work-system/craft-plugin-kit/types";
import { bundle, type PhotoDocument } from "./bundle.ts";
import { imageSize, type Size } from "./image.ts";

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

type Capture = ReturnType<typeof bundle>;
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
    throw new Error("Return to the linked PhotoCraft document before saving.");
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
    return this.opening || this.output ? this.canvas : element;
  }

  private object?: { url: string; blob: Blob };
  private unload?: EventListener;
  private gated = true;
  private preview = false;
  private opening = false;
  private pressed = false;
  private composing = false;
  private pending = false;
  private sequence = 0;

  private generation = 0;
  private importedSize?: Size;
  private source?: Source;
  private checking?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private failed = false;
  private changed = false;
  private stored = new Map([
    [
      "photocraft.preferences",
      JSON.stringify({
        interface: {
          language: "en",
          appearanceMode: document.documentElement.classList.contains("dark")
            ? "dark"
            : "light",
        },
      }),
    ],
  ]);
  readonly preferences = {
    getItem: (key: string) => this.stored.get(key) ?? null,
    setItem: (key: string, value: string) => this.stored.set(key, value),
    removeItem: (key: string) => this.stored.delete(key),
  };

  constructor(private readonly canvas: HTMLCanvasElement) {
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
          if (this.opening || this.gated || kind === "drop") {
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
        () => {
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
        this.output?.(element.download, object.blob);
      }
      return;
    }
    element.click();
  }

  private key(key: string, command = true, shift = false) {
    for (const type of ["keydown", "keyup"]) {
      this.canvas.dispatchEvent(
        new KeyboardEvent(`photocraft:${type}`, {
          key,
          ctrlKey: command,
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
        throw new Error("PhotoCraft could not render the document canvas.");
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

  private async pick(file: File) {
    await new Promise<void>((resolve, reject) => {
      const cancel = this.deadline(6000, () => {
        this.input = undefined;
        reject(new Error("PhotoCraft could not open the file picker."));
      });
      this.input = {
        file,
        complete: () => {
          cancel();
          resolve();
        },
      };
      this.key("o");
    });
    await settle();
  }

  private async snapshot(target: string, id?: string): Promise<Capture> {
    const file = await new Promise<{ blob: Blob; name: string }>(
      (resolve, reject) => {
        const cancel = this.deadline(6000, () => {
          this.output = undefined;
          reject(
            new Error(
              "Finish the current operation in PhotoCraft and try again.",
            ),
          );
        });
        this.output = (name, blob) => {
          this.output = undefined;
          cancel();
          resolve({ blob, name });
        };
        this.key("s");
      },
    );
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
    if (this.gated) {
      clearTimeout(this.timer);
      this.pressed = this.pending = this.composing = false;
    }
  }

  async open(name: string, base64: string, preview: boolean) {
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
      const number = ++this.generation;
      const stem = name.slice(0, name.lastIndexOf("."));
      const session = number === 1 ? stem : `${stem} (${number})`;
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
      if (preview && number === 1) {
        this.key("Tab", false);
        await settle();
        this.fit();
      }
    } finally {
      this.opening = false;
    }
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
    if (!this.unsaved() && !this.sequence && !this.failed) return;
    try {
      const capture = await this.snapshot(source.target, source.latest.id);
      if (this.source !== source || this.gated) return;
      this.failed = false;
      if (source.latest.manifest !== capture.manifest) this.sequence++;
      source.latest = capture;
      this.dirty(capture.manifest !== source.clean);
    } catch {
      this.failed = true;
      this.dirty(true);
    }
  }

  private async refresh() {
    if (this.checking) await this.checking;
    if (
      this.pending &&
      !this.gated &&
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
      busy: this.pressed || this.composing || this.pending || this.opening,
    };
  }

  async save() {
    const source = this.source;
    if (!source || this.gated || this.opening || this.pressed || this.composing)
      throw new Error("This document cannot be saved now.");
    if (this.failed) this.pending = true;
    await this.refresh();
    if (this.failed || this.gated || this.source !== source || this.pending)
      throw new Error("The current PhotoCraft document could not be saved.");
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
    this.key("z", true);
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
  // The kit binds these two methods on startup. The web release has no
  // desktop command server. Only the browser services above are used.
  request(): never {
    throw new Error("PhotoCraft Web has no control server.");
  }
  execute(): never {
    throw new Error("PhotoCraft Web has no command API.");
  }
}
