/**
 * The wasm-bindgen glue of the app's web release. The kit's build patches it
 * and resolves this name to it (build.mjs).
 */
declare module "craft-web" {
  export default function init(options: {
    module_or_path: BufferSource;
  }): Promise<unknown>;
}
