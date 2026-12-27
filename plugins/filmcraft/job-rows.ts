import type { CraftJob, CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { notice } from "./links.ts";

export function jobRows(rows: readonly CraftJob[]) {
  return rows
    .filter((row) => row.task === "render" || row.task === "proxy")
    .map((row) => {
      const progress = row.status === "running" ? row.progress : undefined;
      const action =
        row.status === "ready"
          ? "save"
          : row.status === "running" || row.status === "pending"
            ? "cancel"
            : undefined;
      const proxy = row.task === "proxy";
      const state =
        progress !== undefined
          ? `${Math.floor(progress * 100)}%`
          : {
              pending: "Queued",
              ready: "Ready",
              saving: "Saving…",
              running: "Running",
              failed: "Failed",
            }[row.status];
      const ext = row.name.match(/\.(mp4|mov)$/i)?.[1]?.toUpperCase();
      return {
        id: row.id,
        proxy,
        title: (proxy ? "Proxy · " : "Render · ") + row.name,
        detail: [ext, state].filter(Boolean).join(" · "),
        progress,
        action,
      };
    });
}

const click = z.strictObject({
  id: z.uuid(),
  action: z.enum(["save", "cancel", "open"]),
  epoch: z.number(),
});
let serial = 0;
export function watchQueue(
  page: CraftPage,
  canvas: HTMLElement,
  path: string,
  current: () => boolean,
) {
  const host = window.workSystemCraft;
  if (!host?.observeJobs || !host.jobAction) return;
  const epoch = ++serial;
  let shown: ReturnType<typeof jobRows> = [];
  let alive = true;
  const receive = (event: Event) => {
    if (!alive || !current()) return;
    const data = (event as CustomEvent).detail;
    if (typeof data !== "string") return;
    let value: z.infer<typeof click>;
    try {
      value = click.parse(JSON.parse(data));
    } catch {
      return;
    }
    const { id, action } = value;
    if (
      value.epoch !== epoch ||
      !shown.some(
        (row) => row.id === id && (action === "open" || row.action === action),
      )
    )
      return;
    void host.jobAction?.(id, action).catch(() => {
      if (alive && current())
        notice("The job is unavailable. Check the Work System queue.");
    });
  };
  canvas.addEventListener("filmcraft:job-action", receive);
  const stop = host.observeJobs((rows) => {
    if (!alive || !current()) return;
    shown = jobRows(rows);
    void page
      .request("ui.timeline.jobs", { path, epoch, rows: shown })
      .catch(() => {
        shown = [];
      });
  });
  return () => {
    alive = false;
    stop();
    canvas.removeEventListener("filmcraft:job-action", receive);
    void page
      .request("ui.timeline.jobs", { epoch: ++serial, rows: [] })
      .catch(() => {});
  };
}
