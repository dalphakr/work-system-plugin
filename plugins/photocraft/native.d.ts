declare module "craft-native" {
  export function photo_access(editable: boolean, sources: string): void;
  export function photo_psd(
    name: string,
    id: string,
    input: Uint8Array,
    done: (metadata: string, bytes: Uint8Array) => void,
  ): boolean;
  export function photo_release(): void;
  export function photo_theme(dark: boolean): void;
  export function photo_bind(
    listener: (kind: string, value: string) => void,
  ): void;
  export function photo_replace(id: string): void;
  export function photo_selection(): string;
  export function photo_command(id: string): boolean;
  export default function init(options: {
    module_or_path: BufferSource;
  }): Promise<unknown>;
}
