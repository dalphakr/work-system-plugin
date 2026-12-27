import type { CraftPage } from "@work-system/craft-plugin-kit/types";

/**
 * The screen's file as the engine holds it. The adapter, the save and dirty
 * hooks and the project file picker share it. A frame shows one file.
 */
export const screen: {
  page?: CraftPage;
  /** The engine's id of the screen's document. */
  id?: number;
  /** The file's name. The screen's saves keep it. */
  name?: string;
  /** The file's latest bytes, base64 or as the engine posted them, to reopen it. */
  bytes?: string | ArrayBuffer;
  /** Immutable source and engine snapshots for this opening only. */
  writeWord?: (encoded: Uint8Array) => Promise<Uint8Array>;
  /** The screen is asking WordCraft for the file's bytes under this name. */
  requested?: string;
  /** The engine's active document, as last inspected. */
  active?: number;
  /** The screen is showing its file for a moment to save it. */
  switching?: boolean;
  /** A Preview, which only reads. */
  preview?: boolean;
} = {};

/** The engine's id of the screen's document on this page, if it shows one. */
export function screenId(page: CraftPage) {
  return screen.page === page ? screen.id : undefined;
}

/** A message for the member from Work System's host, when it has one. */
export function notice(message: string) {
  const host = globalThis.window?.workSystemCraft;
  if (typeof host?.notice === "function") host.notice(message);
  else console.warn(message);
}
