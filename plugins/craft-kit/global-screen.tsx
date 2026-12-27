import {
  type PluginFilesQueryResult,
  PluginFilesScreen,
  type PluginListFile,
} from "@work-system/ui/screens/plugin/plugin-files-screen";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { fileContextMenu, loadFiles, openFile } from "./global-resource.ts";
import { connectHost, type HostConnection } from "./host.ts";
import type { CraftAdapter } from "./types.ts";

type CraftGlobal = {
  title: string;
  /** Extensions (lowercase, without the dot) the File screen opens. */
  extensions: readonly string[];
  folders: Set<string>;
  emptyTitle: string;
};

const theme = z.enum(["light", "dark"]).optional();
const initialized = z.object({
  hostContext: z.object({ theme }).optional(),
});
const contextChange = z.object({ theme });

function applyTheme(value?: "light" | "dark") {
  if (value)
    document.documentElement.classList.toggle("dark", value === "dark");
}

function Global({ app }: { app: CraftGlobal }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<
    Partial<Record<string, PluginFilesQueryResult>>
  >({});
  const connection = useRef<HostConnection>(undefined);

  useEffect(() => {
    const requests = new Map<string, AbortController>();
    let closed = false;
    let ready = false;

    function retire() {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
      setResults({});
    }
    function failed(extension: string): PluginFilesQueryResult {
      return {
        extension,
        sources: [],
        state: "error",
        onRetry: () => load(extension),
      };
    }
    function listed(
      extension: string,
      items: readonly PluginListFile[],
      signal: AbortSignal,
    ): PluginFilesQueryResult {
      const projects = new Map(
        items.map(({ projectId, source }) => [
          projectId,
          { projectId, source, signal },
        ]),
      );
      return {
        extension,
        items,
        sources: [...projects.values()],
        state: "ready",
      };
    }
    function load(extension: string) {
      if (closed) return;
      if (!ready) {
        void initialize();
        return;
      }
      requests.get(extension)?.abort();
      const controller = new AbortController();
      requests.set(extension, controller);
      const { signal } = controller;
      setResults((previous) => {
        const item = previous[extension];
        return item?.state === "error"
          ? { ...previous, [extension]: { ...item, retrying: true } }
          : previous;
      });
      void loadFiles(host, extension, signal, app.folders.has(extension)).then(
        (items) => {
          if (!signal.aborted)
            setResults((values) => ({
              ...values,
              [extension]: listed(extension, items, signal),
            }));
        },
        () => {
          if (!signal.aborted)
            setResults((values) => ({
              ...values,
              [extension]: failed(extension),
            }));
        },
      );
    }
    function refresh() {
      retire();
      for (const extension of app.extensions) load(extension);
    }
    const host = connectHost((method, params) => {
      switch (method) {
        case "ping":
        case "ui/notifications/tool-input":
          return {};
        case "ui/resource-teardown":
          closed = true;
          retire();
          return {};
        case "ui/notifications/host-context-changed":
          applyTheme(contextChange.safeParse(params).data?.theme);
          if (!closed) refresh();
          return {};
        case "work-system/notifications/query-invalidated":
          if (!closed) refresh();
          return {};
      }
    });
    connection.current = host;
    let initializing = false;
    async function initialize() {
      if (closed || initializing) return;
      initializing = true;
      try {
        const result = initialized.parse(
          await host.request("ui/initialize", {
            protocolVersion: "2026-01-26",
            appInfo: {
              name: app.title,
              version: import.meta.env.WS_PLUGIN_VERSION,
            },
            appCapabilities: {},
          }),
        );
        if (closed) return;
        applyTheme(result.hostContext?.theme);
        ready = true;
        host.notify("ui/notifications/initialized");
        refresh();
      } catch {
        if (!closed)
          setResults(
            Object.fromEntries(
              app.extensions.map((extension) => [extension, failed(extension)]),
            ),
          );
      } finally {
        initializing = false;
      }
    }
    void initialize();
    return () => {
      closed = true;
      for (const controller of requests.values()) controller.abort();
      connection.current = undefined;
      host.dispose();
    };
  }, [app]);

  const queries = app.extensions.flatMap((extension) => {
    const result = results[extension];
    return result ? [result] : [];
  });
  return (
    <div className="h-dvh">
      <PluginFilesScreen
        kind="document"
        emptyTitle={app.emptyTitle}
        query={query}
        onQueryChange={setQuery}
        content={
          queries.length === app.extensions.length
            ? { state: "ready", queries }
            : { state: "loading" }
        }
        onOpenFile={(input) => {
          void connection.current
            ?.request("work-system/open", openFile.parse(input))
            .catch(() => {});
        }}
        onFileContextMenu={(input) => {
          void connection.current
            ?.request("work-system/contextMenu", fileContextMenu.parse(input))
            .catch(() => {});
        }}
      />
    </div>
  );
}

/** Runs the Global screen: every file of the app's types the member can see. */
export function startCraftGlobal(
  adapter: Pick<CraftAdapter, "title" | "formats" | "emptyTitle">,
) {
  const root = document.getElementById("craft-root");
  if (!root) throw new Error("Missing the screen layout.");
  const app: CraftGlobal = {
    title: adapter.title,
    extensions: Object.keys(adapter.formats),
    folders: new Set(
      Object.keys(adapter.formats).filter(
        (ext) => adapter.formats[ext]?.folderMember,
      ),
    ),
    emptyTitle: adapter.emptyTitle,
  };
  createRoot(root).render(<Global app={app} />);
}
