/**
 * LightCraft's wasm-bindgen glue, which the kit's build patches and resolves
 * this name to. The release's index.html shows how a page starts it.
 */
declare module "craft-native" {
  export const fontGzip: string;
  export default function init(options: {
    module_or_path: BufferSource;
  }): Promise<unknown>;
  /** Runs an engine or UI command on the next frame; resolves to its JSON result as text. */
  export function command(id: string, params: string): Promise<unknown>;
  /** Starts the app on #lightcraft_canvas with the Simplified Chinese UI font (may be empty). */
  export function start(chineseFont: Uint8Array): void;
}
