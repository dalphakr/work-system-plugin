import { z } from "zod";
import formatPolicy from "../../formats/project-export.json" with {
  type: "json",
};
import { fromBase64 } from "./bytes.ts";
import type { HostConnection } from "./host.ts";
import { watchJobs } from "./jobs.ts";
import type { CraftWorkspace } from "./types.ts";

const snapshot = z.object({ values: z.record(z.string(), z.string()) });
const resource = z.object({
  contents: z.array(
    z.object({
      uri: z.string(),
      blob: z.string().optional(),
      text: z.string().optional(),
      mimeType: z.string().optional(),
    }),
  ),
});
const ok = z.object({ accepted: z.boolean() });

export function preferenceStore(
  initial: Record<string, string>,
  change: (key: string | null, value: string | null) => void,
): Storage {
  const state = new Map(Object.entries(initial));
  return {
    get length() {
      return state.size;
    },
    key(index: number) {
      return [...state.keys()][index] ?? null;
    },
    getItem(key: string) {
      return state.get(String(key)) ?? null;
    },
    setItem(key: string, value: string) {
      const k = String(key);
      const v = String(value);
      if (state.get(k) === v) return;
      state.set(k, v);
      change(k, v);
    },
    removeItem(key: string) {
      const k = String(key);
      if (state.delete(k)) change(k, null);
    },
    clear() {
      if (state.size) {
        state.clear();
        change(null, null);
      }
    },
  };
}

export function outputName(name: string) {
  const leaf = name.split(/[\\/]/).pop()?.trim();
  if (!leaf || leaf === "." || leaf === ".." || /[\p{Cc}]/u.test(leaf))
    throw new Error("Choose a valid file name.");
  return leaf;
}

export async function attachWorkspace(
  host: HostConnection,
  options: {
    print?: boolean;
    background?: boolean;
    jobChanges?: EventTarget;
    jobsEnabled?: () => boolean;
    uri: () => string | undefined;
    preview: boolean;
    project: boolean;
    notice: (message: string) => void;
    markSeparateDirty?: () => boolean;
    flush: () => Promise<boolean>;
    signal: AbortSignal;
  },
): Promise<CraftWorkspace> {
  const { notice, signal } = options;
  const usable = () =>
    options.project && !options.preview && !!options.uri() && !signal.aborted;
  const settings = async () => {
    if (!usable()) return {};
    try {
      return snapshot.parse(
        await host.request("work-system/storage/read", {
          scope: "preferences",
        }),
      ).values;
    } catch {
      return {};
    }
  };
  const preferences = preferenceStore(await settings(), (key, value) => {
    if (!usable()) return;
    void host
      .request("work-system/storage/write", {
        scope: "preferences",
        key,
        value,
      })
      .catch(() => notice("Couldn’t save this preference on this device."));
  });
  const output = async (
    name: string,
    data: Blob | ArrayBuffer | Uint8Array,
  ) => {
    if (!usable()) {
      notice("Open the project file to export a copy.");
      return false;
    }
    try {
      const bytes = data instanceof Uint8Array ? data.slice().buffer : data;
      const file = new File([bytes], outputName(name), {
        type: data instanceof Blob ? data.type : "application/octet-stream",
      });
      const result = ok.parse(
        await host.request(
          "work-system/files/export",
          { file, formatPolicy },
          signal,
        ),
      );
      return result.accepted;
    } catch (e) {
      if (!signal.aborted)
        notice(e instanceof Error ? e.message : "Couldn’t export this file.");
      return false;
    }
  };
  let next = Promise.resolve(false);
  const api: CraftWorkspace = {
    preferences,
    notice,
    get resourceUri() {
      return options.uri();
    },
    exportFile(name, bytes) {
      // An engine may export several pages in one action. Show one dialog at a time.
      next = next.then(
        () => output(name, bytes),
        () => output(name, bytes),
      );
      return next;
    },
    markSeparateDirty() {
      return usable() && options.markSeparateDirty?.() === true;
    },
    async flush() {
      return usable() && (await options.flush());
    },
    async printPdf(name, bytes) {
      if (!usable()) return false;
      if (!options.print) {
        notice("Printing needs a newer version of Work System.");
        return false;
      }
      const data = bytes instanceof Uint8Array ? bytes.slice().buffer : bytes;
      const first = new Uint8Array(
        data instanceof Blob ? await data.slice(0, 1).arrayBuffer() : data,
      )[0];
      const type =
        first === 0x89
          ? "image/png"
          : first === 0xff
            ? "image/jpeg"
            : "application/pdf";
      const file = new File([data], outputName(name), { type });
      return ok.parse(
        await host.request("work-system/files/print", { file }, signal),
      ).accepted;
    },
    observeJobs(show) {
      const uri = options.uri();
      if (!options.jobChanges || !usable() || !options.jobsEnabled?.())
        return () => {};
      return watchJobs(
        host,
        options.jobChanges,
        () => usable() && options.uri() === uri && !!options.jobsEnabled?.(),
        signal,
        show,
      );
    },
    async jobAction(id, action) {
      if (!usable() || !options.jobsEnabled?.()) return false;
      return ok.parse(
        await host.request("work-system/jobs/action", { id, action }, signal),
      ).accepted;
    },
    async background(name, task, payload) {
      if (!usable()) return false;
      if (!options.background) {
        notice("Background jobs need a newer version of Work System.");
        return false;
      }
      return ok.parse(
        await host.request(
          "work-system/jobs/start",
          {
            name: outputName(name),
            task,
            label: task === "proxy" ? "Create proxy" : "Render video",
            payload,
          },
          signal,
        ),
      ).accepted;
    },
    async remember(key, value) {
      if (!usable()) return;
      await host.request("work-system/storage/write", {
        scope: "document",
        key,
        value: value == null ? null : JSON.stringify(value),
      });
    },
    async recall<T>(key: string): Promise<T | null> {
      if (!usable()) return null;
      try {
        const { values } = snapshot.parse(
          await host.request("work-system/storage/read", {
            scope: "document",
            key,
          }),
        );
        const value = Object.hasOwn(values, key) ? values[key] : null;
        return value ? (JSON.parse(value) as T) : null;
      } catch {
        return null;
      }
    },
    async projectFile(uri) {
      const root = options.uri();
      if (
        !usable() ||
        !root ||
        !uri.startsWith("ws-file://") ||
        new URL(uri).host !== new URL(root).host
      )
        throw new Error("Choose a file in the same project.");
      const result = resource.parse(
        await host.request("resources/read", { uri }, signal),
      );
      const item = result.contents.find((c) => c.uri === uri);
      if (!item || (item.text === undefined && item.blob === undefined))
        throw new Error("The selected file is unavailable.");
      return new File(
        [item.blob !== undefined ? fromBase64(item.blob) : (item.text ?? "")],
        outputName(decodeURIComponent(new URL(uri).pathname)),
        { type: item.mimeType ?? "" },
      );
    },
  };
  window.workSystemCraft = api;
  // Some engines use a synthetic anchor rather than a save event. Fetch the
  // local blob before the engine revokes the URL. Never fetch a network URL.
  document.addEventListener(
    "click",
    (event) => {
      const a =
        event.target instanceof Element
          ? event.target.closest("a[download]")
          : null;
      if (
        !(a instanceof HTMLAnchorElement) ||
        event.defaultPrevented ||
        !(a.href.startsWith("blob:") || a.href.startsWith("data:"))
      )
        return;
      event.preventDefault();
      if (!usable()) return;
      void fetch(a.href, { signal })
        .then((r) => r.blob())
        .then((blob) => api.exportFile(a.download, blob))
        .catch(() => notice("Couldn’t read the export. Try again."));
    },
    { capture: true, signal },
  );
  return api;
}
