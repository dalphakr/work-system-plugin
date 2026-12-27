import {
  pluginBridge,
  pluginBridgeResults,
} from "@work-system/protocol/plugins";
import { Button } from "@work-system/ui/components/ui/button";
import { FileBannerArea } from "@work-system/ui/patterns/files/file-banner";
import { formatFileSize } from "@work-system/ui/patterns/files/file-format";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { fromBase64 } from "./bytes.ts";
import { type CraftPage, startCraftEngine } from "./craft-engine.ts";
import { Busy, type DocumentState, DocumentSync } from "./document-sync.ts";
import { EngineFailure, OpenFailure } from "./errors.ts";
import { adapterRequestAllowed, documentResource } from "./file-resource.ts";
import { connectHost, errorCode, HostError } from "./host.ts";
import { hostShortcut } from "./host-keys.ts";
import { startJob } from "./job.ts";
import {
  acceptsFileAction,
  describeFileAction,
  type FileAction,
  fileActions,
  needsMenuFallback,
  observeFileActions,
} from "./menu.ts";
import { AttachmentPreview } from "./preview.ts";
import { editsOnKey, ReadOnlyGuard, shortcutMatcher } from "./read-only.ts";
import { sourceSave } from "./source-save.ts";
import type { CraftAdapter, CraftStart, Json } from "./types.ts";
import { type SaveRefusal, saveLinked } from "./unsafe-overwrite.ts";
import { attachWorkspace } from "./workspace.ts";

const linkedFile = z.object({
  name: z.string(),
  resourceUri: z.string(),
  ref: z.string().optional(),
  writable: z.boolean().optional(),
  canComment: z.boolean().optional(),
  attachment: z.boolean().optional(),
});
const size = z.object({
  width: z.number().optional(),
  height: z.number().optional(),
});
const frameContext = z.object({
  file: linkedFile.optional(),
  writable: z.boolean().optional(),
  canComment: z.boolean().optional(),
  attachment: z.boolean().optional(),
  size: size.optional(),
  member: z.object({ name: z.string() }).optional(),
  printPdf: z.boolean().optional(),
  fileMenu: z.boolean().optional(),
  backgroundJobs: z.boolean().optional(),
  fileWorkspace: z.boolean().optional(),
});
const hostContext = z.object({
  theme: z.enum(["light", "dark"]).optional(),
  displayMode: z.string().optional(),
  "work-system/context": frameContext.optional(),
});
const initialized = z.object({
  hostContext,
  hostCapabilities: z
    .object({ updateModelContext: z.unknown().optional() })
    .optional(),
});
const toolInput = z.object({
  arguments: z.object({ file: linkedFile, size: size.optional() }),
});
const change = z.object({
  uri: z.string(),
  reason: z.enum(["changed", "deleted", "sourceChanged"]).default("changed"),
  etag: z.string().optional(),
});
const byteSize = z.object({ byteSize: z.number().int().nonnegative() });

type LinkedFile = z.output<typeof linkedFile>;
type FrameContext = z.output<typeof frameContext>;

export type ScreenState = {
  engine: "starting" | "ready" | "failed";
  initFailed: boolean;
  preview: boolean;
  file?: LinkedFile;
  doc?: DocumentState;
  /** The extension the app reads but can't save, when the file is otherwise writable. */
  unsaved?: string;
  notice?: string;
  printPdf?: boolean;
  printing?: boolean;
  fileWorkspace?: boolean;
};

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** One File or Preview frame: the host link, the app and the file's sync. */
class CraftFileScreen {
  private state: ScreenState = {
    engine: "starting",
    initFailed: false,
    preview: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly jobChanges = new EventTarget();
  private readonly host;
  private readonly guard: ReadOnlyGuard;
  private scope?: FrameContext;
  private file?: LinkedFile;
  private sync?: DocumentSync;
  private resource?: ReturnType<typeof documentResource>;
  private engine?: Promise<CraftPage>;
  private page?: CraftPage;
  private closed = false;
  private readonly lifetime = new AbortController();
  private preview = false;
  private previewSurface?: AttachmentPreview;
  private menuRevision = 0;
  private legacyMenu = false;
  private menuSignature = "";
  private menuCommands: FileAction[] = [];
  private theme?: "light" | "dark";
  private shareContext = false;
  private lastContext?: string;
  private contextTimer?: ReturnType<typeof setTimeout>;
  private commentsAvailable = false;
  private outdatedTimer?: ReturnType<typeof setTimeout>;
  private lastOutdated?: string;
  private markerRevision = 0;
  private switching = Promise.resolve();
  private fileKey?: (event: KeyboardEvent) => boolean;
  private pendingSave?: {
    file: LinkedFile;
    sync: DocumentSync;
    resolve: (bytes: Uint8Array) => void;
  };
  private editsSinceSave = 0;

  constructor(private readonly adapter: CraftAdapter) {
    this.guard = new ReadOnlyGuard({
      undoDepth: async () => (await adapter.inspect(await this.ready())).undo,
      undo: async () => adapter.undo(await this.ready()),
      redo: async () => adapter.redo(await this.ready()),
      notice: () => this.readOnlyNotice(),
      editsOnKey: (event) => (adapter.editsOnKey ?? editsOnKey)(event),
    });
    // The app's file shortcuts go to the host, which owns files (07 PB-16).
    // Start in the current editor, before canvas key handlers take focus.
    window.addEventListener(
      "keydown",
      (event) => {
        if (
          !this.canPrint() ||
          event.isComposing ||
          event.defaultPrevented ||
          !(event.metaKey || event.ctrlKey) ||
          event.altKey ||
          event.shiftKey ||
          event.code !== "KeyP"
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) void this.print();
      },
      true,
    );
    window.addEventListener("keydown", (event) => {
      if (!this.preview && !event.defaultPrevented && this.fileKey?.(event))
        event.preventDefault();
    });
    for (const type of ["keyup", "pointerup", "paste", "drop"])
      window.addEventListener(type, () => this.activity(), true);
    window.addEventListener(
      "wheel",
      (event) => {
        if (event.isTrusted && (event.deltaX || event.deltaY))
          this.contextLater();
      },
      { capture: true, passive: true },
    );
    window.addEventListener("blur", () => void this.sync?.flush());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) void this.sync?.flush();
    });
    this.host = connectHost((method, params) => this.handle(method, params));
    void this.initialize();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly snapshot = () => this.state;

  retry() {
    if (this.state.initFailed) void this.initialize();
    else void this.sync?.load();
  }

  retrySave() {
    void this.sync?.flush(true);
  }

  private set(change: Partial<ScreenState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
    this.publishMenu();
  }

  private ready() {
    return this.engine ?? Promise.reject(new EngineFailure("Not started."));
  }

  private async initialize() {
    this.set({ initFailed: false });
    try {
      const result = initialized.parse(
        await this.host.request("ui/initialize", {
          protocolVersion: "2026-01-26",
          appInfo: {
            name: this.adapter.title,
            version: import.meta.env.WS_PLUGIN_VERSION,
          },
          appCapabilities: { experimental: { "work-system/fileSync": {} } },
        }),
      );
      if (this.closed) return;
      const context = result.hostContext;
      this.preview = context.displayMode === "inline";
      this.shareContext =
        !this.preview && result.hostCapabilities?.updateModelContext != null;
      this.scope = context["work-system/context"];
      this.applyTheme(context.theme);
      this.host.notify("ui/notifications/initialized");
      if (!this.preview && !this.scope?.attachment) {
        this.adapter.bindHost?.({
          request: async (method, params) => {
            const file = this.file;
            if (
              this.closed ||
              this.preview ||
              !adapterRequestAllowed(method, params, {
                resourceUri: file?.resourceUri,
                fileWorkspace: this.scope?.fileWorkspace,
                attachment: this.scope?.attachment || file?.attachment,
                ref: file?.ref,
                writable:
                  !!file &&
                  this.hostWrites(file) &&
                  this.state.doc?.shown === true &&
                  !this.state.doc.reopening &&
                  !this.state.doc.problem,
              })
            )
              throw new Error("This file operation is unavailable.");
            return this.host.request(method, params);
          },
        });
      }
      await attachWorkspace(this.host, {
        print: this.scope?.printPdf === true,
        background: this.scope?.backgroundJobs === true,
        jobChanges: this.jobChanges,
        jobsEnabled: () =>
          !!this.file &&
          this.hostWrites(this.file) &&
          !this.file.ref &&
          !this.file.attachment &&
          this.scope?.backgroundJobs === true,
        uri: () => this.file?.resourceUri ?? this.scope?.file?.resourceUri,
        preview: this.preview,
        project: !this.scope?.attachment && !this.scope?.file?.ref,
        notice: (message) => {
          if (!this.closed) this.set({ notice: message });
        },
        markSeparateDirty: () => this.sync?.markSeparateDirty() ?? false,
        flush: async () => this.sync?.flush(true) ?? false,
        signal: this.lifetime.signal,
      });
      if (this.closed) return;
      this.set({
        preview: this.preview,
        printPdf: this.scope?.printPdf,
        fileWorkspace: this.scope?.fileWorkspace,
      });
      if (this.preview)
        this.host.notify("ui/notifications/size-changed", {
          height: this.scope?.size?.height ?? 360,
        });
      if (this.preview) {
        this.previewSurface ??= new AttachmentPreview(this.adapter);
      } else {
        observeFileActions(() => this.publishMenu(), this.lifetime.signal);
        this.engine ??= this.start({
          author: this.scope?.member?.name,
          preview: false,
        });
        this.engine.catch(() => {});
      }
      if (this.scope?.file) await this.show(this.scope.file);
    } catch {
      if (!this.closed) this.set({ initFailed: true });
    }
  }

  private async start(start: CraftStart) {
    const { adapter } = this;
    try {
      const page = await startCraftEngine(adapter.id, adapter.query(start), {
        readAsset: (name, offset) =>
          this.host.request(
            "work-system/resources/inlineData",
            { name, offset },
            this.lifetime.signal,
          ),
        dirty: (dirty) => {
          if (dirty) ++this.editsSinceSave;
          this.sync?.appDirty(dirty);
          if (dirty) void this.guard.check();
        },
        separateOutput: (bytes, name) => {
          this.sync?.appSaved(false);
          if (
            !this.preview &&
            this.file &&
            !this.file.attachment &&
            !this.file.ref
          )
            void window.workSystemCraft.exportFile(name, bytes);
        },
        saved: (bytes, name) => this.appSaved(bytes, name),
        holdsKey: (event) =>
          event.type !== "keyup" &&
          (hostShortcut(event) ||
            !!this.fileKey?.(event) ||
            this.guard.holdsKey(event)),
      });
      await adapter.ready(page, start);
      if (this.theme) await adapter.theme(page, this.theme).catch(() => {});
      if (!this.preview)
        this.fileKey = shortcutMatcher(
          await adapter.fileShortcuts(page).catch(() => []),
        );
      this.page = page;
      this.set({ engine: "ready" });
      return page;
    } catch (error) {
      this.set({ engine: "failed" });
      throw error;
    }
  }

  /**
   * The app saved. When it stores the file itself, a save of another type,
   * such as JSON chosen over a lossy workbook, is not this file.
   */
  private appSaved(bytes: Uint8Array, name: string) {
    const pending = this.pendingSave;
    const file = pending?.file ?? this.file;
    const sync = pending?.sync ?? this.sync;
    const extension = file && extensionOf(file.name);
    if (
      extension &&
      this.adapter.formats[extension]?.save === "app" &&
      extensionOf(name) !== extension
    ) {
      sync?.appSaved(false);
      return;
    }
    sync?.appSaved(!!pending);
    this.editsSinceSave = 0;
    this.pendingSave = undefined;
    pending?.resolve(bytes);
  }

  private canReadComments(file = this.file) {
    return (
      !this.preview &&
      !!file &&
      !this.scope?.attachment &&
      !file.attachment &&
      file.resourceUri.startsWith("ws-file://")
    );
  }

  /** The host lets this frame write the file (07 PB-10). */
  private hostWrites(file: LinkedFile) {
    return (
      !this.preview &&
      file.ref === undefined &&
      !this.scope?.attachment &&
      !file.attachment &&
      file.resourceUri.startsWith("ws-file://") &&
      (this.scope?.writable ?? file.writable) === true
    );
  }

  private saves(file: LinkedFile) {
    return this.adapter.formats[extensionOf(file.name)]?.save !== undefined;
  }

  private canWrite(file: LinkedFile) {
    return this.hostWrites(file) && this.saves(file);
  }

  private async show(next: LinkedFile, context?: FrameContext) {
    if (this.closed) return;
    // Apply permission changes to the live document even during a pending save.
    const refresh = () => {
      const current = this.file;
      if (current?.resourceUri !== next.resourceUri) return false;
      if (context) this.scope = context;
      this.file = { ...current, ...next };
      this.set({ file: this.file, unsaved: this.unsavedOf(this.file) });
      this.sync?.setWritable(this.canWrite(this.file));
      this.updateGuard();
      return true;
    };
    if (refresh()) return;
    const switched = this.switching.then(async () => {
      if (this.closed || refresh()) return;
      const previous = this.sync;
      const current = this.file;
      // A linked save, companion or refusal retry must see the original
      // scope and URI through capture, validation and host acknowledgement.
      if (previous) {
        const saved = await previous.flush(true).catch(() => false);
        if (this.closed || this.sync !== previous) return;
        if (!saved || previous.dirty)
          throw new Error("The current changes could not be saved.");
        previous.dispose();
      }
      this.previewSurface?.clear();
      this.clearMarkers();
      this.sync = undefined;
      this.resource = undefined;
      this.commentsAvailable = false;
      this.lastOutdated = undefined;
      this.lastContext = undefined;
      if (current)
        void this.host
          .request("resources/unsubscribe", { uri: current.resourceUri })
          .catch(() => {});
      if (context) this.scope = context;
      this.file = next;
      await this.load(next);
    });
    this.switching = switched.catch(() => {});
    await switched;
  }

  private unsavedOf(file: LinkedFile) {
    return this.hostWrites(file) &&
      !this.adapter.localEdits?.(file.name) &&
      (!this.saves(file) || this.adapter.canSaveOpened?.(file.name) === false)
      ? extensionOf(file.name)
      : undefined;
  }

  private async load(file: LinkedFile) {
    const { host } = this;
    const uri = file.resourceUri;
    this.resource = documentResource(
      host,
      uri,
      this.adapter.formats[extensionOf(file.name)]?.folderMember,
    );
    const sync: DocumentSync = new DocumentSync(
      {
        ...this.resource,
        editing: async (dirty, revision) => {
          await host.request("work-system/editing", { dirty, revision });
        },
      },
      {
        canSaveOpened: () => this.adapter.canSaveOpened?.(file.name) ?? true,
        canOverwrite: this.adapter.canOverwrite
          ? async (blob) => {
              const page = await this.ready();
              return (
                this.sync === sync &&
                (await this.adapter.canOverwrite?.(
                  page,
                  file.name,
                  fromBase64(blob),
                )) === true &&
                this.sync === sync
              );
            }
          : undefined,
        canFlushSeparate: () =>
          this.sync === sync &&
          this.file?.resourceUri === uri &&
          this.scope?.fileWorkspace === true &&
          this.hostWrites(this.file) &&
          this.adapter.localEdits?.(file.name) === true,
        flushSeparate: this.adapter.flushSeparate
          ? async () =>
              (await this.adapter.flushSeparate?.(await this.ready())) === true
          : undefined,
        show: (blob) => this.open(file, blob),
        capture: (force) => this.capture(sync, file, force),
        busy: async () => (await this.adapter.inspect(await this.ready())).busy,
        recovery: {
          current: () =>
            !this.closed &&
            this.sync === sync &&
            this.file?.resourceUri === uri &&
            this.canWrite(this.file),
          inspect: async () => this.adapter.inspect(await this.ready()),
          undo: async (expected) => {
            if (!this.page) throw new EngineFailure("Not started.");
            await this.adapter.undo(this.page, expected);
          },
        },
      },
      this.canWrite(file),
      (doc) => {
        if (this.sync === sync) this.documentChanged(doc);
      },
    );
    this.sync = sync;
    this.set({ file, doc: undefined, unsaved: this.unsavedOf(file) });
    void host.request("resources/subscribe", { uri }).catch(() => {});
    await sync.load();
  }

  private async open(file: LinkedFile, blob: string) {
    try {
      if (this.previewSurface) {
        await this.previewSurface.show(file.name, blob, async () => {
          this.engine ??= this.start({ preview: true });
          const page = await this.engine;
          await this.adapter.open(page, file.name, blob);
          return page;
        });
      } else {
        await this.adapter.open(await this.ready(), file.name, blob);
      }
    } catch (error) {
      throw new OpenFailure(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  /** The app's own save, so it counts the content as saved, then the bytes to store. */
  private async capture(sync: DocumentSync, file: LinkedFile, force: boolean) {
    const { adapter } = this;
    const format = adapter.formats[extensionOf(file.name)]?.save;
    if (!format) throw new Error("This file type can't be saved.");
    const page = await this.ready();
    const before = await adapter.inspect(page);
    if (before.busy && !force) throw new Busy();
    const saved = new Promise<Uint8Array>((resolve) => {
      this.pendingSave = { file, sync, resolve };
    });
    const asked = this.pendingSave;
    let bytes: Uint8Array | undefined;
    try {
      await saveLinked(adapter, page, before.token);
      // The app may hold the request for a decision in its own dialog.
      while (!bytes) {
        bytes = await Promise.race([
          saved,
          new Promise<undefined>((resolve) => setTimeout(resolve, 300)),
        ]);
        if (bytes || this.sync !== sync) break;
        if (!(await adapter.holdsSave(page).catch(() => false))) break;
      }
    } finally {
      if (this.pendingSave === asked) this.pendingSave = undefined;
    }
    if (!bytes) throw new Error("The app didn't save.");
    // An edit in the frame of the save can be in the app's saved state but not in the bytes.
    const after = await adapter.inspect(page);
    if (after.token !== before.token && this.editsSinceSave === 0)
      sync.appEdited();
    return sourceSave(adapter, page, file.name, format, bytes);
  }

  private documentChanged(doc: DocumentState) {
    this.set({
      doc,
      unsaved: this.file ? this.unsavedOf(this.file) : undefined,
    });
    this.updateGuard();
    const available =
      this.canReadComments() &&
      doc.shown &&
      !doc.reopening &&
      doc.problem !== "load-failed" &&
      doc.problem !== "source-changed" &&
      doc.problem !== "deleted";
    if (available !== this.commentsAvailable) {
      this.commentsAvailable = available;
      if (!available) this.clearMarkers();
      this.lastOutdated = undefined;
    }
    this.refreshOutdated();
    this.contextLater();
  }

  private updateGuard() {
    if (this.preview) return;
    const doc = this.state.doc;
    const local =
      !!this.file &&
      this.hostWrites(this.file) &&
      !doc?.problem &&
      !doc?.reopening &&
      this.adapter.localEdits?.(this.file.name);
    const active = !!doc?.shown && (this.preview || (!doc.editable && !local));
    this.adapter.readOnly?.(active);
    void this.guard.set(active);
  }

  canPrint() {
    return (
      !!this.adapter.print &&
      !!this.state.printPdf &&
      !!this.file &&
      !this.preview &&
      !!this.state.doc?.shown
    );
  }

  async print() {
    const file = this.file;
    if (!file || !this.canPrint() || this.state.printing) return;
    this.set({ printing: true, notice: undefined });
    try {
      if (this.sync?.dirty && !(await this.sync.flush(true)))
        throw Error("Finish saving before printing.");
      if (this.closed || file !== this.file) return;
      const bytes = await this.adapter.print?.(await this.ready(), file.name);
      if (this.closed || file !== this.file || !bytes) return;
      await window.workSystemCraft.printPdf(file.name, bytes);
    } catch (e) {
      if (!this.closed)
        this.set({
          notice:
            e instanceof Error ? e.message : "Couldn’t print the document.",
        });
    } finally {
      if (!this.closed) this.set({ printing: false });
    }
  }

  private publishMenu() {
    if (this.closed || this.preview || !this.scope?.fileMenu) return;
    const file = this.file,
      doc = this.state.doc;
    const available =
      !!file &&
      !file.attachment &&
      !file.ref &&
      file.resourceUri.startsWith("ws-file://") &&
      doc?.shown &&
      !doc.reopening &&
      !doc.problem;
    const commands = available ? fileActions(this.legacyMenu) : [];
    const items = commands.map((item) =>
      describeFileAction(item, this.legacyMenu),
    );
    const menu = {
      copy: !!available,
      save: !!available && !!file && this.canWrite(file),
      print: !!available && this.canPrint(),
      printing: !!this.state.printing,
      items,
    };
    const signature = JSON.stringify(menu);
    // Equal descriptions can target a different private selection. Bind the
    // published revision to its callbacks, even if an adapter reuses a row.
    if (
      signature === this.menuSignature &&
      commands.every((item, i) => item.run === this.menuCommands[i]?.run)
    )
      return;
    this.menuCommands = commands.map((item) => ({ ...item, run: item.run }));
    this.menuSignature = signature;
    const revision = ++this.menuRevision;
    void this.host
      .request(
        "work-system/files/menu",
        { ...menu, revision },
        this.lifetime.signal,
      )
      .catch((error: unknown) => {
        if (this.closed || this.menuRevision !== revision) return;
        this.menuSignature = "";
        if (
          !this.legacyMenu &&
          errorCode(error) === "invalid_input" &&
          commands.some(needsMenuFallback)
        ) {
          this.legacyMenu = true;
          this.publishMenu();
        }
      });
  }

  private async saveNow() {
    if (this.sync?.separateDirty) return this.sync.flush(true);
    const separate =
      this.page && !this.preview && this.file && this.hostWrites(this.file)
        ? await this.adapter.saveSeparate?.(this.page)
        : undefined;
    if (this.sync?.separateDirty) return this.sync.flush(true);
    return separate ?? (await this.sync?.flush(true)) ?? true;
  }

  private async menuAction(params: unknown) {
    const { revision, id, value } = z
      .object({
        revision: z.number().int(),
        id: z.string(),
        value: z.number().optional(),
      })
      .parse(params);
    if (
      this.closed ||
      this.preview ||
      !this.scope?.fileMenu ||
      (id.startsWith(":") && value !== undefined) ||
      revision !== this.menuRevision ||
      !this.state.doc?.shown ||
      this.state.doc?.problem ||
      this.state.doc?.reopening
    )
      return { accepted: false };
    if (id === ":save" && this.file && this.canWrite(this.file))
      await this.saveNow();
    else if (id === ":copy") await this.copy();
    else if (id === ":print") await this.print();
    else {
      const command = this.menuCommands.find((c) => c.id === id);
      if (!command || !acceptsFileAction(command, value, this.legacyMenu))
        return { accepted: false };
      try {
        if (value === undefined) await command.run();
        else await command.run(value);
      } catch (error) {
        if (!this.closed)
          this.set({
            notice:
              error instanceof Error
                ? error.message
                : "Couldn’t complete the action.",
          });
      }
    }
    return { accepted: true };
  }

  async undoRefusal(refusal: SaveRefusal) {
    const sync = this.sync;
    if (sync && (await sync.undoRefusal(refusal)) && this.sync === sync)
      this.contextLater();
  }

  dismissNotice(refusal?: SaveRefusal) {
    if (refusal) {
      this.sync?.dismissRefusal(refusal);
      return;
    }
    this.set({ notice: undefined });
  }

  async copy() {
    const file = this.file;
    const resource = this.resource;
    if (!file || !resource || this.preview || file.attachment || file.ref)
      return;
    const api = window.workSystemCraft;
    try {
      if (this.sync?.dirty && !(await this.sync.flush(true)))
        throw Error("Save the current changes before making a copy.");
      const snapshot = await resource.read();
      if (this.closed || this.file !== file) return;
      const ext = file.name.lastIndexOf(".");
      const copy =
        ext > 0
          ? `${file.name.slice(0, ext)} copy${file.name.slice(ext)}`
          : `${file.name} copy`;
      await api.exportFile(copy, fromBase64(snapshot.blob));
    } catch (e) {
      api.notice(e instanceof Error ? e.message : "Couldn’t make a copy.");
    }
  }
  private readOnlyNotice() {
    // A Preview shows no editing notice (07 PB-10). The strip explains a type the app can't save.
    if (this.preview || this.state.unsaved) return;
    void this.host.request("work-system/readOnlyNotice", {}).catch(() => {});
  }

  private activity() {
    this.sync?.activity();
    this.contextLater();
  }

  private applyTheme(theme?: "light" | "dark") {
    if (!theme) return;
    this.theme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    if (this.page) void this.adapter.theme(this.page, theme).catch(() => {});
  }

  private contextLater() {
    if (!this.shareContext) return;
    clearTimeout(this.contextTimer);
    this.contextTimer = setTimeout(() => void this.updateContext(), 400);
  }

  // 07 AG-05: what the member is looking at goes to the Agent with the next request.
  private async updateContext() {
    const { page, file } = this;
    if (!page || !file || !this.state.doc?.shown || this.closed) return;
    const context = await this.adapter
      .context(page, file.name)
      .catch(() => null);
    if (!context || this.file !== file) return;
    const key = JSON.stringify(context);
    if (key === this.lastContext) return;
    this.lastContext = key;
    await this.host
      .request("ui/update-model-context", {
        content: [{ type: "text", text: context.text }],
        ...(context.structured && { structuredContent: context.structured }),
      })
      .catch(() => {
        this.lastContext = undefined;
      });
  }

  private clearMarkers() {
    ++this.markerRevision;
    if (this.preview) return;
    if (this.page) this.adapter.comments?.(this.page, [], async () => {});
  }

  private refreshOutdated() {
    clearTimeout(this.outdatedTimer);
    this.outdatedTimer = setTimeout(() => void this.markOutdated(), 800);
  }

  // A comment whose place is gone, such as a deleted sheet, is Outdated.
  private async markOutdated() {
    const { page, file } = this;
    if (!this.commentsAvailable || !page || !file || this.closed) return;
    const revision = ++this.markerRevision;
    const current = () =>
      !this.closed &&
      this.commentsAvailable &&
      this.page === page &&
      this.file?.resourceUri === file.resourceUri &&
      this.markerRevision === revision;
    try {
      const { comments } = pluginBridgeResults[
        "work-system/comments.list"
      ].parse(await this.host.request("work-system/comments.list", {}));
      if (!current()) return;
      const places = comments.flatMap((comment) =>
        comment.anchor &&
        "data" in comment.anchor &&
        comment.anchor.plugin === this.adapter.id
          ? [
              {
                id: comment.id,
                author: comment.authorName ?? "",
                data: comment.anchor.data,
              },
            ]
          : [],
      );
      const missing = places.length
        ? await this.adapter.missing(
            page,
            places.map((place) => place.data),
          )
        : [];
      if (!current()) return;
      const located = places.filter((_, index) => missing[index] === false);
      this.adapter.comments?.(page, located, async (ids, x, y) => {
        if (
          !current() ||
          !ids.length ||
          ids.some((id) => !located.some((place) => place.id === id))
        )
          return;
        await this.host.request("work-system/comments.open", {
          threadIds: [...new Set(ids)],
          gesture: "click",
          x,
          y,
        });
      });
      const threadIds = places
        .filter((_, index) => missing[index])
        .map((place) => place.id);
      const key = threadIds.join(",");
      if (key === this.lastOutdated || this.file !== file) return;
      await this.host.request("work-system/comments.setOutdated", {
        threadIds,
      });
      if (current()) this.lastOutdated = key;
    } catch {
      if (current()) this.clearMarkers();
      // The next change tries again.
    }
  }

  private async commentSelection() {
    const { page } = this;
    if (!this.commentsAvailable || !page) return null;
    const place = await this.adapter.selection(page).catch(() => null);
    if (!place) return null;
    return {
      anchor: { plugin: this.adapter.id, data: place.data, label: place.label },
      quote: place.label,
    };
  }

  private async reveal(data: Json) {
    if (this.page) {
      await this.adapter.reveal(this.page, data).catch(() => {});
      this.contextLater();
    }
  }

  private teardown() {
    this.closed = true;
    this.clearMarkers();
    this.previewSurface?.clear();
    this.lifetime.abort();
    this.sync?.dispose();
    this.sync = undefined;
    this.resource = undefined;
    this.guard.dispose();
    clearTimeout(this.contextTimer);
    clearTimeout(this.outdatedTimer);
    this.set({ file: undefined, doc: undefined });
  }

  private async handle(method: string, params: unknown) {
    switch (method) {
      case "ping":
        return {};
      case "ui/resource-teardown":
        this.teardown();
        return {};
      case "ui/notifications/tool-input": {
        const input = toolInput.safeParse(params);
        if (input.success) await this.show(input.data.arguments.file);
        return {};
      }
      case "ui/notifications/host-context-changed": {
        const context = hostContext.safeParse(params);
        if (!context.success) return {};
        this.applyTheme(context.data.theme);
        const updated = context.data["work-system/context"];
        if (updated) {
          if (updated.file) await this.show(updated.file, updated);
          else {
            this.scope = updated;
            if (this.file) {
              this.sync?.setWritable(this.canWrite(this.file));
              this.updateGuard();
            }
          }
        }
        this.refreshOutdated();
        return {};
      }
      case "notifications/resources/updated": {
        const updated = change.safeParse(params);
        if (updated.success && this.resource?.matches(updated.data.uri))
          await this.sync?.changed(updated.data.reason, updated.data.etag);
        return {};
      }
      case "work-system/files/action":
        return this.menuAction(params);
      case "work-system/save": {
        return { saved: await this.saveNow() };
      }
      case "work-system/resolveConflict": {
        const input = pluginBridge[method].parse(params);
        return {
          saved:
            (await this.sync?.resolve(
              input.choice,
              input.choice === "overwrite" ? input.etag : undefined,
            )) ?? false,
        };
      }
      case "work-system/comments.selection":
        return pluginBridgeResults[method].parse({
          selection: await this.commentSelection(),
        });
      case "work-system/notifications/jobs-changed":
        this.jobChanges.dispatchEvent(new Event("change"));
        return {};
      case "work-system/notifications/comments-changed":
        this.refreshOutdated();
        return {};
      case "work-system/notifications/anchor-selected": {
        const input = pluginBridge[method].safeParse(params);
        if (
          input.success &&
          this.commentsAvailable &&
          "data" in input.data.anchor &&
          input.data.anchor.plugin === this.adapter.id
        )
          await this.reveal(input.data.anchor.data);
        return {};
      }
    }
  }
}

function LoadProblem({
  title,
  doc,
  file,
  preview,
  onRetry,
}: {
  title: string;
  doc: DocumentState;
  file?: LinkedFile;
  preview: boolean;
  onRetry: () => void;
}) {
  if (doc.openError !== undefined)
    return (
      <div role="alert" className="m-auto grid justify-items-center gap-2">
        <p>{title} couldn't open this file.</p>
        {doc.openError && (
          <p className="max-w-prose break-words text-muted-foreground">
            {doc.openError}
          </p>
        )}
      </div>
    );
  const error = doc.loadError;
  const code = errorCode(error);
  if (code === "too_large") {
    const bytes =
      error instanceof HostError
        ? byteSize.safeParse(error.data).data
        : undefined;
    const description = [
      file?.name,
      bytes ? formatFileSize(bytes.byteSize) : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <div role="alert" className="m-auto grid justify-items-center gap-2">
        <p>This file is too large to preview</p>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
    );
  }
  if (
    code === "forbidden" ||
    code === "not_found" ||
    code === "unauthenticated"
  )
    return (
      <p role="alert" className="m-auto">
        This page doesn't exist or you don't have access.
      </p>
    );
  return (
    <div role="alert" className="m-auto grid justify-items-center gap-2">
      <p>Couldn't load this file.</p>
      <Button
        size={preview ? "sm" : "default"}
        variant="outline"
        onClick={onRetry}
      >
        Try again
      </Button>
    </div>
  );
}

function Overlay({
  screen,
  title,
}: {
  screen: CraftFileScreen;
  title: string;
}) {
  const state = useSyncExternalStore(screen.subscribe, screen.snapshot);
  const { doc, file, preview } = state;
  let body: React.ReactNode = null;
  if (state.initFailed)
    body = (
      <div role="alert" className="m-auto grid justify-items-center gap-2">
        <p>Couldn't open {title}.</p>
        <p className="text-muted-foreground">
          Something went wrong while loading the plugin.
        </p>
        <Button variant="outline" onClick={() => screen.retry()}>
          Try again
        </Button>
      </div>
    );
  else if (state.engine === "failed")
    body = (
      <div role="alert" className="m-auto grid justify-items-center gap-2">
        <p>{title} couldn't start.</p>
        <p className="text-muted-foreground">
          It needs a browser with WebGPU or WebGL 2.
        </p>
      </div>
    );
  else if (doc?.problem === "load-failed")
    body = (
      <LoadProblem
        title={title}
        doc={doc}
        file={file}
        preview={preview}
        onRetry={() => screen.retry()}
      />
    );
  else if (!doc?.shown)
    body = (
      <p role="status" className="m-auto text-muted-foreground">
        {file ? `Opening ${file.name}…` : `Loading ${title}…`}
      </p>
    );
  if (!body) return null;
  return (
    <div className="absolute inset-0 z-10 flex bg-background p-4 text-center text-sm">
      {body}
    </div>
  );
}

function Banners({
  screen,
  title,
  overlay,
}: {
  screen: CraftFileScreen;
  title: string;
  overlay: HTMLElement;
}) {
  const state = useSyncExternalStore(screen.subscribe, screen.snapshot);
  const { doc, preview, unsaved } = state;
  const refusal = doc?.refusal;
  const notice = refusal?.message ?? state.notice;
  return (
    <>
      {!preview && notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border-b bg-muted px-3 py-1 text-sm"
        >
          <span className="wrap-anywhere">{notice}</span>
          <span className="flex shrink-0 gap-1">
            {refusal && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => void screen.undoRefusal(refusal)}
              >
                Undo
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => screen.dismissNotice(refusal)}
            >
              Dismiss
            </Button>
          </span>
        </div>
      )}
      {!preview && doc?.problem === "save-failed" && (
        <div className="pb-2">
          <FileBannerArea
            banners={[{ kind: "save-failed" }]}
            onAction={(action) => {
              if (action === "try-again") screen.retrySave();
            }}
          />
        </div>
      )}
      {!preview && unsaved && doc?.shown && (
        <p
          role="status"
          className="border-b bg-muted px-4 py-2 text-sm text-muted-foreground"
        >
          This .{unsaved} file is read-only in {title}.
        </p>
      )}
      {createPortal(<Overlay screen={screen} title={title} />, overlay)}
    </>
  );
}

/** Runs the File and Preview screen of a Craft app (07 PB-10). */
export function startCraftFile(adapter: CraftAdapter) {
  if (startJob(adapter)) return;
  const banners = document.getElementById("craft-banners");
  const overlay = document.getElementById("craft-overlay");
  if (!banners || !overlay) throw new Error("Missing the screen layout.");
  const screen = new CraftFileScreen(adapter);
  createRoot(banners).render(
    <Banners screen={screen} title={adapter.title} overlay={overlay} />,
  );
}
