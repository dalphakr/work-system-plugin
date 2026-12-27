/// <reference path="./craft-web.d.ts" />
import type { CraftPage } from "./craft-engine.ts";

export type { CraftPage } from "./craft-engine.ts";

export type Json =
  string | number | boolean | null | Json[] | { [key: string]: Json };

/** How the File screen stores one file type. */
export type CraftFormat = {
  /** A folder stores its native bytes in this member. Older single files still open directly. */
  folderMember?: string;
  /**
   * "app" stores the bytes of the app's own save message. A format name asks
   * the adapter's encode for that format once the app has saved. Without it
   * the app only reads the type, so its File screen is read-only.
   */
  save?: "app" | { encode: string };
};

export type CraftStart = {
  /** The member's name, for notes and comments the app signs. */
  author?: string;
  /** A Preview: no editing, the smallest chrome. */
  preview: boolean;
};

export type CraftDocument = {
  /** The undo stack and anything else that changes with every edit. */
  token: string;
  /** How many steps the app can undo. */
  undo: number;
  /** A cell editor, dialog or other input the app is in the middle of. */
  busy: boolean;
};

/** A place in the document a Work System comment points at. */
export type CraftPlace = { data: Json; label: string };
export type CraftComment = { id: string; author: string; data: Json };

export type CraftContext = {
  text: string;
  structured?: Record<string, Json>;
};

/**
 * A Craft app's web build, described for the kit. Everything that names an
 * app command lives here, so another Craft app is another adapter.
 */
export type CraftJob = {
  id: string;
  task: string;
  name: string;
  status: "pending" | "running" | "ready" | "saving" | "failed";
  progress?: number;
};
export type BackgroundKind = "render" | "proxy";

export interface CraftAdapter {
  /** Read-only content for messages. Only request the engine if native bytes cannot be shown directly. */
  preview?(input: {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
    engine: () => Promise<CraftPage>;
    signal: AbortSignal;
  }): Promise<HTMLElement | Blob | Uint8Array>;
  /** Produce the current document for the host's print panel. */
  print?(page: CraftPage, name: string): Promise<Uint8Array | undefined>;
  /** Runs on a fresh engine with no access to the editing session. */
  background?(
    page: CraftPage,
    task: BackgroundKind,
    payload: unknown,
    progress: (message: string, fraction?: number) => void,
    signal: AbortSignal,
  ): Promise<Uint8Array | Blob>;
  /**
   * The app id of its page messages and of window[id], such as "gridcraft".
   * It is also the plugin name, which the host matches against comment anchors.
   */
  id: string;
  /** The app's name in loading and error text. */
  title: string;
  /** Extensions (lowercase, without the dot) and how each is stored. */
  formats: Record<string, CraftFormat>;
  /** The Global screen's empty title, such as "No spreadsheets yet". */
  emptyTitle: string;
  /** The query string the app reads when it starts, such as "?chrome=none". */
  query(start: CraftStart): string;
  /** Settles the app once it runs: language, Preview chrome. */
  ready(page: CraftPage, start: CraftStart): Promise<void>;
  theme(page: CraftPage, theme: "light" | "dark"): Promise<void>;
  /** Shows the file as the app's only document. Rejects with the app's reason. */
  open(page: CraftPage, name: string, base64: string): Promise<void>;
  /** Asks the app to save, so it posts its save message and clears dirty. */
  save(page: CraftPage): Promise<void>;
  /** The document encoded as the named format, its saved state unchanged. */
  encode(page: CraftPage, format: string): Promise<string>;
  /** Return source-preserving bytes or reject. Capture does not commit the write. */
  transformSave?(
    page: CraftPage,
    name: string,
    encoded: Uint8Array,
  ): Promise<Uint8Array>;
  /** Block mutating gestures in engines without a reversible edit history. */
  readOnly?(active: boolean): void;
  /** Local settings may change without modifying the photo itself. */
  localEdits?(name: string): boolean;
  /** An explicit Save can belong to a separate document. */
  saveSeparate?(page: CraftPage): Promise<boolean | undefined>;
  /** Drain an explicitly marked sidecar edit and await its verified commit. */
  flushSeparate?(page: CraftPage): Promise<boolean>;
  /** Inspect the current overwrite target without replacing the live document. */
  canOverwrite?(
    page: CraftPage,
    name: string,
    bytes: Uint8Array<ArrayBuffer>,
  ): Promise<boolean>;
  /** A format may require an editable payload within this particular file. Only narrows host rights. */
  canSaveOpened?(name: string): boolean;
  /** Project reads and host-authorized companion operations for the open file. */
  bindHost?(host: {
    request(method: string, params: object): Promise<unknown>;
  }): void;
  inspect(page: CraftPage): Promise<CraftDocument>;
  /** True while the app holds a save to ask the member something. */
  holdsSave(page: CraftPage): Promise<boolean>;
  /** For a refused save, check the expected edit token at the point of mutation. */
  undo(page: CraftPage, expected?: string): Promise<void>;
  redo(page: CraftPage): Promise<void>;
  /** Shortcuts of the app's file commands, which belong to the host. */
  fileShortcuts(page: CraftPage): Promise<string[]>;
  /** Whether a key edits the document; the default suits grid and canvas apps. */
  editsOnKey?(event: KeyboardEvent): boolean;
  /** Draw only matching, current file threads. Empty on switch or loss of access. */
  comments?(
    page: CraftPage,
    places: CraftComment[],
    open: (ids: string[], x: number, y: number) => Promise<void>,
  ): void;
  /** The selection as a comment place, or null without one. */
  selection(page: CraftPage): Promise<CraftPlace | null>;
  /** Shows a comment's place. */
  reveal(page: CraftPage, data: Json): Promise<void>;
  /** For each place, whether it is gone from the document. */
  missing(page: CraftPage, places: Json[]): Promise<boolean[]>;
  /** What the screen shows, for the Agent (07 AG-05). */
  context(page: CraftPage, name: string): Promise<CraftContext | null>;
}
export interface CraftWorkspace {
  readonly resourceUri?: string;
  exportFile(
    name: string,
    bytes: Blob | ArrayBuffer | Uint8Array,
  ): Promise<boolean>;
  remember(key: string, value: unknown): Promise<void>;
  recall<T = unknown>(key: string): Promise<T | null>;
  readonly preferences: Storage;
  projectFile(uri: string): Promise<File>;
  notice(message: string): void;
  /** Report every pending companion edit before starting any asynchronous work. */
  markSeparateDirty(): boolean;
  flush(): Promise<boolean>;
  printPdf(
    name: string,
    bytes: Uint8Array | Blob | ArrayBuffer,
  ): Promise<boolean>;
  observeJobs?(show: (jobs: readonly CraftJob[]) => void): () => void;
  jobAction?(id: string, action: "save" | "cancel" | "open"): Promise<boolean>;
  background(
    name: string,
    task: BackgroundKind,
    payload: Record<string, unknown>,
  ): Promise<boolean>;
}
declare global {
  interface Window {
    workSystemCraft: CraftWorkspace;
  }
}
