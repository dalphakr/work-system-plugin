// Base64 for file bytes, native where the browser has it.

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const native: unknown = Reflect.get(Uint8Array, "fromBase64");
  if (typeof native === "function") {
    const bytes: unknown = Reflect.apply(native, Uint8Array, [text]);
    if (bytes instanceof Uint8Array && bytes.buffer instanceof ArrayBuffer)
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  const native: unknown = Reflect.get(bytes, "toBase64");
  if (typeof native === "function") {
    const text: unknown = Reflect.apply(native, bytes, []);
    if (typeof text === "string") return text;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
