import { shxKey } from "./references.ts";

// An SHX font opened on its own: CADCraft shows the font's letters, digits
// and drafting symbols as text in it, read-only. The sample is a small DXF
// whose one text style names the font, so the drawing opens clean, with no
// undo steps, and the font is registered as the web app registers SHX files
// dropped with a drawing.

/** Whether a Work System file is an SHX font or shape file. */
export function isFont(name: string) {
  return /\.shx$/i.test(name);
}

/** The sample's lines; %%d, %%p and %%c are the degree, plus-minus and diameter signs. */
export const sampleLines = [
  "ABCDEFGHIJKLM",
  "NOPQRSTUVWXYZ",
  "abcdefghijklm",
  "nopqrstuvwxyz",
  "0123456789",
  ".,:;!?'\"()[]{}<>",
  "+-*/=&#@$_~|",
  "%%d %%p %%c",
];

/** Text height and line pitch of the sample, in drawing units. */
const height = 10;
const pitch = 18;

/** The sample drawing for a font, as DXF text. */
export function fontSample(name: string) {
  const key = shxKey(name);
  if (!key) throw new Error("This isn't an SHX font name.");
  const pairs: [number, string][] = [
    [0, "SECTION"],
    [2, "TABLES"],
    [0, "TABLE"],
    [2, "STYLE"],
    [70, "1"],
    [0, "STYLE"],
    [2, "SHX"],
    [70, "0"],
    [40, "0.0"],
    [41, "1.0"],
    [50, "0.0"],
    [71, "0"],
    [42, String(height)],
    [3, key],
    [4, ""],
    [0, "ENDTAB"],
    [0, "ENDSEC"],
    [0, "SECTION"],
    [2, "ENTITIES"],
  ];
  const text = (y: number, value: string, style: string) =>
    pairs.push(
      [0, "TEXT"],
      [8, "0"],
      [10, "0.0"],
      [20, String(y)],
      [30, "0.0"],
      [40, String(height)],
      [1, value],
      [7, style],
    );
  // The font's file name, in CADCraft's own font, above the sample.
  text(pitch, key, "STANDARD");
  sampleLines.forEach((line, index) => {
    text(-index * pitch, line, "SHX");
  });
  pairs.push([0, "ENDSEC"], [0, "EOF"]);
  return pairs
    .map(([code, value]) => `${String(code).padStart(3)}\r\n${value}\r\n`)
    .join("");
}

/** UTF-8 text as base64, as CADCraft's open takes a file. */
export function base64Text(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** A file's base64 as bytes. */
export function fromBase64(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Registers SHX bytes under a font name, as files dropped with a drawing are.
 * Rejects with CADCraft's reason when it can't read them.
 */
export function registerFont(key: string, bytes: ArrayBuffer, wait = 800) {
  const canvas = document.getElementById("cadcraft_canvas");
  if (!canvas) return Promise.reject(new Error("CADCraft isn't running."));
  return new Promise<void>((resolve, reject) => {
    const failed = (event: Event) => {
      const error =
        event instanceof CustomEvent ? event.detail?.error : undefined;
      if (typeof error !== "string" || !error.startsWith(`${key}:`)) return;
      done();
      reject(new Error(`CADCraft couldn't read this font: ${error}`));
    };
    const done = () => {
      clearTimeout(timer);
      canvas.removeEventListener("cadcraft:failed", failed);
    };
    // CADCraft reads what it was handed on its next frame.
    const timer = setTimeout(() => {
      done();
      resolve();
    }, wait);
    canvas.addEventListener("cadcraft:failed", failed);
    canvas.dispatchEvent(
      new CustomEvent("cadcraft:open", { detail: { name: key, bytes } }),
    );
  });
}
