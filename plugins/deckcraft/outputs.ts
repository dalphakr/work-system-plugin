import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

type Bytes = Uint8Array<ArrayBuffer>;
export function decode(text: string) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function encode(bytes: Bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}
export function workspace(): CraftWorkspace | undefined {
  return typeof window === "undefined" ? undefined : window.workSystemCraft;
}
export const extension = (name: string) =>
  name.split(".").at(-1)?.toLowerCase() ?? "";
const stem = (name: string) => name.replace(/\.[^.]+$/, "");
export function copyName(name: string, source: string) {
  return name.toLowerCase() === source.toLowerCase()
    ? `${stem(source)} copy.${extension(name)}`
    : name;
}
const webTypes = new Set([
  "pptx",
  "deckcraft",
  "pdf",
  "txt",
  "rtf",
  "png",
  "jpg",
  "gif",
]);
const encoded = z.object({ data: z.string().min(1) });
export async function serialize(page: CraftPage, format: string) {
  return encoded.parse(await page.execute("file.saveBytes", { format })).data;
}
export type OutputFormat =
  | "deckcraft"
  | "pptx"
  | "potx"
  | "ppsx"
  | "pdf"
  | "png"
  | "gif"
  | "txt"
  | "rtf";
export async function exportCopy(
  page: CraftPage,
  source: string,
  format: OutputFormat,
  slide: number,
) {
  const io = workspace();
  if (!io) throw new Error("File export needs Work System.");
  const name =
    format === "png"
      ? `${stem(source)} - Slide ${slide + 1}.png`
      : `${stem(source)}.${format}`;
  // file.saveBytes falls back to native bytes for unknown formats. Rendering
  // one slide has its own command and returns a PNG, not a deck.
  const data =
    format === "png"
      ? z
          .object({ png: z.string().min(1) })
          .parse(await page.execute("file.render", { slide, scale: 2 })).png
      : await serialize(page, format === "txt" ? "outline" : format);
  return io.exportFile(copyName(name, source), decode(data));
}
const message = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^[^/\\]+$/),
  bytes: z.instanceof(ArrayBuffer),
  saveAs: z.boolean(),
  export: z.boolean().optional(),
});
const screen = z.object({
  documents: z.array(
    z.object({ path: z.string().nullable(), dirty: z.boolean().optional() }),
  ),
  backstage: z.string().nullish(),
  dialog: z.string().nullish(),
  status: z.string().nullish(),
});
export type Source = {
  name: string;
  path: string | null;
  writableFormat: boolean;
  detached: boolean;
  changing?: Promise<void>;
  saving?: boolean;
  captured?: Bytes;
};

// In 0.20.0 Save As renames the engine's file before the host can reply.
// Only adopt that name for a single deck, retaining the actual Work System
// resource and writer for every subsequent save, including after cancellation.
function followSaveAs(page: CraftPage, source: Source, name: string) {
  source.detached = true;
  source.changing = page
    .uiInspect({})
    .then((raw) => {
      const { documents } = screen.parse(raw);
      if (
        documents.length !== 1 ||
        documents[0]?.path !== name ||
        stem(source.name) !== stem(name) ||
        !["deckcraft", "pptx"].includes(extension(name))
      )
        return;
      source.path = name;
      source.detached = false;
    })
    .catch(() => {
      workspace()?.notice("Reopen the original presentation before saving.");
    });
}

export function watchOutputs(
  canvas: HTMLCanvasElement,
  page: CraftPage,
  getSource: () => Source | undefined,
  preview: boolean,
  canWrite: () => boolean,
) {
  let intent: Promise<"print" | "export" | undefined> | undefined;
  // An Export to PPTX can have the very same name and flags as the
  // presentation's own Save. Check the active File page before it closes.
  function rememberIntent() {
    if (preview || !getSource()) return;
    const source = getSource();
    intent = page
      .uiInspect({})
      .then((value) => {
        const s = screen.parse(value);
        if (s.dialog === "export") return "export" as const;
        if (
          source &&
          !source.detached &&
          s.backstage === "print" &&
          !s.dialog &&
          s.documents.length === 1 &&
          s.documents[0]?.path === source.path
        )
          return "print" as const;
        return undefined;
      })
      .catch(() => undefined);
  }
  canvas.addEventListener("pointerdown", rememberIntent, true);
  canvas.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.key === " ") rememberIntent();
    },
    true,
  );
  canvas.addEventListener(
    "deckcraft:save",
    (event) => {
      const data =
        event instanceof CustomEvent
          ? message.safeParse(event.detail).data
          : undefined;
      const source = getSource();
      if (!source || preview || !data || !data.bytes.byteLength) {
        event.stopImmediatePropagation();
        return;
      }
      if (data.saveAs) {
        if (source.writableFormat) followSaveAs(page, source, data.name);
        // Let the kit perform exactly one export and account for DeckCraft's
        // subsequent dirty=false. A copy must never satisfy a pending save.
        if (event instanceof CustomEvent)
          event.detail.name = copyName(data.name, source.name);
        return;
      }
      const matches = source.path === data.name && !source.detached;
      if (matches && source.saving && canWrite() && !data.export) {
        source.captured = new Uint8Array(data.bytes);
        return;
      }
      if (data.export) return;
      const io = workspace();
      // File > Save and the quick-access Save can mark the deck clean outside
      // of a host capture. Forward only acknowledgements of the linked deck.
      if (matches) {
        if (!canWrite()) event.stopImmediatePropagation();
        const before = intent;
        intent = undefined;
        if (io)
          void page
            .uiInspect({})
            .then(async (raw) => {
              const info = screen.parse(raw);
              if (info.backstage === "export" || (await before) === "export")
                await io.exportFile(
                  copyName(data.name, source.name),
                  data.bytes,
                );
            })
            .catch(() => io.notice("Couldn't export the presentation."));
        return;
      }
      event.stopImmediatePropagation();
      if (!io || !webTypes.has(extension(data.name))) return;
      // The web engine reports Print and PDF export with identical flags.
      // Only the File > Print page identifies a print request unambiguously.
      // Preserve its selected range, handouts and notes in the panel PDF.
      if (
        intent &&
        extension(data.name) === "pdf" &&
        io.printPdf &&
        new TextDecoder().decode(
          new Uint8Array(data.bytes, 0, Math.min(5, data.bytes.byteLength)),
        ) === "%PDF-"
      ) {
        const before = intent;
        intent = undefined;
        void before
          .then(async (kind) => {
            if (getSource() !== source || source.detached) return;
            if (kind === "print") {
              const s = screen.parse(await page.uiInspect({}));
              if (
                getSource() !== source ||
                source.detached ||
                s.documents.length !== 1 ||
                s.documents[0]?.path !== source.path
              )
                return;
              if (s.backstage === "print" && !s.dialog) {
                await io.printPdf(data.name, data.bytes);
                return;
              }
            }
            await io.exportFile(copyName(data.name, source.name), data.bytes);
          })
          .catch(() => io.notice("Couldn't deliver this PDF."));
        return;
      }
      // The kit queues the numbered slide files in the order received.
      void io
        .exportFile(copyName(data.name, source.name), data.bytes)
        .catch(() => io.notice("Couldn't export the presentation."));
    },
    true,
  );
}
