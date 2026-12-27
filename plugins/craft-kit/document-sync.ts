import { OpenFailure } from "./errors.ts";
import { errorCode } from "./host.ts";
import type { CraftDocument } from "./types.ts";
import { SaveRefusal } from "./unsafe-overwrite.ts";

// 07 PB-10 for a file an app holds as a whole, such as a workbook. It follows
// the Markdown plugin's MarkdownFileSync. The app owns the content, so the
// sync tracks it by version: each edit the app reports gets a new one.

export type DocumentSnapshot = {
  blob: string;
  etag: string;
  revision?: number;
};
export type DocumentWrite = {
  blob: string;
  ifMatch?: string | null;
  revision: number;
};
export type DocumentDraft = { blob: string; ifMatch: string; revision: number };
export type SaveProblem =
  "load-failed" | "conflict" | "source-changed" | "deleted" | "save-failed";
type ChangeReason = "changed" | "deleted" | "sourceChanged";
type ConflictChoice =
  "keepEditing" | "overwrite" | "recreate" | "reload" | "discard";

export type DocumentState = {
  shown: boolean;
  dirty: boolean;
  editable: boolean;
  reopening: boolean;
  problem: SaveProblem | null;
  refusal?: SaveRefusal;
  /** Why the app couldn't read the file, in its words. */
  openError?: string;
  /** The read that failed, for the screen's message. */
  loadError?: unknown;
};

export type DocumentTransport = {
  read: () => Promise<DocumentSnapshot>;
  write: (file: DocumentWrite) => Promise<{ etag: string; revision: number }>;
  readDraft: () => Promise<DocumentDraft | null>;
  keepDraft: (draft: DocumentDraft) => Promise<{ revision: number }>;
  discardDraft: (draft: DocumentDraft) => Promise<void>;
  editing: (dirty: boolean, revision: number) => void | Promise<void>;
};

/** The app that shows the document. */
export type DocumentView = {
  canSaveOpened?: () => boolean;
  canOverwrite?: (target: string) => Promise<boolean>;
  canFlushSeparate?: () => boolean;
  flushSeparate?: () => Promise<boolean>;
  /** Shows the bytes as the document. Rejects with OpenFailure. */
  show: (blob: string) => Promise<void>;
  /**
   * Has the app save and resolves with the bytes to store. The app's save
   * message reaches appSaved first. Rejects with Busy while the member is in
   * the middle of an input, unless forced.
   */
  capture: (force: boolean) => Promise<string>;
  /**
   * Whether the member is in the middle of an input the app hasn't counted
   * as an edit yet, such as an open cell editor.
   */
  busy?: () => Promise<boolean>;
  /** Bound to the original live file, including across async inspection. */
  recovery?: {
    current: () => boolean;
    inspect: () => Promise<CraftDocument>;
    undo: (expected: string) => Promise<void>;
  };
};

/** The member is in the middle of an input; the save waits for it. */
export class Busy extends Error {}

type Saved = DocumentSnapshot & { content: number };
type Capture = { saved?: { content: number; revision: number } };

export class DocumentSync {
  private saved?: Saved;
  /** The version the app shows. */
  private content = 0;
  /** The version the app counts as saved. */
  private clean = 0;
  private capturing?: Capture;
  private refusal?: SaveRefusal;
  private dismissed = false;
  private undoing = false;
  private versions = 0;
  private appDirtyNow = false;
  private showing = false;
  private problem: SaveProblem | null = null;
  private openError?: string;
  private loadError?: unknown;
  private epoch = 0;
  private reload?: { epoch: number; etag?: string };
  private revision = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private writing?: Promise<boolean>;
  private savingContent?: number;
  private separateRevision?: number;
  private reportedDirty = false;
  private disposed = false;
  private reopening = false;
  private pendingWrite?: { ifMatch: string | null };
  private restoredDraft?: DocumentDraft;
  private kept?: { content: number; blob: string };
  private keepOriginal = false;
  private changes = 0;

  constructor(
    private readonly transport: DocumentTransport,
    private readonly view: DocumentView,
    private writable: boolean,
    private readonly onState: (state: DocumentState) => void,
  ) {}

  get separateDirty() {
    return this.separateRevision !== undefined;
  }

  get dirty() {
    if (this.separateDirty) return true;
    const last = this.keepOriginal ? this.kept?.content : this.saved?.content;
    return (
      this.saved !== undefined &&
      (this.content !== last ||
        // After an external edit or deletion, saved no longer describes the disk.
        this.pendingWrite !== undefined ||
        (this.writable &&
          (this.problem === "conflict" || this.problem === "deleted")) ||
        (this.savingContent !== undefined &&
          this.content !== this.savingContent))
    );
  }

  get editable() {
    return (
      this.writable &&
      (this.view.canSaveOpened?.() ?? true) &&
      !this.reopening &&
      Boolean(this.saved?.etag) &&
      this.saved?.revision !== undefined &&
      (this.problem !== "source-changed" || this.dirty || this.keepOriginal)
    );
  }

  private get separateAllowed() {
    return (
      !this.disposed &&
      !this.reopening &&
      !this.showing &&
      !this.problem &&
      !!this.saved &&
      !this.editable &&
      !!this.view.flushSeparate &&
      this.view.canFlushSeparate?.() === true
    );
  }

  /** A companion edit cannot trigger a capture, draft or write of the linked file. */
  markSeparateDirty() {
    if (!this.separateAllowed) return false;
    const first = !this.separateDirty;
    this.separateRevision = ++this.revision;
    if (first) this.publish();
    return true;
  }

  private async saveSeparate() {
    const pending = this.separateRevision;
    const epoch = this.epoch;
    if (!this.separateAllowed || pending === undefined) return false;
    try {
      if ((await this.view.flushSeparate?.()) !== true) return false;
    } catch {
      return false;
    }
    if (epoch !== this.epoch || !this.separateAllowed) return false;
    if (pending === this.separateRevision) {
      this.separateRevision = undefined;
      this.publish();
    }
    return true;
  }

  /** The app reports unsaved changes (an edit) or none (back to its saved version). */
  appDirty(dirty: boolean) {
    if (this.disposed || this.showing || dirty === this.appDirtyNow) return;
    this.appDirtyNow = dirty;
    if (dirty) this.appEdited();
    // Some engines clear dirty before delivering their save event. A failed
    // capture must remain retryable even if the engine now considers it clean.
    else if (this.capturing && !this.capturing.saved) return;
    else if (this.content !== this.clean) {
      this.content = this.clean;
      this.publish();
      this.schedule();
    }
  }

  /** An edit the app made without a dirty message, such as during its save. */
  appEdited() {
    if (this.disposed || this.showing || this.reopening || !this.editable)
      return;
    this.refusal = undefined;
    this.content = ++this.versions;
    ++this.revision;
    if (this.problem === "save-failed") this.problem = null;
    this.publish(true);
    this.schedule();
  }

  /** The app saved: it now counts what it shows as saved. Call it from the app's save message. */
  appSaved(linked = true) {
    if (this.disposed || this.showing) return;
    this.clean = this.content;
    this.appDirtyNow = false;
    // A later engine save during async mapping belongs to a different edit.
    if (linked && this.capturing)
      this.capturing.saved ??= {
        content: this.content,
        revision: this.revision,
      };
  }

  /** The member is still working: autosave waits a second after the last input. */
  activity() {
    if (this.dirty) this.schedule();
  }

  dismissRefusal(refusal: SaveRefusal) {
    if (this.refusal !== refusal || this.disposed) return;
    // Keep the rejected token so blur and pointer activity cannot immediately
    // redisplay the same notice. Explicit Save is always allowed to retry.
    this.dismissed = true;
    this.publish();
  }

  async undoRefusal(refusal: SaveRefusal) {
    const recovery = this.view.recovery;
    const epoch = this.epoch;
    const current = () =>
      !this.disposed &&
      this.epoch === epoch &&
      this.editable &&
      !this.problem &&
      !this.writing &&
      this.refusal === refusal &&
      !this.dismissed &&
      recovery?.current();
    if (!recovery || this.undoing || !current()) return false;
    this.undoing = true;
    try {
      const state = await recovery.inspect();
      if (
        !current() ||
        state.busy !== false ||
        !Number.isSafeInteger(state.undo) ||
        state.undo <= 0
      )
        return false;
      if (state.token !== refusal.token) {
        this.appEdited();
        return false;
      }
      // An undo to the engine's last clean state can emit dirty=false.
      // If it emits nothing, record an edit instead of assuming a clean file.
      this.appDirtyNow = true;
      await recovery.undo(refusal.token);
      if (current()) this.appEdited();
      return true;
    } catch {
      if (current()) this.appDirtyNow = false;
      return false;
    } finally {
      this.undoing = false;
    }
  }

  setWritable(writable: boolean) {
    if (this.disposed || this.reopening || this.writable === writable) return;
    this.writable = writable;
    if (!writable) {
      clearTimeout(this.timer);
      ++this.epoch;
      this.pendingWrite = undefined;
      this.restoredDraft = undefined;
      this.keepOriginal = false;
      this.kept = undefined;
      if (this.problem !== "source-changed") this.problem = null;
      this.savingContent = undefined;
    }
    this.publish();
    if (this.problem !== "source-changed" && (!this.saved || writable))
      void this.read(writable);
    else if (!writable) void this.restoreSaved();
  }

  load() {
    return this.read(true);
  }

  async flush(force = false): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.disposed || this.undoing) return false;
    // A key the app hasn't applied yet, such as the Enter before Save, reports
    // its edit by the time the app answers.
    if (!this.dirty && this.view.busy) {
      await this.view.busy().catch(() => false);
      if (this.disposed) return false;
    }
    if (this.problem === "save-failed") {
      this.problem = null;
      this.publish();
    }
    while (this.dirty && (!this.problem || this.keepOriginal)) {
      if (!this.separateDirty && !this.editable) break;
      this.writing ??= (
        this.separateDirty ? this.saveSeparate() : this.save(force)
      ).finally(() => {
        this.writing = undefined;
      });
      if (!(await this.writing) || this.disposed) return false;
    }
    return !this.disposed && !this.dirty;
  }

  async changed(reason: ChangeReason, etag?: string) {
    if (this.disposed || this.reopening) return;
    const change = ++this.changes;
    // An outside change replaces a clean document, so it waits for an input
    // in progress: the input then makes the document dirty, or is cancelled.
    if (reason === "changed" && !this.dirty && !(await this.settled(change)))
      return;
    if (reason === "changed" && etag && this.reload?.epoch === this.epoch) {
      // The host can observe the disk version as part of the explicit read.
      this.reload.etag = etag;
      return;
    }
    if (reason === "changed" && etag && etag === this.saved?.etag) return;
    if (this.keepOriginal) {
      if (reason !== "sourceChanged") return;
      const epoch = this.epoch;
      if ((await this.flush(true)) && epoch === this.epoch)
        await this.read(true);
      return;
    }
    if (reason !== "sourceChanged" && this.problem === "source-changed") return;
    clearTimeout(this.timer);
    ++this.epoch;
    const dirty = this.dirty;
    this.pendingWrite = undefined;
    if (reason === "sourceChanged") {
      this.problem = "source-changed";
      this.publish();
      return;
    }
    if (reason === "deleted" && !dirty) this.saved = undefined;
    if (dirty || reason === "deleted") {
      this.problem = reason === "deleted" ? "deleted" : "conflict";
      this.publish();
      return;
    }
    await this.read(true);
  }

  async resolve(choice: ConflictChoice, etag?: string): Promise<boolean> {
    if (this.disposed) return false;
    if (this.reopening) return choice === "reload";
    clearTimeout(this.timer);
    const epoch = ++this.epoch;
    const revision = this.revision;
    const stale = () =>
      epoch !== this.epoch || this.disposed || revision !== this.revision;
    await this.writing;
    if (stale()) return false;
    if (choice === "keepEditing") {
      if (this.problem !== "source-changed" || !this.editable) return false;
      this.keepOriginal = true;
      return this.flush(true);
    }
    if (choice === "overwrite") {
      if (!this.editable || this.problem !== "conflict" || !etag) return false;
      this.pendingWrite = { ifMatch: etag };
      this.problem = null;
      return this.flush(true);
    }
    if (choice === "recreate") {
      if (!this.editable || this.problem !== "deleted") return false;
      this.pendingWrite = { ifMatch: null };
      this.problem = null;
      return this.flush(true);
    }
    if (choice === "reload" && this.problem === "source-changed") {
      // The host opens the new source with a new view grant.
      this.reopening = true;
      this.separateRevision = undefined;
      this.saved = undefined;
      this.pendingWrite = undefined;
      this.restoredDraft = undefined;
      this.keepOriginal = false;
      this.kept = undefined;
      this.problem = null;
      this.publish();
      return true;
    }
    if (choice === "discard") {
      if (this.restoredDraft && this.problem !== "source-changed") {
        try {
          await this.transport.discardDraft(this.restoredDraft);
        } catch {
          return false;
        }
        if (stale()) return false;
        this.restoredDraft = undefined;
      }
      this.saved = undefined;
      this.separateRevision = undefined;
      this.problem = "deleted";
      this.publish();
      return true;
    }
    this.keepOriginal = false;
    this.kept = undefined;
    return this.read(false);
  }

  dispose() {
    this.disposed = true;
    ++this.epoch;
    clearTimeout(this.timer);
  }

  /** Waits while the app is busy. False when a later change or disposal took over. */
  private async settled(change: number) {
    const { busy } = this.view;
    if (!busy) return true;
    for (;;) {
      const waiting = await busy().catch(() => false);
      if (this.disposed || change !== this.changes) return false;
      if (!waiting) return true;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (this.disposed || change !== this.changes) return false;
    }
  }

  private schedule() {
    clearTimeout(this.timer);
    if (this.dirty && this.editable && (!this.problem || this.keepOriginal))
      this.timer = setTimeout(() => {
        void this.flush();
      }, 1000);
  }

  private publish(revisionChanged = false) {
    if (this.disposed) return;
    const dirty = this.dirty;
    const editable = this.editable;
    if (!dirty || !editable || this.problem) this.refusal = undefined;
    if (dirty !== this.reportedDirty || revisionChanged) {
      this.reportedDirty = dirty;
      void Promise.resolve(this.transport.editing(dirty, this.revision)).catch(
        () => {},
      );
    }
    this.onState({
      shown: this.content !== 0,
      dirty,
      editable,
      reopening: this.reopening,
      problem: this.problem,
      ...(this.refusal && !this.dismissed && { refusal: this.refusal }),
      openError: this.openError,
      loadError: this.loadError,
    });
  }

  /** Shows bytes as a new version the app counts as saved. */
  private async show(blob: string) {
    this.showing = true;
    try {
      await this.view.show(blob);
    } finally {
      this.showing = false;
    }
    this.content = this.clean = ++this.versions;
    this.appDirtyNow = false;
  }

  /** Puts the saved file back in the view, dropping edits it can no longer keep. */
  private async restoreSaved() {
    const saved = this.saved;
    if (!saved || this.content === saved.content) return;
    const epoch = this.epoch;
    try {
      await this.show(saved.blob);
    } catch {
      return;
    }
    if (epoch !== this.epoch || this.saved !== saved) return;
    this.saved = { ...saved, content: this.content };
    this.publish();
  }

  private async read(restore: boolean): Promise<boolean> {
    // A permission refresh cannot discard an unacknowledged companion edit.
    if (this.disposed || this.reopening || (restore && this.separateDirty))
      return false;
    const epoch = ++this.epoch;
    const reload: typeof this.reload = restore ? undefined : { epoch };
    if (reload) this.reload = reload;
    const before = this.revision;
    const resuming = this.keepOriginal;
    const stale = () => epoch !== this.epoch || this.disposed;
    let draft: DocumentDraft | null = null;
    try {
      if (restore && this.writable) {
        draft = await this.transport.readDraft().catch((error: unknown) => {
          const code = errorCode(error);
          if (code === "-32601" || code === "method_not_found") return null;
          throw error;
        });
      }
      if (stale()) return false;
      if (resuming && (!draft || draft.ifMatch !== this.saved?.etag))
        return false;
      const file = await this.transport.read();
      if (stale()) return false;
      if (resuming) {
        // Save any input made during either read to the original source first.
        if (!(await this.flush(true)) || stale()) return false;
        if (this.revision !== before || this.dirty) return this.read(true);
        if (draft?.blob !== this.kept?.blob) return false;
        this.keepOriginal = false;
        this.kept = undefined;
      }
      const changed = () =>
        this.revision !== before ||
        (reload?.etag !== undefined && reload.etag !== file.etag);
      if (reload && this.restoredDraft && !changed()) {
        await this.transport.discardDraft(this.restoredDraft);
        if (stale()) return false;
        this.restoredDraft = undefined;
      }
      if (changed()) {
        if (this.problem !== "source-changed") this.problem = "conflict";
        this.publish();
        return false;
      }
      const blob = draft?.blob ?? file.blob;
      // The view already shows these bytes: keep its selection and history.
      const showing =
        !this.separateDirty &&
        this.content !== 0 &&
        ((resuming && blob === draft?.blob) ||
          (this.saved !== undefined &&
            this.content === this.saved.content &&
            blob === this.saved.blob));
      if (!showing) {
        await this.show(blob);
        if (stale()) return false;
      }
      this.pendingWrite = undefined;
      this.separateRevision = undefined;
      this.saved = {
        ...file,
        content: blob === file.blob ? this.content : ++this.versions,
      };
      this.restoredDraft = draft ?? undefined;
      this.revision = Math.max(file.revision ?? 0, draft?.revision ?? 0);
      this.problem = draft && draft.ifMatch !== file.etag ? "conflict" : null;
      this.openError = undefined;
      this.loadError = undefined;
      this.publish();
      if (draft) this.schedule();
      return true;
    } catch (error) {
      if (epoch !== this.epoch) return false;
      if (error instanceof OpenFailure) {
        this.openError = error.message;
        this.saved = undefined;
        this.problem = "load-failed";
        this.publish();
        return false;
      }
      if (
        draft &&
        this.writable &&
        this.revision === before &&
        errorCode(error) === "not_found"
      ) {
        try {
          await this.show(draft.blob);
        } catch {
          return false;
        }
        if (stale()) return false;
        this.keepOriginal = false;
        this.kept = undefined;
        this.saved = {
          blob: "",
          etag: draft.ifMatch,
          revision: draft.revision,
          content: ++this.versions,
        };
        this.restoredDraft = draft;
        this.revision = draft.revision;
        this.problem = "deleted";
        this.publish();
        return true;
      }
      if (
        this.problem !== "source-changed" &&
        this.problem !== "conflict" &&
        this.problem !== "deleted"
      ) {
        if (!this.saved) this.loadError = error;
        this.problem = !this.saved
          ? "load-failed"
          : errorCode(error) === "not_found"
            ? "deleted"
            : "save-failed";
      }
      this.publish();
      return false;
    } finally {
      if (this.reload === reload) this.reload = undefined;
    }
  }

  /** Consent is bound to the exact bytes at the banner's ETag. A restored
   * draft was opened instead of the disk file, so its target needs this too. */
  private async checkReplacement(saved: Saved, etag: string) {
    const target = await this.transport.read();
    if (target.etag !== etag || target.revision === undefined) return;
    if (this.view.canOverwrite) {
      if ((await this.view.canOverwrite(target.blob)) !== true) return;
    } else if (this.restoredDraft || target.blob !== saved.blob) {
      // Only the opened bytes have been checked. Never infer permission to
      // overwrite a different, possibly protected file from its extension.
      return;
    }
    return target.revision;
  }

  private async save(force: boolean): Promise<boolean> {
    const saved = this.saved;
    if (!saved || !this.editable) return false;
    // A forced flush during file replacement cannot retry a rejected edit
    // against an adapter that has already switched to another document.
    if (this.refusal && !this.view.recovery?.current()) return false;
    const epoch = this.epoch;
    if (!force && this.refusal) {
      const refused = this.refusal;
      const recovery = this.view.recovery;
      if (!recovery) return false;
      const state = await recovery.inspect().catch(() => undefined);
      if (
        epoch !== this.epoch ||
        this.disposed ||
        !this.editable ||
        this.refusal !== refused ||
        !recovery.current() ||
        !state ||
        state.busy ||
        state.token === refused.token
      )
        return false;
      // Some engines announce only the first dirty transition.
      this.appEdited();
    }
    const replacement = this.pendingWrite
      ? this.pendingWrite.ifMatch
      : this.restoredDraft && this.restoredDraft.blob !== saved.blob
        ? saved.etag
        : undefined;
    if (!this.keepOriginal && replacement != null) {
      const revision = await this.checkReplacement(saved, replacement).catch(
        () => undefined,
      );
      if (epoch !== this.epoch || this.disposed || !this.editable) return false;
      if (revision === undefined) {
        this.pendingWrite = undefined;
        this.problem = "conflict";
        this.publish();
        return false;
      }
      // Local file writes require a revision newer than the disk observation.
      if (revision >= this.revision) {
        this.revision = revision + 1;
        this.publish(true);
      }
    }
    const capture: Capture = {};
    const version = this.content;
    this.capturing = capture;
    let blob: string;
    try {
      blob = await this.view.capture(force);
      if (!capture.saved) throw new Error("Missing engine save event.");
    } catch (error) {
      if (epoch !== this.epoch || this.disposed) return false;
      if (error instanceof Busy) this.schedule();
      else if (
        error instanceof SaveRefusal &&
        !this.keepOriginal &&
        this.editable
      ) {
        // Undo must never reuse a previous overwrite or recreate decision.
        if (this.pendingWrite) {
          this.problem =
            this.pendingWrite.ifMatch === null ? "deleted" : "conflict";
          this.pendingWrite = undefined;
          this.publish();
          return false;
        }
        if (version !== this.content) return false;
        this.refusal = error;
        this.dismissed = false;
        this.appDirtyNow = false;
        clearTimeout(this.timer);
        this.publish();
      } else {
        // A late dirty=false after a failed request is not an undo.
        if (!capture.saved) this.appDirtyNow = false;
        this.problem = this.keepOriginal ? "source-changed" : "save-failed";
        this.publish();
      }
      return false;
    } finally {
      this.capturing = undefined;
    }
    if (epoch !== this.epoch || this.disposed || !this.editable) return false;
    const { content, revision } = capture.saved;
    this.refusal = undefined;
    this.savingContent = content;
    try {
      if (this.keepOriginal) {
        const result = await this.transport.keepDraft({
          blob,
          revision,
          ifMatch: saved.etag,
        });
        if (epoch !== this.epoch) return false;
        if (result.revision !== revision)
          throw new Error("Unexpected draft revision.");
        this.kept = { content, blob };
        return true;
      }
      const authorized = this.pendingWrite;
      const result = await this.transport.write({
        blob,
        revision,
        ifMatch: authorized ? authorized.ifMatch : saved.etag,
      });
      if (epoch !== this.epoch) return false;
      if (result.revision !== revision)
        throw new Error("Unexpected saved revision.");
      this.pendingWrite = undefined;
      this.saved = { blob, ...result, content };
      if (this.restoredDraft) {
        const restored = this.restoredDraft;
        this.restoredDraft = undefined;
        await this.transport.discardDraft(restored).catch(() => {});
      }
      return epoch === this.epoch;
    } catch (error) {
      if (epoch !== this.epoch) return false;
      const code = errorCode(error);
      const conflict = code === "conflict" || code === "file_changed";
      if (conflict || code === "source_changed") this.pendingWrite = undefined;
      this.problem =
        this.keepOriginal || code === "source_changed"
          ? "source-changed"
          : conflict
            ? "conflict"
            : "save-failed";
      clearTimeout(this.timer);
      return false;
    } finally {
      this.savingContent = undefined;
      if (epoch === this.epoch) this.publish();
    }
  }
}
