declare module "craft-native" {
  export default function init(options: {
    module_or_path: BufferSource;
  }): Promise<unknown>;
}
