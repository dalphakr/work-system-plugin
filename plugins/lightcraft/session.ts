import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { CameraSession, findCameraFile, unpaired } from "./camera-session.ts";
import { CatalogState, projectLink } from "./catalog.ts";
import { allowExport, notice } from "./output.ts";
import { canvas, publish } from "./page-events.ts";
import { Preferences } from "./preferences.ts";
import type { ListedPhoto, PhotoHost } from "./project-photos.ts";
import { changedSettings, type Recipes, type Settings } from "./recipes.ts";
import {
  libraryTools,
  photoTools,
  recipeTools,
  resetView,
  setComparison,
  setProtected,
} from "./tools.ts";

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
    "Darkroom couldn't import the photo. Check its format and camera support.",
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
  document = 0;
  private catalog?: CatalogState;
  private preferences?: Preferences;
  private switching = false;
  private workspace = false;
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
  private cameraTimer?: ReturnType<typeof setTimeout>;
  private camera?: CameraSession;
  cameraFile = false;
  get legacySidecar() {
    return (
      !this.cameraFile &&
      this.name.toLowerCase().endsWith(".xmp") &&
      !!this.recipes
    );
  }
  get cameraEditable() {
    return this.camera?.link.writable === true;
  }
  private activeCamera(camera: CameraSession) {
    return (
      this.camera === camera &&
      this.cameraFile &&
      !this.preview &&
      !this.protectedView &&
      !this.opening &&
      !this.switching &&
      this.photo !== undefined &&
      window.workSystemCraft?.resourceUri === camera.link.uri
    );
  }

  // The host must see the pending edit before a close can race the timer.
  // Mark again while saving so the kit drains edits made during the ACK.
  private cameraChanged() {
    const camera = this.camera;
    if (!camera?.link.writable || !this.activeCamera(camera)) return;
    const io = window.workSystemCraft;
    if (!io.markSeparateDirty()) return;
    clearTimeout(this.cameraTimer);
    if (this.dragging) return;
    this.cameraTimer = setTimeout(() => {
      if (this.activeCamera(camera) && io === window.workSystemCraft)
        void io.flush().catch(() => false);
    }, 850);
  }

  async saveCamera() {
    clearTimeout(this.cameraTimer);
    const camera = this.camera;
    const photo = this.photo;
    if (!camera || !photo || this.dragging) return false;
    const active = () => this.activeCamera(camera) && this.photo === photo;
    const ok = await camera.save(async () => {
      const row = (await photos(this.page)).find((p) => p.id === photo.id);
      if (
        !row ||
        row.path !== photo.path ||
        row.fileName !== photo.fileName ||
        row.copyOf !== null ||
        row.previewOnly
      )
        throw new Error("The linked RAW photo changed.");
      return settings(this.page, photo.id);
    }, active);
    if (this.camera === camera && !camera.link.writable) this.protect(true);
    return ok && active() && camera.link.writable;
  }
  private async refreshCamera() {
    const camera = this.camera;
    if (!camera || this.protectedView || this.opening) return;
    try {
      await camera.refresh();
    } catch {
      if (this.camera === camera) {
        this.protect(true);
        notice(
          "The photo, sidecar or access changed. Reopen the file before saving.",
        );
      }
    }
  }

  constructor(
    readonly page: CraftPage,
    readonly preview: boolean,
    readonly host: PhotoHost | undefined,
    readonly types: readonly string[],
    readonly choosePhoto?: () => void,
  ) {}

  get local() {
    return !!this.catalog && !this.protectedView;
  }

  get id() {
    return this.references.get(this.index)?.id ?? this.photo?.id;
  }

  async ready() {
    const page = this.page;

    const stats = z.object({
      storage: z.literal("memory"),
      workSystem: z.number().optional(),
      workers: z.object({ alive: z.literal(0) }),
    });
    const [runtime, demo] = await Promise.all([
      page.uiInspect(),
      photos(page),
      page.execute("app.language.english"),
      page.execute("map.tileSource", { offline: true }),
    ]);
    this.workspace = stats.parse(runtime).workSystem === 1 && !this.preview;
    if (this.workspace) {
      canvas().addEventListener("lightcraft:request", (event) => {
        if (!(event instanceof CustomEvent) || typeof event.detail !== "string")
          return;
        // Dispatch after the eframe pass has returned to the browser.
        queueMicrotask(
          () =>
            void this.request(event.detail).catch((e) =>
              notice(e instanceof Error ? e.message : "Couldn't change photo."),
            ),
        );
      });
    }
    if (!this.preview && this.host && window.workSystemCraft?.preferences) {
      this.preferences = new Preferences(
        page,
        window.workSystemCraft.preferences,
      );
      try {
        await this.preferences.load();
      } catch {
        notice("Some local preferences couldn't be restored.");
      }
    }
    this.sample = demo.find(
      (row) => row.path === null && !row.edited && row.id === 1,
    );
    if (this.preview) return;
    window.addEventListener(
      "pointerdown",
      () => {
        this.dragging = true;
        this.cameraChanged();
      },
      true,
    );
    const finish = (event: Event) => {
      const dragging = this.dragging;
      this.dragging = false;
      // The kit owns the blur flush. Do not dirty an idle camera on blur.
      if (dragging || event.type !== "blur" || !this.cameraFile) this.changed();
    };
    for (const type of ["pointerup", "pointercancel", "blur"])
      window.addEventListener(type, finish, true);
    window.addEventListener("pagehide", () => void this.saveLocal());
    window.addEventListener("focus", () => void this.refreshCamera());
    window.addEventListener("lightcraft-edit-start", () =>
      this.cameraChanged(),
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (
          !(event.metaKey || event.ctrlKey) ||
          ["z", "y", "v", "x"].includes(event.key.toLowerCase())
        )
          this.cameraChanged();
      },
      true,
    );
    for (const type of [
      "keyup",
      "input",
      "drop",
      "paste",
      "wheel",
      "lightcraft-edit",
    ])
      window.addEventListener(type, () => this.changed(), true);
  }

  private async request(text: string) {
    const request = z
      .object({
        generation: z.number().int(),
        photo: z.literal(true).optional(),
        comparing: z.boolean().optional(),
        follow: z.number().int().positive().optional(),
        preset: z.number().int().nonnegative().optional(),
      })
      .strict()
      .parse(JSON.parse(text));
    if (request.comparing !== undefined) {
      if (
        request.generation === this.document &&
        this.workspace &&
        !this.preview
      )
        setComparison(request.comparing);
      return;
    }
    if (
      request.generation !== this.document ||
      this.opening ||
      this.protectedView ||
      this.switching ||
      document.querySelector(".lightcraft-photos[open]")
    )
      return;
    if (request.follow !== undefined) {
      // Grid, filmstrip and keyboard navigation can select a previously
      // bound virtual copy. Track its recipe without changing zoom or view.
      for (const [index, ref] of this.references) {
        if (ref.id !== request.follow) continue;
        this.index = index;
        this.onSelect?.(index);
        this.changed();
        return;
      }
    } else if (request.photo) {
      this.choosePhoto?.();
    } else if (
      request.preset !== undefined &&
      this.recipes?.items[request.preset]
    ) {
      this.switching = true;
      try {
        await this.choose(request.preset);
      } finally {
        this.switching = false;
      }
      this.changed();
    }
  }

  private async syncWorkspace() {
    if (!this.workspace || !(this.recipes || this.catalog)) return;
    await this.page.execute("workSystem.document", {
      generation: this.document,
      name: this.camera?.link.name ?? this.name,
      companion: this.cameraEditable,
      presets: this.recipes?.items.map((item) => item.name || item.id) || [],
      index: this.index,
      bound: this.id,
      bindings: Array.from(this.references, ([index, ref]) => [ref.id, index]),
      linked: this.catalog?.linkedIds || [],
      protected: this.protectedView,
    });
  }

  protect(active: boolean) {
    const previous = this.protectedView;
    if (active && !this.opening && !previous) {
      clearTimeout(this.cameraTimer);
      this.camera?.link.invalidate();
    }
    this.protectedView =
      (this.cameraFile && !this.cameraEditable) ||
      active ||
      this.preview ||
      !(this.recipes || this.catalog);
    allowExport(this.name, !this.opening && !this.protectedView);
    setProtected(this.protectedView);
    if (previous !== this.protectedView && !this.opening)
      void this.syncWorkspace().catch(() =>
        notice("Couldn't refresh the photo controls."),
      );
  }

  private changed() {
    if (this.opening || this.protectedView || this.switching) return;
    this.cameraChanged();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.recipes) void this.inspect().catch(() => this.report(true));
      void this.saveLocal();
    }, 120);
  }

  async saveLocal() {
    if (!this.local || this.opening || this.switching) return false;
    const selected = this.recipes?.items[this.index]?.id;
    const save = this.catalog?.persist(selected);
    try {
      await this.preferences?.capture();
    } catch {
      notice("Couldn't save local import and display preferences.");
    }
    return (await save) ?? false;
  }

  private report(dirty: boolean) {
    if (
      !this.recipes ||
      this.lastDirty === dirty ||
      this.protectedView ||
      this.opening
    )
      return;
    this.lastDirty = dirty;
    publish("dirty", { dirty });
  }

  // The ephemeral library starts with 24 procedural demo photos. Keep one
  // neutral reference only for recipes. No delete command can reach a disk.
  async open(name: string, bytes: Uint8Array, recipes?: Recipes) {
    ++this.document;
    clearTimeout(this.cameraTimer);
    this.camera?.link.invalidate();
    this.camera = undefined;
    this.cameraFile = false;
    this.dragging = false;
    this.opening = true;
    allowExport(name, false);
    this.catalog?.dispose();
    this.catalog = undefined;
    clearTimeout(this.timer);
    this.lastDirty = false;
    this.saved = "";
    this.references.clear();
    this.photo = undefined;
    this.name = name;
    this.recipes = recipes;
    this.index = 0;
    this.onSelect = undefined;
    if (!this.preview) resetView();
    const page = this.page;
    try {
      if (this.fullscreen) {
        await page.execute("view.back");
        this.fullscreen = false;
      }
      const io = window.workSystemCraft;
      if (
        this.host &&
        !this.preview &&
        typeof io?.remember === "function" &&
        typeof io?.recall === "function" &&
        io.resourceUri?.startsWith("ws-file://") &&
        !io.resourceUri.includes("?")
      ) {
        this.catalog = new CatalogState(page, io);
        await this.catalog.load();
      }
      const pair = recipes
        ? undefined
        : await findCameraFile(
            this.host,
            name,
            bytes,
            this.preview,
            this.catalog?.hasLocalDevelop ?? false,
          );
      if (pair) {
        this.cameraFile = true;
      } else if (!recipes && name.toLowerCase().endsWith(".xmp")) {
        this.cameraFile = true;
        this.catalog?.dispose();
        this.catalog = undefined;
        recipes = await unpaired(page, bytes);
        this.recipes = recipes;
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
      // These albums belong exclusively to the ephemeral in-frame library.
      const albums = z
        .array(z.object({ id: z.number() }))
        .parse(await page.execute("albums.list"));
      if (albums.length)
        await page.execute("album.delete", { ids: albums.map((a) => a.id) });
      if (!recipes)
        this.photo = await importPhoto(
          page,
          pair?.raw ?? name,
          pair?.image ?? bytes,
        );
      if (this.catalog && this.host) {
        await this.catalog.reconnect(
          this.host,
          this.types,
          this.photo,
          (name, data) => importPhoto(page, name, data),
          !!pair,
        );
      }
      if (recipes) {
        if (!this.sample || !existing.some((row) => row.id === keep))
          throw new Error(
            "Reopen this preset in its own tab to load the reference photo.",
          );
        const index = recipes.items.findIndex(
          (item) => item.id === this.catalog?.selected,
        );
        const selected = Math.max(0, index);
        await this.choose(selected);
        if (!this.preview) {
          this.onSelect = recipeTools(
            page,
            this.workspace,
            recipes.items,
            (i) => this.choose(i),
            this.choosePhoto,
          );
          this.onSelect(selected);
        }
      } else if (this.photo) {
        const id = this.photo.id;
        await focus(page, pair ? id : (this.catalog?.active ?? id));
        if (pair) {
          if (this.photo.previewOnly) pair.link.invalidate();
          this.camera = await CameraSession.open(page, id, pair, () =>
            settings(page, id),
          );
        }
        if (this.catalog) libraryTools(page, this.workspace, this.choosePhoto);
        else if (!this.preview) photoTools(this.photo, page);
      }
      // The startup dialog opens during the first *drawn* UI pass, which
      // can follow the command inbox. Dismiss it after import, not at ready.
      await Promise.all([
        page.execute("view.back"),
        page.execute("view.detail"),
      ]);
      if (!this.preview && !recipes && !this.catalog) {
        await page.execute("view.fullScreenPreview");
        this.fullscreen = true;
      }
      await this.syncWorkspace();
      this.saved = (await this.snapshot()).token;
    } finally {
      this.opening = false;
    }
  }

  async applyPhoto(item: ListedPhoto, bytes: Uint8Array) {
    if (this.protectedView || this.opening || this.switching)
      throw new Error("File is read-only.");
    const doc = this.document;
    const old = this.id;
    this.switching = true;
    try {
      const link = projectLink(item);
      let id = this.catalog?.find(link.uri);
      if (id === undefined) {
        const row = await importPhoto(this.page, item.name, bytes);
        if (this.document !== doc || this.protectedView)
          throw new Error("File changed.");
        await this.catalog?.attach(row, link);
        id = row.id;
      }
      if (this.recipes) {
        await this.choose(this.index, id);
        const preset = this.recipes.items[this.index];
        if (preset) this.catalog?.bind(preset.id, link.uri);
      } else {
        await focus(this.page, id);
        await this.syncWorkspace();
      }
    } catch (error) {
      if (old !== undefined && this.document === doc)
        await focus(this.page, old);
      throw error;
    } finally {
      this.switching = false;
    }
    await this.saveLocal();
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
      const master =
        reference ?? this.catalog?.reference(item.id) ?? this.sample.id;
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
          label: item.name || "Darkroom",
        }),
        settings(page, id),
      ]);
      this.references.set(index, { id, initial, original });
    }
    this.index = index;
    this.onSelect?.(index);
    if (!this.opening) await this.syncWorkspace();
    this.changed();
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
    return {
      token,
      undo: 0,
      busy: this.dragging || this.opening || this.switching,
    };
  }

  async save() {
    const doc = this.recipes;
    if (this.cameraFile || !doc || this.protectedView || this.opening)
      throw new Error("The linked file is read-only.");
    const { token, values } = await this.snapshot();
    if (this.recipes !== doc || this.opening || this.protectedView)
      throw new Error("The linked file changed.");
    const bytes = doc.serialize(values);
    void this.saveLocal();
    this.saved = token;
    publish("save", { name: this.name, bytes: bytes.buffer });
    this.report(false);
  }
}
