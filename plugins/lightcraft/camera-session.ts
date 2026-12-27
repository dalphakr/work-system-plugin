import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { cameraSettings, patchCamera } from "./camera-raw.ts";
import { type Companion, openPair, rawTypes } from "./companions.ts";
import { notice } from "./output.ts";
import type { PhotoHost } from "./project-photos.ts";
import type { Recipes, Settings } from "./recipes.ts";
import { requireXmp, XmpPacket, xmlText } from "./xmp.ts";

type Opened = {
  raw: string;
  image: Uint8Array;
  packet: XmpPacket;
  link: Companion;
};
export async function findCameraFile(
  host: PhotoHost | undefined,
  name: string,
  bytes: Uint8Array,
  preview: boolean,
  localAdjustments: boolean,
) {
  const isXmp = name.toLowerCase().endsWith(".xmp");
  if (!isXmp && !rawTypes.some((ext) => name.toLowerCase().endsWith(`.${ext}`)))
    return;
  if (!host || preview) return;
  const uri = window.workSystemCraft?.resourceUri;
  if (!uri?.startsWith("ws-file://") || uri.includes("?")) return;
  try {
    const pair = await openPair(host, uri, bytes);
    if (pair && !pair.link.existing && localAdjustments) {
      notice(
        "This photo has existing device adjustments. They remain on this device.",
      );
      return;
    }
    return pair;
  } catch {
    if (!isXmp)
      notice(
        "Could not confirm an editable sidecar. Adjustments stay on this device.",
      );
  }
}

// Unpaired packets can be inspected with the existing sample view. This
// path never makes an editable binding, even if the root XMP is writable.
export async function unpaired(
  page: CraftPage,
  bytes: Uint8Array,
): Promise<Recipes> {
  const packet = new XmpPacket(xmlText(bytes));
  const { settings } = await cameraSettings(page, packet.text);
  return {
    items: [{ id: "adobe-xmp", name: "Camera Raw XMP", settings }],
    serialize() {
      throw new Error("No verified RAW photo for this sidecar.");
    },
  };
}

type Mapping = Awaited<ReturnType<typeof cameraSettings>>;
export class CameraSession {
  readonly link: Companion;
  private readonly packet: XmpPacket;
  private readonly page: CraftPage;
  private readonly id: number;
  private readonly mapping: Mapping;
  private readonly initial: Settings;
  private saved: string;
  private queue: Promise<boolean> = Promise.resolve(true);
  private saving = false;
  private constructor(
    page: CraftPage,
    id: number,
    pair: Opened,
    mapping: Mapping,
    initial: Settings,
  ) {
    this.page = page;
    this.id = id;
    this.packet = pair.packet;
    this.link = pair.link;
    this.mapping = mapping;
    this.initial = initial;
    this.saved = JSON.stringify(initial);
  }
  static async open(
    page: CraftPage,
    id: number,
    pair: Opened,
    read: () => Promise<Settings>,
  ) {
    const mapping = await cameraSettings(page, pair.packet.text, id);
    if (!mapping.kelvin && !mapping.relative) pair.link.invalidate();
    if (pair.link.existing && !pair.packet.blocked) {
      await page.execute("develop.merge", {
        settings: mapping.settings,
        label: "Camera Raw XMP",
      });
    }
    if (!pair.link.writable) notice("This RAW and XMP pair is read-only.");
    else if (
      pair.link.guarded ||
      mapping.skipped.some((s) => /^(Mask:|Spot:|Temperature)/.test(s)) ||
      pair.packet.text.includes("Mask/Image")
    )
      notice(
        "Some Camera Raw effects cannot be displayed. Their original data stays in place.",
      );
    return new CameraSession(page, id, pair, mapping, await read());
  }
  async refresh() {
    if (!this.saving && this.link.writable) await this.link.refresh();
  }
  save(read: () => Promise<Settings>, active: () => boolean) {
    const next = this.queue.then(async () => {
      if (!active() || !this.link.writable) return false;
      this.saving = true;
      try {
        const current = await read();
        if (!active() || !this.link.writable) return false;
        const token = JSON.stringify(current);
        if (token === this.saved) return true;
        const text = await patchCamera(
          this.page,
          this.id,
          this.packet,
          this.mapping,
          this.initial,
          current,
        );
        requireXmp(active(), "The selected photo changed.");
        await this.link.commit(text, active);
        if (!active() || !this.link.writable) return false;
        this.saved = token;
        return true;
      } catch (error) {
        if (active())
          notice(
            error instanceof Error
              ? error.message
              : "Could not save XMP settings.",
          );
        return false;
      } finally {
        this.saving = false;
      }
    });
    this.queue = next;
    return next;
  }
}
