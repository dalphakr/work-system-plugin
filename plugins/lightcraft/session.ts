import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { canvas, publish } from "./page-events.ts";
import { changedSettings, type Recipes, type Settings } from "./recipes.ts";
import { photoTools, recipeTools, resetView, setProtected } from "./tools.ts";

export function decode(text: string) {
  const data = atob(text);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes;
}

const photo = z.object({
  id: z.number().int(),
  fileName: z.string(),
  width: z.number(),
  height: z.number(),
  path: z.string().nullable(),
  format: z.string(),
  previewOnly: z.string().nullish(),
  edited: z.boolean(),
  copyOf: z.number().nullable(),
});
export type Photo = z.infer<typeof photo>;

export async function photos(page: CraftPage) {
  const result = await page.execute("catalog.query", {
    filter: {},
    limit: 100000,
  });
  return z.object({ photos: z.array(photo) }).parse(result).photos;
}

const library = z.object({
  selection: z.object({ active: z.number().nullable() }),
  activeMask: z.number().nullable(),
  activeSpot: z.number().nullable(),
});
export async function selection(page: CraftPage) {
  return library.parse(await page.docInspect());
}

export async function settings(page: CraftPage, id: number) {
  return z
    .record(z.string(), z.json())
    .parse(await page.execute("develop.get", { id }));
}

export async function focus(page: CraftPage, id: number) {
  // run_inbox drains commands in submission order, once per frame. Group
  // navigation so no intermediate frame renders the previous selection.
  await Promise.all([
    page.execute("library.source", { kind: "all" }),
    page.execute("library.clearFilter"),
    page.execute("library.select", { ids: [id], active: id }),
    page.execute("view.detail"),
    page.execute("view.navigate", { zoom: "fit", pan: [0.5, 0.5] }),
  ]);
}

async function importPhoto(page: CraftPage, name: string, bytes: Uint8Array) {
  if (!bytes.length) throw new Error("The photo is empty.");
  const before = new Set((await photos(page)).map((row) => row.id));
  const leaf = name.split(/[\\/]/).at(-1);
  canvas().dispatchEvent(
    new CustomEvent("lightcraft:open", { detail: { name, bytes } }),
  );
  // Import is queued for the following frame and has no completion event.
  // Never accept a demo, a stale selection or a different dropped file.
  const deadline = Date.now() + 15000;
  do {
    const found = (await photos(page)).find(
      (item) =>
        !before.has(item.id) &&
        item.fileName === leaf &&
        item.path?.startsWith("web/") &&
        item.copyOf === null,
    );
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(
    "LightCraft couldn't import the photo. Check its format and camera support.",
  );
}

type Reference = { id: number; initial: Settings; original: Settings };
const copy = z.object({ ids: z.tuple([z.number()]) });

/** One file in a temporary, per-frame library. Only the virtual copies
 * explicitly bound to recipes can contribute settings to the source file. */
export class LightSession {
  photo?: Photo;
  name = "";
  recipes?: Recipes;
  index = 0;
  private sample?: Photo;
  private onSelect?: (index: number) => void;
  private readonly references = new Map<number, Reference>();
  private opening = false;
  private protectedView = true;
  private fullscreen = false;
  private dragging = false;
  private lastDirty = false;
  private saved = "";
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    readonly page: CraftPage,
    readonly preview: boolean,
    readonly choosePhoto?: () => void,
  ) {}

  get id() {
    return this.references.get(this.index)?.id ?? this.photo?.id;
  }

  async ready() {
    const page = this.page;

    const stats = z.object({
      storage: z.literal("memory"),
      workers: z.object({ alive: z.literal(0) }),
    });
    const [runtime, demo] = await Promise.all([
      page.uiInspect(),
      photos(page),
      page.execute("app.language.english"),
      page.execute("map.tileSource", { offline: true }),
    ]);
    stats.parse(runtime);
    this.sample = demo.find(
      (row) => row.path === null && !row.edited && row.id === 1,
    );
    window.addEventListener(
      "pointerdown",
      () => {
        this.dragging = true;
      },
      true,
    );
    const finish = () => {
      this.dragging = false;
      this.changed();
    };
    for (const type of ["pointerup", "pointercancel", "blur"])
      window.addEventListener(type, finish, true);
    for (const type of ["keyup", "input", "drop", "paste", "lightcraft-edit"])
      window.addEventListener(type, () => this.changed(), true);
  }

  protect(active: boolean) {
    this.protectedView = active || this.preview || !this.recipes;
    setProtected(this.protectedView);
  }

  private changed() {
    if (!this.recipes || this.opening || this.protectedView) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => void this.inspect().catch(() => this.report(true)),
      120,
    );
  }

  private report(dirty: boolean) {
    if (this.lastDirty === dirty || this.protectedView || this.opening) return;
    this.lastDirty = dirty;
    publish("dirty", { dirty });
  }

  // The ephemeral library starts with 24 procedural demo photos. Keep one
  // neutral reference only for recipes. No delete command can reach a disk.
  async open(name: string, bytes: Uint8Array, recipes?: Recipes) {
    this.opening = true;
    clearTimeout(this.timer);
    this.lastDirty = false;
    this.saved = "";
    this.references.clear();
    this.photo = undefined;
    this.name = name;
    this.recipes = recipes;
    this.index = 0;
    this.onSelect = undefined;
    resetView();
    const page = this.page;
    try {
      if (this.fullscreen) {
        await page.execute("view.back");
        this.fullscreen = false;
      }
      const existing = await photos(page);
      const keep = recipes ? this.sample?.id : undefined;
      const ids = existing
        .filter((row) => row.id !== keep)
        .map((row) => row.id);
      if (ids.length) {
        await Promise.all([
          page.execute("library.select", { ids }),
          page.execute("photo.deletePermanently", { ids }),
        ]);
      }
      if (recipes) {
        if (!this.sample || !existing.some((row) => row.id === keep))
          throw new Error(
            "Reopen this preset in its own tab to load the reference photo.",
          );
        await this.choose(0, this.sample.id);
        if (!this.preview)
          this.onSelect = recipeTools(
            recipes.items,
            (i) => this.choose(i),
            this.choosePhoto,
          );
      } else {
        this.photo = await importPhoto(page, name, bytes);
        await focus(page, this.photo.id);
        if (!this.preview) photoTools(this.photo, page);
      }
      // The startup dialog opens during the first *drawn* UI pass, which
      // can follow the command inbox. Dismiss it after import, not at ready.
      await Promise.all([
        page.execute("view.back"),
        page.execute("view.detail"),
      ]);
      if (this.preview || !recipes) {
        await page.execute("view.fullScreenPreview");
        this.fullscreen = true;
      }
      this.saved = (await this.snapshot()).token;
    } finally {
      this.opening = false;
    }
  }

  async applyPhoto(name: string, bytes: Uint8Array) {
    if (!this.recipes || this.protectedView || this.opening)
      throw new Error("File is read-only.");
    const doc = this.recipes;
    const old = this.id;
    try {
      const row = await importPhoto(this.page, name, bytes);
      if (this.recipes !== doc || this.protectedView)
        throw new Error("File changed.");
      await this.choose(this.index, row.id);
    } catch (error) {
      if (old !== undefined && this.recipes === doc)
        await focus(this.page, old);
      throw error;
    }
  }

  async choose(index: number, reference?: number) {
    const item = this.recipes?.items[index];
    if (!item || !this.sample) throw new Error("Unknown preset.");
    const page = this.page;
    const previous = this.references.get(index);
    if (reference === undefined && previous) {
      await focus(page, previous.id);
    } else {
      const original = previous ? await this.value(previous) : item.settings;
      const master = reference ?? this.sample.id;
      await page.execute("library.select", { ids: [master], active: master });
      const {
        ids: [id],
      } = copy.parse(
        await page.execute("photo.virtualCopy", {
          ids: [master],
          name: item.name || item.id,
        }),
      );
      await focus(page, id);
      const [, , initial] = await Promise.all([
        page.execute("develop.reset", { ids: [id] }),
        page.execute("develop.merge", {
          settings: original,
          label: item.name || "LightCraft",
        }),
        settings(page, id),
      ]);
      this.references.set(index, { id, initial, original });
    }
    this.index = index;
    this.onSelect?.(index);
  }

  private async value(ref: Reference) {
    const current = await settings(this.page, ref.id);
    return changedSettings(ref.original, ref.initial, current);
  }

  private async snapshot() {
    const recipes = this.recipes;
    if (!recipes) return { values: [], token: this.photo?.path ?? "" };
    const values = recipes.items.map((entry) => entry.settings);
    await Promise.all(
      [...this.references].map(async ([index, ref]) => {
        values[index] = await this.value(ref);
      }),
    );
    return { values, token: JSON.stringify(values) };
  }

  async inspect() {
    const { token } = await this.snapshot();
    this.report(token !== this.saved);
    // The browser exposes the last Undo label but not the stack depth.
    // Read-only gestures are blocked before the editor receives them.
    return { token, undo: 0, busy: this.dragging || this.opening };
  }

  async save() {
    const doc = this.recipes;
    if (!doc || this.protectedView || this.opening)
      throw new Error("The linked file is read-only.");
    const { token, values } = await this.snapshot();
    if (this.recipes !== doc || this.opening || this.protectedView)
      throw new Error("The linked file changed.");
    const bytes = doc.serialize(values);
    this.saved = token;
    publish("save", { name: this.name, bytes: bytes.buffer });
    this.report(false);
  }
}
