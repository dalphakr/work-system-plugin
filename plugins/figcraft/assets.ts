import type {
  CraftAdapter,
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { encode } from "./output.ts";

export type Host = Parameters<NonNullable<CraftAdapter["bindHost"]>>[0];
export const images = ["png", "jpg", "jpeg", "gif", "webp", "bmp"];
export const fonts = ["ttf", "otf", "ttc", "otc"];
export const imports = [
  ...images,
  "svg",
  "figcraft",
  "fig",
  "jam",
  "xd",
  "json",
];
const uri = z.string().startsWith("ws-file://").max(4096);
const asset = z.object({
  name: z.string().min(1),
  resourceUri: uri,
  kind: z.literal("file"),
  path: z.string().min(1),
  projectName: z.string(),
  source: z.enum(["local", "remote"]),
});
const index = z.object({ items: z.array(asset) });
const id = z.number().int().positive();
const placed = z.object({ id, image: z.string() });
const image = z.string().regex(/^[a-f\d]{64}$/i);
const guid = z.string().regex(/^[a-f\d]{32}$/i);
const picture = z.object({
  id,
  guid,
  fills: z.array(z.object({ image: z.string().optional() })),
});
const link = z.object({ uri, id, guid, image });
const links = z.object({
  images: z.array(link).max(64),
  fonts: z.array(uri).max(16),
});
const loaded = z.object({ families: z.array(z.string()).min(1) });
const key = "figcraft.links.v1";
export type Asset = z.output<typeof asset>;
type ImageLink = z.output<typeof link>;
export type ReplaceTarget = Omit<ImageLink, "uri">;
export const ext = (name: string) =>
  name.split(".").at(-1)?.toLowerCase() ?? "";

export async function listAssets(host: Host, extension: string) {
  if (![...imports, ...fonts].includes(extension))
    throw new Error("Unsupported asset format.");
  const response = await host.request("work-system/command", {
    name: "customFile.list",
    input: { extension, kind: "file" },
  });
  return index
    .parse(response)
    .items.filter(
      (row) =>
        row.name === row.path.split("/").at(-1) && ext(row.name) === extension,
    );
}

export async function loadFont(page: CraftPage, data: string) {
  return loaded.parse(await page.execute("text.loadFont", { data })).families;
}

// Render the chosen font using the real text engine. The resulting sample
// belongs to a disposable tab and cannot be written over the font.
export async function specimen(page: CraftPage, name: string, bytes: string) {
  const tab = z
    .object({ index: z.number().int().nonnegative() })
    .parse(await page.execute("file.new", { name }));
  try {
    const families = await loadFont(page, bytes);
    for (const [i, family] of families.slice(0, 12).entries()) {
      const y = 24 + i * 128;
      await page.execute("node.create", {
        type: "text",
        name: family,
        x: 24,
        y,
        text: family,
        props: { fontSize: 18 },
      });
      await page.execute("node.create", {
        type: "text",
        name: "Specimen",
        x: 24,
        y: y + 32,
        text: "Aa Bb Cc 0123456789",
        props: { fontSize: 54, fontFamily: family },
      });
    }
    const copy = z
      .object({ data: z.string().min(1) })
      .parse(await page.execute("file.saveAs", { data: true }));
    return copy.data;
  } finally {
    await page.execute("file.close", { index: tab.index, force: true });
  }
}

// Recalled links are data, not fresh permission grants. Require a plain
// project file and let projectFile reauthorize it on every read.
export function projectAsset(root: string | undefined, resource: string) {
  if (
    !root ||
    !resource.startsWith("ws-file://") ||
    resource === root ||
    resource === `${root}/document.figcraft`
  )
    return false;
  try {
    const target = new URL(resource);
    const source = new URL(root);
    return (
      source.protocol === "ws-file:" &&
      source.host === target.host &&
      !!target.host &&
      !target.username &&
      !target.password &&
      !target.port &&
      !target.search &&
      !target.hash &&
      target.href === resource &&
      !/%2f|%5c|%00/i.test(target.pathname) &&
      !target.pathname.includes("\\")
    );
  } catch {
    return false;
  }
}

async function read(
  io: CraftWorkspace,
  resource: string,
  allowed: string[],
  name?: string,
) {
  if (!projectAsset(io.resourceUri, resource))
    throw new Error("Choose a different project file.");
  const file = await io.projectFile(uri.parse(resource));
  if (
    !allowed.includes(ext(file.name)) ||
    (name && file.name !== name) ||
    !file.size
  )
    throw new Error("The project asset changed or is empty.");
  return encode(new Uint8Array(await file.arrayBuffer()));
}

export class ProjectAssets {
  private state: z.output<typeof links> = { images: [], fonts: [] };
  private checking = false;
  private writable = false;
  private readonly uri: string | undefined;
  private loaded = false;
  constructor(
    private readonly page: CraftPage,
    private readonly io: CraftWorkspace,
    private readonly active: () => boolean,
  ) {
    this.uri = io.resourceUri;
  }
  private current() {
    return this.active() && this.io.resourceUri === this.uri;
  }
  private check() {
    if (!this.current() || !this.writable)
      throw new Error("The design changed or is read-only.");
  }
  private async command(
    document: number,
    command: string,
    params: Record<string, unknown>,
  ) {
    this.check();
    return this.page.request("engine.execute", { document, command, params });
  }
  get count() {
    return this.state.images.length + this.state.fonts.length;
  }
  get linked() {
    return this.state.images.length;
  }
  get busy() {
    return this.checking;
  }
  async restore() {
    const data = await this.io.recall(key);
    if (!this.current()) return;
    if (data !== null) this.state = links.parse(data);
    this.loaded = true;
    // Run while the temporary validation tab is frontmost. This lets the
    // real document lay out with its fonts, without changing its contents.
    for (const font of this.state.fonts) {
      try {
        const bytes = await read(this.io, font, fonts);
        if (!this.current()) return;
        await loadFont(this.page, bytes);
      } catch {
        if (this.current())
          this.io.notice(
            "Couldn't restore a project font. Check its location and your access.",
          );
      }
    }
  }
  private async store(next = this.state) {
    this.check();
    if (!this.loaded) throw new Error("Couldn't read the previous links.");
    await this.io.remember(key, links.parse(next));
    this.check();
    this.state = next;
  }
  async unlink() {
    this.check();
    await this.io.remember(key, { images: [], fonts: [] });
    this.state = { images: [], fonts: [] };
    this.loaded = true;
  }
  setWritable(allowed: boolean) {
    this.writable = allowed;
  }
  async target(
    document: number,
    selection: number[],
  ): Promise<ReplaceTarget | undefined> {
    const [id] = selection;
    if (selection.length !== 1 || !id) return;
    const info = await this.picture(document, id);
    const image = info?.fills[0]?.image;
    if (info && image) return { id, guid: info.guid, image };
  }
  async place(
    document: number,
    item: Asset,
    linkImage: boolean,
    target?: ReplaceTarget,
  ) {
    this.check();
    const format = ext(item.name);
    const font = fonts.includes(format);
    const raster = images.includes(format);
    if (!font && !imports.includes(format))
      throw new Error("Unsupported asset format.");
    if ((font || linkImage) && !this.loaded)
      throw new Error("Couldn't read the previous links. Reopen this design.");
    if (
      font &&
      this.state.fonts.length >= 16 &&
      !this.state.fonts.includes(item.resourceUri)
    )
      throw new Error("This design already has 16 font links.");
    const other = this.state.images.filter(
      (row) => !target || row.guid !== target.guid || row.id !== target.id,
    );
    if (linkImage && other.length >= 64)
      throw new Error("This design already has 64 linked images.");
    const data = await read(this.io, item.resourceUri, [format], item.name);
    this.check();
    if (font) {
      const result = loaded.parse(
        await this.command(document, "text.loadFont", { data }),
      );
      try {
        await this.store({
          ...this.state,
          fonts: [...new Set([...this.state.fonts, item.resourceUri])],
        });
      } catch {
        return "Font loaded for this session. Couldn’t save the link on this device.";
      }
      return `Loaded ${result.families.join(", ")}.`;
    }
    if (!raster) {
      const report = z
        .object({
          warnings: z.array(z.string()).optional(),
          repairs: z.array(z.string()).optional(),
        })
        .parse(
          await this.command(document, "file.import", {
            data,
            name: item.name,
          }),
        );
      const warning = report.warnings?.[0] ?? report.repairs?.[0];
      return warning
        ? `Imported with warnings. ${warning}`
        : "Imported into this design.";
    }
    let hit: z.output<typeof placed>;
    if (target) {
      const existing = await this.target(document, [target.id]);
      if (
        !existing ||
        existing.guid !== target.guid ||
        existing.image !== target.image
      )
        throw new Error("The selected image changed. Reopen Add asset.");
      const result = z.object({ image, changed: z.number().positive() }).parse(
        await this.command(document, "image.replace", {
          ids: [target.id],
          index: 0,
          data,
        }),
      );
      hit = { id: target.id, image: result.image };
    } else {
      // The engine adds its own extension when exporting an image layer.
      const name = item.name.slice(0, -format.length - 1) || "Image";
      hit = placed.parse(
        await this.command(document, "image.place", { name, data }),
      );
    }
    if (!linkImage) {
      if (other.length !== this.state.images.length) {
        try {
          await this.store({ ...this.state, images: other });
        } catch {
          return "Image replaced. Couldn’t remove the previous link on this device.";
        }
      }
      return target ? "Replaced the image with a copy." : "Placed a copy.";
    }
    // Once the engine has placed a layer, reporting total failure would
    // encourage another click that duplicates the successful edit.
    try {
      const info = await this.picture(document, hit.id);
      if (!info || info.fills[0]?.image !== hit.image)
        return "Placed a copy. The new image could not be linked.";
      const entry = link.parse({
        uri: item.resourceUri,
        id: hit.id,
        guid: info.guid,
        image: hit.image,
      });
      await this.store({
        ...this.state,
        images: [...other, entry],
      });
    } catch {
      return "Placed a copy. Couldn’t save the link on this device.";
    }
    return "Linked the project image.";
  }
  private async picture(document: number, id: number) {
    return picture.nullable().parse(
      await this.page.request("node.get", {
        document,
        id,
        depth: 0,
        fields: ["id", "guid", "fills"],
      }),
    );
  }
  private async update(document: number, entry: ImageLink) {
    this.check();
    const data = await read(this.io, entry.uri, images);
    if (!this.state.images.includes(entry)) return "detached";
    this.check();
    // Compare the same generation and paint as when linked. A deleted layer,
    // local replacement, undo or reassigned numeric ID must win over a refresh.
    const current = await this.picture(document, entry.id);
    if (current?.guid !== entry.guid || current.fills[0]?.image !== entry.image)
      return "detached";
    const original = z
      .object({ data: z.string() })
      .parse(
        await this.command(document, "image.data", { image: entry.image }),
      );
    if (original.data === data) return "same";
    const again = await this.picture(document, entry.id);
    if (
      !this.state.images.includes(entry) ||
      again?.guid !== entry.guid ||
      again.fills[0]?.image !== entry.image
    )
      return "detached";
    const result = z.object({ image, changed: z.number().positive() }).parse(
      await this.command(document, "image.replace", {
        ids: [entry.id],
        index: 0,
        data,
      }),
    );
    entry.image = result.image;
    return "updated";
  }
  async refresh(document: number) {
    if (!this.current() || !this.writable || this.checking || !this.linked)
      return;
    this.checking = true;
    try {
      let updated = 0,
        skipped = 0;
      for (const entry of this.state.images) {
        this.check();
        try {
          const result = await this.update(document, entry);
          if (result === "updated") updated++;
          if (result === "detached") skipped++;
        } catch {
          skipped++;
        }
      }
      if (updated) {
        try {
          await this.store();
        } catch {
          if (this.current())
            this.io.notice(
              "Images refreshed, but the updated links couldn’t be saved on this device.",
            );
          return;
        }
      }
      return { updated, skipped };
    } finally {
      this.checking = false;
    }
  }
}
