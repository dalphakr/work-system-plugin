import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

const sort = z.object({
  key: z.string(),
  ascending: z.boolean(),
  group: z.string(),
  seed: z.number().int().nonnegative().optional().catch(undefined),
});

// Persist only documented, reversible settings. No paths, camera serial
// numbers, credentials, map keys or file destinations.
const library = z.object({
  cacheMb: z.number().int().nonnegative(),
  forgetLocalDays: z.number().int().nonnegative(),
  import: z.object({
    perCamera: z.boolean(),
    showOnCard: z.boolean(),
    rawPreset: z.string().nullable(),
    otherPreset: z.string().nullable(),
  }),
  xmp: z.object({
    naming: z.enum(["full", "stem"]),
    regionFrame: z.enum(["detect", "stored"]),
  }),
});
const favorites = z.array(
  z.object({
    id: z.string(),
    favorite: z.boolean(),
    builtin: z.boolean().optional(),
    imported: z.boolean().optional(),
  }),
);
const saved = z.object({
  library,
  sort,
  profiles: z.array(z.string()),
  presets: z.array(z.string()),
});
const key = "lightcraft.preferences";

function favoriteIds(rows: z.output<typeof favorites>) {
  return rows
    .filter((item) => item.favorite && item.builtin !== false && !item.imported)
    .map((item) => item.id);
}

export class Preferences {
  private last?: string;
  constructor(
    private readonly page: CraftPage,
    private readonly storage: Storage,
  ) {}

  async load() {
    const raw = this.storage.getItem(key);
    if (!raw) return;
    const prefs = saved.parse(JSON.parse(raw));
    const { xmp, ...defaults } = prefs.library;
    const [profiles, presets] = await Promise.all([
      this.page.execute("profiles.list"),
      this.page.execute("presets.list"),
      this.page.execute("library.sort", prefs.sort),
      this.page.execute("library.xmpPreferences", xmp),
      this.page.execute("library.preferences", defaults),
    ]);
    const changes = [];
    for (const [kind, rows, wanted] of [
      ["profile", profiles, prefs.profiles],
      ["preset", presets, prefs.presets],
    ] as const) {
      for (const entry of favorites.parse(rows)) {
        if (entry.imported || entry.builtin === false) continue;
        const favorite = wanted.includes(entry.id);
        if (favorite !== entry.favorite)
          changes.push(
            this.page.execute(`${kind}.favorite`, { id: entry.id, favorite }),
          );
      }
    }
    await Promise.all(changes);
    this.last = raw;
  }

  async capture() {
    const [prefs, state, profiles, presets] = await Promise.all([
      this.page.execute("library.preferences"),
      this.page.docInspect(),
      this.page.execute("profiles.list"),
      this.page.execute("presets.list"),
    ]);
    const next = JSON.stringify({
      library: library.parse(prefs),
      sort: z.object({ sort }).parse(state).sort,
      profiles: favoriteIds(favorites.parse(profiles)),
      presets: favoriteIds(favorites.parse(presets)),
    });
    if (next === this.last) return;
    this.storage.setItem(key, next);
    this.last = next;
  }
}
