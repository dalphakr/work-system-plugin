import { z } from "zod";

// app/settings.rs combines the UI settings with recovery, recent paths,
// signatures and certificates in the same file. Only persist the listed
// fields from the pinned release. Never hand its raw TOML to the host.
const file = "pdfcraft/config.toml";
const key = "pdfcraft.settings.v1";
const atom = z.string().regex(/^[a-z0-9._%-]{1,80}$/i);
const tools = z.array(atom).max(80);
const color = z.array(z.number()).length(3);
const styles = z
  .array(
    z.object({
      tool: atom,
      color: color.nullish(),
      width: z.number().nullish(),
      opacity: z.number().nullish(),
      fill: color.nullish(),
      border_color: color.nullish(),
      border_shape: atom.nullish(),
      fill_opacity: z.number().nullish(),
      text_opacity: z.number().nullish(),
    }),
  )
  .max(64);
const fonts = z.array(z.object({ tool: atom, font_size: z.number() })).max(64);
const recognition = z
  .object({
    auto_rotate: z.boolean(),
    binarize: z.boolean(),
    denoise: z.boolean(),
    deskew: z.boolean(),
    engine: atom,
    force_ocr: z.boolean(),
    language: atom,
    output_mode: atom,
    skip_text_files: z.boolean(),
    skip_text_pages: z.boolean(),
    strategy: atom,
  })
  .transform((options) => ({ ...options, output_folder: null }));
const bool = z.boolean();
const number = z.number();
const fields: Record<string, Record<string, z.ZodType>> = {
  layout: {
    show_secured_notice: bool,
    text_links: bool,
    pinned_tools: tools,
    scroll_speed: atom,
    invert_middle_drag: bool,
    animation_effects: atom,
    default_mode: atom,
    default_layout: atom,
    combine_view: atom,
    combine_zoom: number,
    organize_zoom: number,
  },
  behavior: {
    default_page_gaps: bool,
    full_screen_fill: bool,
    full_screen_escape_exits: bool,
    units: atom,
    always_default_view: bool,
    highlight_fields: bool,
    comments_panel_closed: bool,
    right_panel_closed: bool,
    default_zoom: atom,
    language: atom,
    fill_text_size: number,
    fill_text_color: color,
    show_page_edge_shadows: bool,
    show_rulers: bool,
    fill_text_border: number,
    fill_text_border_shape: atom,
    fill_text_border_color: color,
    ocr: recognition,
  },
  view: {
    ui_scale: number,
    date_format: z.string().regex(/^[a-z ./,:_-]{1,60}$/i),
    date_language: atom,
    author: z
      .string()
      .max(200)
      .regex(/^[^\p{Cc}]+$/u),
    hide_empty_highlight_hover: bool,
    comment_tool_pinned: bool,
  },
  comment: { comment_styles: styles, comment_font_sizes: fonts },
  dock: { rail_side: atom },
  hotbar: { tools },
};
type Profile = Record<string, Record<string, string>>;

// Read the writer's single-line subset only. Re-serialize validated values
// from scratch so that unrecognized sections cannot leak into a later load.
function readProfile(text: string, author?: string) {
  const profile: Profile = {};
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) {
      section = /^\[([a-z_]+)\]$/.exec(line)?.[1] ?? "";
      continue;
    }
    const entry = /^([a-z_]+) = (.+)$/.exec(line);
    if (!entry || !Object.hasOwn(fields, section)) continue;
    const [, name = "", raw = ""] = entry;
    const table = fields[section];
    if (!table || !Object.hasOwn(table, name)) continue;
    const schema = table[name];
    if (!schema || raw.length > 32768) continue;
    const embedded = section === "comment" || name === "ocr";
    try {
      const value: unknown =
        raw.startsWith("'") && raw.endsWith("'")
          ? raw.slice(1, -1)
          : JSON.parse(raw);
      const parsed = schema.safeParse(
        embedded && typeof value === "string" ? JSON.parse(value) : value,
      );
      if (
        !parsed.success ||
        (name === "author" &&
          (parsed.data === author || parsed.data === "Guest"))
      )
        continue;
      const encoded = JSON.stringify(parsed.data);
      const values = profile[section] ?? {};
      values[name] = embedded ? `'${encoded}'` : encoded;
      profile[section] = values;
    } catch {
      // Incompatible fields fall back to the engine's own defaults.
    }
  }
  return profile;
}
function encode(profile: Profile) {
  const lines = ["schema_version = 1"];
  for (const [group, items] of Object.entries(profile)) {
    lines.push("", `[${group}]`);
    for (const [field, value] of Object.entries(items))
      lines.push(`${field} = ${value}`);
  }
  return `${lines.join("\n")}\n`;
}

export class PdfPreferences {
  private profile: Profile;
  constructor(
    private readonly storage?: Storage,
    private readonly author?: string,
  ) {
    this.profile = readProfile(storage?.getItem(key) ?? "", author);
  }
  get language() {
    return this.profile.behavior?.language;
  }
  getItem(path: string) {
    return path === file && Object.keys(this.profile).length
      ? encode(this.profile)
      : null;
  }
  removeItem(path: string) {
    if (path !== file) return;
    this.profile = {};
    this.storage?.removeItem(key);
  }
  setItem(path: string, value: string) {
    if (path !== file) return;
    this.profile = readProfile(value, this.author);
    this.persist();
  }
  private persist() {
    const content = encode(this.profile);
    if (this.storage && content !== this.storage.getItem(key))
      this.storage.setItem(key, content);
  }
  // eframe flushes the full settings periodically. Keep exposed settings
  // after short interactions too, including sessions shorter than that cycle.
  observed(settings: unknown) {
    const current = observed.safeParse(settings);
    if (!current.success) return;
    const s = current.data;
    const changes = [
      ["behavior", "show_rulers", s.rulers],
      ["behavior", "show_page_edge_shadows", s.show_page_edge_shadows],
      ["view", "comment_tool_pinned", s.comment_tool_pinned],
      ["layout", "default_mode", s.default_mode],
      ["hotbar", "tools", s.hotbar?.tools],
      ["behavior", "language", s.language],
    ] as const;
    let changed = false;
    for (const [group, field, value] of changes) {
      if (value === undefined) continue;
      this.profile[group] ??= {};
      const previous = this.profile[group];
      const next = JSON.stringify(value);
      if (next === previous[field]) continue;
      previous[field] = next;
      changed = true;
    }
    if (changed) this.persist();
  }
}
const observed = z.object({
  rulers: bool.optional(),
  show_page_edge_shadows: bool.optional(),
  comment_tool_pinned: bool.optional(),
  default_mode: atom.optional(),
  hotbar: z.object({ tools }).optional(),
  language: atom.optional(),
});

declare global {
  var __pdfcraftSettings: PdfPreferences | undefined;
}
