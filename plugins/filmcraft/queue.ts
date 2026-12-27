import type {
  BackgroundKind,
  CraftPage,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import type { FileAction } from "../craft-kit/menu.ts";
import { jobFormat, jobScale, parseJob } from "./background.ts";
import {
  digest,
  type MediaLinks,
  notice,
  projectItems,
  projectMember,
  references,
} from "./links.ts";
import { importingMedia } from "./media.ts";
import { orderedAvc } from "./render.ts";

export type BoundCut = {
  name: string;
  path: string;
  snapshot: string;
  links: MediaLinks;
};
type Current = () => BoundCut | undefined;
const id = z.number().int().positive();
const status = z.array(
  z.object({ item: id, status: z.string(), path: z.string().nullable() }),
);
const project = z.object({
  path: z.string().nullable(),
  revision: z.number(),
  dirty: z.boolean(),
  activeSequence: id.nullable(),
  root: z.unknown(),
});
type Choice = { item: number; label: string; name: string; path: string };
type Setup = {
  task: BackgroundKind;
  format: z.infer<typeof jobFormat>;
  scale: z.infer<typeof jobScale>;
  item: number;
  path: string;
  output: string;
};
const changed =
  "The project changed. Reopen the job settings to use the latest edit.";
function ready(source: BoundCut | undefined): source is BoundCut {
  return (
    !!source &&
    !importingMedia() &&
    document.getElementById("filmcraft_canvas")?.dataset.readOnly !== "true"
  );
}

export function outputName(
  name: string,
  format: Setup["format"],
  task: BackgroundKind,
) {
  const stem =
    name
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\.[^.]*$/, "")
      .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "")
      .trim() || "Video";
  return (
    Array.from(stem).slice(0, 56).join("") +
    (task === "proxy" ? " proxy." : " render.") +
    format
  );
}

export function jobName(stem: string, format: Setup["format"]) {
  const leaf = stem.trim();
  const full = `${leaf}.${format}`;
  if (
    !leaf ||
    leaf === "." ||
    leaf === ".." ||
    /[/\\\p{Cc}\u202a-\u202e\u2066-\u2069]/gu.test(leaf) ||
    new TextEncoder().encode(full).byteLength > 255
  )
    throw new Error("Enter a valid output file name without a folder path.");
  return full;
}

async function choices(
  page: CraftPage,
  source: BoundCut,
  task: BackgroundKind,
) {
  const info = project.parse(await page.docInspect());
  if (source.path !== info.path) throw new Error(changed);
  const items = projectItems(info.root);
  if (task === "render") {
    const sequence = items.find((i) => i.item === info.activeSequence);
    if (!sequence) throw new Error("Open a sequence before queuing a render.");
    return {
      items: [
        {
          item: sequence.item,
          label: sequence.name,
          name: source.name,
          path: "",
        },
      ],
      selected: sequence.item,
    };
  }
  const rows = status.parse(await page.execute("media.status", {}));
  const movies: Choice[] = [];
  for (const entry of items) {
    if (entry.type !== "Movie") continue;
    const row = rows.find((r) => r.item === entry.item);
    if (row?.status !== "online" || !row.path) continue;
    const path = source.links.linkedPath(row.path);
    if (path)
      movies.push({
        item: entry.item,
        label: `${entry.name} · ${path}`,
        name: path,
        path,
      });
  }
  if (!movies.length)
    throw new Error(
      "Use Import or Relink media to choose an original project video first.",
    );
  const state = z
    .object({ project_selection: z.array(id) })
    .parse(await page.execute("state.inspect", {}));
  return {
    items: movies,
    selected: state.project_selection.find((selected) =>
      movies.some((c) => c.item === selected),
    ),
  };
}

export async function prepareJob(
  page: CraftPage,
  source: BoundCut,
  setup: Setup,
  valid: () => boolean,
  progress: (message: string) => void,
) {
  const host = window.workSystemCraft;
  if (!host?.resourceUri || host.resourceUri !== source.links.uri || !valid())
    throw new Error(changed);
  if (/\.(prproj|fcpxml|otio)$/i.test(source.name))
    throw Error(
      "Background jobs require a Video project with linked originals.",
    );
  progress("Saving the project…");
  if (!(await host.flush()))
    throw new Error(
      "Save the project and resolve any conflicts before starting a job.",
    );
  const expected = project.parse(await page.docInspect());
  const { task, item, format, scale } = setup;
  const check = async () => {
    const now = project.parse(await page.docInspect());
    if (
      !valid() ||
      host.resourceUri !== source.links.uri ||
      now.dirty ||
      now.path !== source.path ||
      now.revision !== expected.revision ||
      (task === "render" && now.activeSequence !== item)
    )
      throw new Error(changed);
  };
  await check();
  const file = await host.projectFile(projectMember(host.resourceUri));
  if ((await digest(file)) !== source.snapshot) throw new Error(changed);
  const saved = references(JSON.parse(await file.text()));
  if (
    saved.some(
      (ref) =>
        ref.path.normalize("NFC").toLowerCase() ===
        setup.output.normalize("NFC").toLowerCase(),
    )
  )
    throw new Error(
      "That name belongs to linked media. Choose a different output name.",
    );
  const refs = saved.filter((ref) => ref.role === "media");
  const online = status.parse(await page.execute("media.status", {}));
  const asset = async (ref: (typeof refs)[number]) => {
    const row = online.find((row) => String(row.item) === ref.item);
    if (!row?.path || row.status !== "online")
      throw new Error("Reconnect the missing originals before queuing a job.");
    const extension = /\.([a-z0-9]{1,12})$/i.exec(ref.path)?.[1];
    if (!extension)
      throw new Error("Choose a source file with a media extension.");
    const original = await source.links
      .original(row.path, ref.path)
      .catch(() => {
        throw new Error(
          "An original changed or is unavailable. Reopen the project and check Relink media.",
        );
      });
    // Deliberately strip File metadata. No host URI, cached grant or token
    // is needed in the isolated frame.
    return { item: row.item, extension, bytes: original.slice() };
  };
  if (task === "proxy") {
    const ref = refs.find((r) => r.item === String(item));
    if (
      !ref ||
      ref.path !== setup.path ||
      !projectItems(expected.root).some(
        (e) => e.item === item && e.type === "Movie",
      )
    )
      throw new Error(changed);
    progress("Reading the original video…");
    const original = await asset(ref);
    await check();
    return parseJob(task, { source: original, format, scale });
  }
  // All source items must have a grant, including the sources of nested cuts.
  // Proxies never travel with a render.
  const seen = new Set<string>();
  const assets = [];
  for (const [i, ref] of refs.entries()) {
    if (seen.has(ref.path)) continue;
    if (!valid()) throw new Error(changed);
    progress(`Reading source ${i + 1} of ${refs.length}…`);
    assets.push(await asset(ref));
    seen.add(ref.path);
  }
  await check();
  return parseJob(task, {
    sequence: item,
    project: file.slice(),
    assets,
    format,
    scale,
  });
}

function button(label: string) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  return el;
}
function select(
  panel: HTMLElement,
  label: string,
  entries: [string, string][],
  initial?: string,
) {
  const field = document.createElement("label");
  field.append(label);
  const el = document.createElement("select");
  for (const [value, text] of entries) el.add(new Option(text, value));
  if (initial && entries.some(([v]) => v === initial)) el.value = initial;
  field.append(el);
  panel.append(field);
  return el;
}

export function queueActions(page: CraftPage, current: Current): FileAction[] {
  const host = window.workSystemCraft;
  if (!host?.background) return [];
  const panel = document.createElement("dialog");
  panel.id = "filmcraft-job";
  panel.setAttribute("aria-labelledby", "filmcraft-job-title");
  document.body.append(panel);
  let submitting = false;
  let preparing = false;
  panel.addEventListener("cancel", (event) => {
    if (submitting) event.preventDefault();
  });
  panel.addEventListener("keydown", (e) => e.stopPropagation());
  return (["proxy", "render"] as const).map(
    (task): FileAction => ({
      id: task === "render" ? "background-render" : "create-proxy",
      label: task === "render" ? "Background render" : "Create proxy",
      placement: "toolbar",
      icon: task === "render" ? "filePlay" : "shrink",
      run: async () => {
        const source = current();
        if (preparing || submitting || panel.open) return;
        if (!ready(source))
          return notice("Wait for the current export or import to finish.");
        preparing = true;
        try {
          const [list, canEncode] = await Promise.all([
            choices(page, source, task),
            orderedAvc(),
          ]);
          if (current() !== source || !ready(source) || panel.open) return;
          panel.replaceChildren();
          const title = document.createElement("h2");
          title.id = "filmcraft-job-title";
          title.textContent =
            task === "proxy" ? "Create proxy" : "Background render";
          panel.append(title);
          const target = select(
            panel,
            task === "proxy" ? "Original video" : "Active sequence",
            list.items.map((c) => [String(c.item), c.label]),
            String(list.selected),
          );
          target.disabled = task === "render";
          const pref = `filmcraft-${task}`;
          const format = select(
            panel,
            "Format",
            canEncode
              ? [
                  ["mp4", "MP4 · H.264 and AAC"],
                  ["mov", "MOV · Motion JPEG and PCM"],
                ]
              : [["mov", "MOV · Motion JPEG and PCM"]],
            canEncode
              ? (host.preferences.getItem(`${pref}-format`) ?? "mp4")
              : "mov",
          );
          const sizes: [string, string][] = [
            ["0.5", "Half"],
            ["0.25", "Quarter"],
          ];
          if (task === "render") sizes.unshift(["1", "Full"]);
          const scale = select(
            panel,
            "Frame size",
            sizes,
            host.preferences.getItem(`${pref}-scale`) ?? undefined,
          );
          const output = document.createElement("label");
          const input = document.createElement("input");
          input.type = "text";
          input.autocomplete = "off";
          input.maxLength = 251;
          input.setAttribute("aria-label", "Output name");
          const suffix = document.createElement("span");
          suffix.setAttribute("aria-hidden", "true");
          const filename = document.createElement("span");
          filename.append(input, suffix);
          output.append("Output name", filename);
          const detail = document.createElement("p");
          detail.textContent =
            task === "proxy"
              ? "The proxy uses the whole original. Once queued, you can close this tab. Attach the result with Clip → Proxy → Attach Proxies."
              : "Work System renders the saved sequence from original media. You can close the tab once the job is queued.";
          if (!canEncode)
            detail.textContent +=
              " MOV is selected because this browser couldn’t verify H.264 frame order.";
          const status = document.createElement("output");
          const actions = document.createElement("div");
          const cancel = button("Cancel");
          const start = button(
            task === "proxy" ? "Queue proxy" : "Queue render",
          );
          actions.append(cancel, start);
          panel.append(output, detail, status, actions);
          const selected = () => list.items[target.selectedIndex];
          const suggest = () => {
            const value = outputName(
              selected()?.name ?? source.name,
              jobFormat.parse(format.value),
              task,
            );
            input.value = value.slice(0, value.lastIndexOf("."));
          };
          target.onchange = suggest;
          format.onchange = () => {
            suffix.textContent = `.${format.value}`;
          };
          suggest();
          suffix.textContent = `.${format.value}`;
          cancel.onclick = () => panel.close();
          start.onclick = async () => {
            const choice = selected();
            if (!choice || submitting) return;
            submitting = true;
            delete status.dataset.error;
            for (const el of [start, cancel, format, scale, target, input])
              el.disabled = true;
            const valid = () =>
              panel.open && current() === source && ready(source);
            try {
              const setup = {
                task,
                item: choice.item,
                path: choice.path,
                output: jobName(input.value, jobFormat.parse(format.value)),
                scale: jobScale.parse(Number(scale.value)),
                format: jobFormat.parse(format.value),
              };
              const payload = await prepareJob(
                page,
                source,
                setup,
                valid,
                (message) => {
                  status.textContent = message;
                },
              );
              if (!valid()) throw new Error(changed);
              status.textContent = "Waiting for Work System…";
              const accepted = await host.background(
                setup.output,
                task,
                payload,
              );
              if (accepted) {
                host.preferences.setItem(`${pref}-scale`, scale.value);
                host.preferences.setItem(`${pref}-format`, format.value);
                notice(
                  task === "proxy"
                    ? "Proxy queued in Work System."
                    : "Render queued in Work System.",
                );
              }
              panel.close();
            } catch (error) {
              status.dataset.error = "";
              status.textContent =
                error instanceof Error
                  ? error.message
                  : "Couldn’t prepare the job.";
              status.scrollIntoView({ block: "nearest" });
            } finally {
              submitting = false;
              for (const el of [start, cancel, format, scale, input])
                el.disabled = false;
              target.disabled = task === "render";
            }
          };
          panel.showModal();
        } catch (e) {
          if (current() === source)
            notice(
              e instanceof Error ? e.message : "Couldn’t read the project.",
            );
        } finally {
          preparing = false;
        }
      },
    }),
  );
}
