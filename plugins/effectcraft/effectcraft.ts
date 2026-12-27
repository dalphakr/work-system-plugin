import type {
  CraftAdapter,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { anchor } from "./comments.ts";
import { formats, importCommand } from "./formats.ts";
import { renderFrame } from "./outputs.ts";
import {
  assertLinkedPath,
  bindHost,
  canSaveOpened,
  matchesLinkedFile,
  monitor,
  observe,
  openProject,
  protectionReason,
  readyActions,
  saveProject,
  setReadOnly,
  updateComments,
} from "./project.ts";

export { formats };

const id = z.number().int().nonnegative();
const item = z.object({
  id,
  name: z.string(),
  type: z.string(),
  missing: z.boolean(),
  layers: id.optional(),
});
const summary = z.object({
  path: z.string().nullable(),
  activeComp: id.nullable(),
  selectedLayers: z.array(id),
  time: z.number(),
  bitDepth: z.string(),
  items: z.array(item),
});
const layer = z.object({
  id,
  name: z.string(),
  type: z.string(),
  in: z.number(),
  out: z.number(),
  blendMode: z.string(),
});
const composition = z.object({
  id,
  name: z.string(),
  width: id,
  height: id,
  frameRate: z.number(),
  duration: z.number(),
  workArea: z.tuple([z.number(), z.number()]),
  layers: z.array(layer),
});
const ui = z.object({ dialog: z.unknown(), keyboardFocus: z.unknown() });
const commands = z.array(
  z.object({ id: z.string(), shortcut: z.string().nullish() }),
);
const fileKeys = new Set([
  "file.open",
  "file.newProject",
  "file.save",
  "file.saveAs",
  "file.incrementAndSave",
  "file.close",
  "file.closeProject",
  "file.openRecent",
]);
const project = async (page: CraftPage) => {
  const doc = summary.parse(await page.docInspect());
  assertLinkedPath(doc.path);
  return doc;
};
const info = async (page: CraftPage, comp: number) =>
  composition.parse(await page.execute("comp.info", { comp }));
const clip = (value: string, n = 90) =>
  value.length <= n
    ? value
    : `${value.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;

function exists(
  comp: z.output<typeof composition>,
  point: z.output<typeof anchor>,
) {
  return (
    point.comp === comp.id &&
    point.time <= comp.duration &&
    point.layers.every((id) => comp.layers.some((l) => l.id === id))
  );
}

// Composition panels adapt in Rust. Resizing never discards a dock layout.
export function previewTimes(duration: number, fps: number) {
  if (duration <= 0 || fps <= 0 || duration * fps < 6) return [];
  const last = Math.max(0, Math.ceil(duration * fps) - 1);
  return Array.from({ length: 6 }, (_, i) => Math.round((last * i) / 5) / fps);
}

export const effectcraft: CraftAdapter = {
  id: "effectcraft",
  title: "Motion",
  formats,
  emptyTitle: "No Motion projects yet",
  query: () => "?empty&lang=en&storage=memory&noworkers&nosw",
  async ready(page, { preview }) {
    await page.request("ui.set", {
      home: false,
      menuBar: false,
      workspace: "Default",
    });
    readyActions(page, preview);
    if (!preview) monitor(page);
  },
  async theme(page, theme) {
    await page.request("ui.set", { theme });
  },
  bindHost,
  open: openProject,
  save: saveProject,
  async preview({ name, bytes, engine, signal }) {
    signal.throwIfAborted();
    const ext = name.split(".").pop()?.toLowerCase();
    if (!ext || !Object.hasOwn(formats, ext) || !bytes.length)
      throw Error("Motion preview unavailable.");
    if (
      ext === "png" &&
      [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)
    )
      return bytes;
    if (
      (ext === "jpg" || ext === "jpeg") &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255
    )
      return bytes;
    if (
      ext === "pdf" &&
      new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-"
    )
      return bytes;
    const page = await engine();
    signal.throwIfAborted();
    const doc = await project(page);
    if (doc.path !== (importCommand(name) ? null : `/${name}`))
      throw Error("The linked project changed.");
    const id =
      doc.activeComp ?? doc.items.find((i) => i.type === "Composition")?.id;
    if (
      id === undefined ||
      !doc.items.some((i) => i.type === "Composition" && i.id === id)
    )
      throw Error("No composition to preview.");
    const comp = await info(page, id);
    signal.throwIfAborted();
    if (comp.id !== id) throw Error("The composition changed.");
    const offline = doc.items.some((i) => i.missing);
    function summaryOnly() {
      const body = document.createElement("article");
      body.className = "p-4 text-sm break-words";
      const title = document.createElement("h2");
      title.className = "font-medium";
      title.textContent = comp.name;
      const details = document.createElement("p");
      details.textContent = `${comp.duration.toFixed(3)} s · ${comp.width} × ${comp.height} · ${comp.frameRate} fps`;
      const reason = document.createElement("p");
      reason.textContent = comp.layers.length
        ? "Media offline."
        : "This composition has no layers.";
      body.append(title, details, reason);
      for (const layer of comp.layers.slice(0, 4)) {
        const row = document.createElement("p");
        row.textContent = `${layer.name} · ${layer.type}`;
        body.append(row);
      }
      return body;
    }
    if (!comp.layers.length) return summaryOnly();
    const time =
      doc.activeComp === id && doc.time >= 0 && doc.time < comp.duration
        ? doc.time
        : 0;
    const frames = previewTimes(comp.duration, comp.frameRate);
    const root = document.createElement("div");
    root.className = "ec-preview";
    root.style.setProperty("--ec-aspect", String(comp.width / comp.height));
    const main = document.createElement("div");
    const duration = document.createElement("span");
    const seconds = Math.ceil(comp.duration);
    duration.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    const picture = async (parent: HTMLElement, at: number, side: number) => {
      signal.throwIfAborted();
      const data = await renderFrame(page, id, at, side);
      signal.throwIfAborted();
      const img = document.createElement("img");
      const url = URL.createObjectURL(new Blob([data], { type: "image/png" }));
      signal.addEventListener("abort", () => URL.revokeObjectURL(url), {
        once: true,
      });
      img.src = url;
      img.alt = `${comp.name} · ${at.toFixed(3)} s`;
      img.draggable = false;
      await img.decode();
      signal.throwIfAborted();
      parent.append(img);
    };
    try {
      await picture(main, time, 1600);
    } catch (error) {
      signal.throwIfAborted();
      if (offline) return summaryOnly();
      throw error;
    }
    if (offline)
      duration.textContent = `Media offline · ${duration.textContent}`;
    main.append(duration);
    root.append(main);
    if (
      frames.length &&
      !offline &&
      window.innerWidth > 760 &&
      window.innerWidth - (window.innerHeight * comp.width) / comp.height > 120
    ) {
      const strip = document.createElement("div");
      strip.className = "ec-frames";
      try {
        for (const at of frames) await picture(strip, at, 360);
        root.append(strip);
      } catch {
        signal.throwIfAborted();
        // One failed secondary frame does not erase the main frame.
      }
    }
    return root;
  },
  async print(page, name) {
    const { activeComp, time, path } = await project(page);
    if (path !== null && path !== `/${name}` && !matchesLinkedFile(name, path))
      throw Error("Return to the linked project before printing.");
    if (activeComp === null)
      throw Error("Open a composition to print a frame.");
    return renderFrame(page, activeComp, time);
  },
  readOnly: setReadOnly,
  canSaveOpened,
  async encode() {
    throw Error("Only the source project format can be saved.");
  },
  async inspect(page) {
    const [doc, screen] = await Promise.all([observe(page), page.uiInspect()]);
    const state = ui.parse(screen);
    return {
      token: doc.token,
      undo: doc.undo,
      busy:
        doc.pointerDown || state.dialog != null || state.keyboardFocus != null,
    };
  },
  async holdsSave() {
    return false;
  },
  async undo(page) {
    await page.execute("edit.undo");
  },
  async redo(page) {
    await page.execute("edit.redo");
  },
  async fileShortcuts(page) {
    return commands
      .parse(await page.commands())
      .flatMap((c) => (fileKeys.has(c.id) && c.shortcut ? [c.shortcut] : []));
  },
  editsOnKey(event) {
    const key = event.key;
    if (event.isComposing) return true;
    if (event.metaKey || event.ctrlKey)
      return !["c", "a", "f", "ArrowRight", "ArrowLeft"].includes(key);
    return ![
      "Control",
      "Meta",
      "Shift",
      "Alt",
      "Escape",
      "Tab",
      "PageUp",
      "PageDown",
      "Home",
      "End",
      " ",
      "j",
      "k",
      "i",
      "o",
      "/",
    ].includes(key);
  },
  comments: updateComments,
  async selection(page) {
    const doc = await project(page);
    if (doc.activeComp === null) return null;
    const comp = await info(page, doc.activeComp);
    const data = {
      comp: comp.id,
      time: doc.time,
      layers: doc.selectedLayers.slice(0, 128),
    };
    if (!exists(comp, data)) return null;
    const first = comp.layers.find((l) => l.id === data.layers[0]);
    const more = data.layers.length > 1 ? ` +${data.layers.length - 1}` : "";
    return {
      data,
      label: clip(
        `${clip(comp.name, 78)} · ${doc.time.toFixed(3)} s${first ? ` · ${clip(first.name, 78)}${more}` : ""}`,
        196,
      ),
    };
  },
  async reveal(page, data) {
    const place = anchor.safeParse(data);
    if (!place.success) return;
    const { comp, time, layers } = place.data;
    if (
      !(await project(page)).items.some(
        (i) => i.id === comp && i.type === "Composition",
      )
    )
      return;
    if (!exists(await info(page, comp), place.data)) return;
    await page.execute("comp.open", { comp });
    await page.execute("time.set", { time });
    await page.execute("layer.select", { layers });
  },
  async missing(page, places) {
    const doc = await project(page);
    const ids = new Set(
      doc.items.filter((i) => i.type === "Composition").map((i) => i.id),
    );
    const cache = new Map<number, ReturnType<typeof info>>();
    return Promise.all(
      places.map(async (data) => {
        const target = anchor.safeParse(data);
        if (!target.success || !ids.has(target.data.comp)) return true;
        const key = target.data.comp;
        const comp = cache.get(key) ?? info(page, key);
        cache.set(key, comp);
        return !exists(await comp, target.data);
      }),
    );
  },
  async context(page, name) {
    const doc = await project(page);
    const items = doc.items.filter((i) => i.type === "Composition");
    const active =
      doc.activeComp === null ? null : await info(page, doc.activeComp);
    const missing = doc.items.filter((i) => i.missing);
    const selected = new Set(doc.selectedLayers);
    const layers = active?.layers ?? [];
    const chosen = layers.filter((l) => selected.has(l.id));
    const shown = [
      ...chosen,
      ...layers.filter((l) => !selected.has(l.id)),
    ].slice(0, 16);
    const lines = [
      `${clip(name, 180)} in Motion · ${doc.bitDepth} · ${items.length} compositions`,
    ];
    const reason = protectionReason();
    if (reason) lines.push(`Read-only. ${clip(reason, 240)}`);
    if (active) {
      lines.push(
        `${clip(active.name)} · ${active.width} × ${active.height} · ${active.frameRate} fps · ${doc.time.toFixed(3)} of ${active.duration} s`,
      );
      if (chosen.length)
        lines.push(
          `Selected layers include ${chosen
            .slice(0, 6)
            .map((l) => clip(l.name))
            .join(", ")}.`,
        );
    }
    if (missing.length)
      lines.push(`${missing.length} items have missing footage.`);
    return {
      text: lines.join("\n"),
      structured: {
        file: clip(name, 180),
        bitDepth: doc.bitDepth,
        time: doc.time,
        compositionCount: items.length,
        compositions: items.slice(0, 12).map((i) => ({
          id: i.id,
          name: clip(i.name),
          layers: i.layers ?? 0,
        })),
        active: active
          ? {
              id: active.id,
              name: clip(active.name),
              width: active.width,
              height: active.height,
              frameRate: active.frameRate,
              duration: active.duration,
              workArea: active.workArea,
            }
          : null,
        layerCount: layers.length,
        selectionCount: chosen.length,
        layers: shown.map((l) => ({
          ...l,
          name: clip(l.name),
          selected: selected.has(l.id),
        })),
        missingCount: missing.length,
        missingFootage: missing.slice(0, 8).map((i) => clip(i.name)),
      },
    };
  },
};
