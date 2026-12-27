import { z } from "zod";
import type { HostConnection } from "./host.ts";
import type { CraftJob } from "./types.ts";

const response = z.strictObject({
  jobs: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string().min(1).max(255),
      task: z.string().min(1).max(64),
      status: z.enum(["pending", "running", "saving", "ready", "failed"]),
      progress: z.number().min(0).max(1).optional(),
    }),
  ),
});

// The host sends invalidations only. Coalesce frame updates into at most one
// outstanding read and discard a late reply after a document switch.
export function watchJobs(
  host: HostConnection,
  changes: EventTarget,
  live: () => boolean,
  signal: AbortSignal,
  show: (jobs: readonly CraftJob[]) => void,
) {
  const subscription = new AbortController();
  const active = AbortSignal.any([subscription.signal, signal]);
  let busy = false,
    again = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = async () => {
    if (active.aborted) return;
    if (!live() || document.hidden) {
      show([]);
      return;
    }
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const data = response.parse(
        await host.request("work-system/jobs/list", {}, active),
      );
      if (!active.aborted) show(live() && !document.hidden ? data.jobs : []);
    } catch {
      if (!active.aborted) show([]);
    } finally {
      busy = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  function schedule() {
    if (timer !== undefined || active.aborted) return;
    timer = setTimeout(() => {
      timer = undefined;
      void refresh();
    }, 180);
  }
  changes.addEventListener("change", schedule, { signal: active });
  window.addEventListener("focus", schedule, { signal: active });
  document.addEventListener("visibilitychange", schedule, { signal: active });
  active.addEventListener("abort", () => clearTimeout(timer), { once: true });
  void refresh();
  return () => subscription.abort();
}
