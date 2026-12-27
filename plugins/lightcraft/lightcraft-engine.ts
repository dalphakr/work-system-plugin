import native, { command, fontGzip, start } from "craft-native";
import { routeEvents } from "./page-events.ts";
import { fileCommands } from "./shortcuts.ts";

function changesPhoto(id: string) {
  return (
    /^(develop|history|edit|crop|mask|spot|profile|preset|version|pointColor|beforeAfter|album|photo)\./.test(
      id,
    ) && !["develop.get", "photo.inspect", "history.list"].includes(id)
  );
}

// Queue the command before reporting a possible edit. A close-triggered
// settings query will then run after it in the next engine logic pass.
function enqueue(id: string, params: string) {
  const pending = command(id, params);
  if (changesPhoto(id))
    window.dispatchEvent(new Event("lightcraft-edit-start"));
  return pending;
}

async function run(id: string, params: Record<string, unknown> = {}) {
  const text = await enqueue(id, JSON.stringify(params));
  if (typeof text !== "string") throw new Error("Missing Darkroom response.");
  if (
    changesPhoto(id) ||
    ([
      "library.sort",
      "library.preferences",
      "library.xmpPreferences",
      "view.navigate",
    ].includes(id) &&
      Object.keys(params).length)
  )
    window.dispatchEvent(new Event("lightcraft-edit"));
  return JSON.parse(text);
}

export default async function init(options: { module_or_path: BufferSource }) {
  const compressed = atob(fontGzip);
  const data = new Uint8Array(compressed.length);
  for (let i = 0; i < data.length; i++) data[i] = compressed.charCodeAt(i);
  const font = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const [, bytes] = await Promise.all([
    native(options),
    new Response(font).arrayBuffer(),
  ]);
  routeEvents();
  Reflect.set(window, "lightcraft", {
    command: enqueue,
    request: run,
    execute: run,
    commands: async () => fileCommands,
    docInspect: () => run("library.state"),
    uiInspect: () => run("web.stats"),
  });
  start(new Uint8Array(bytes));
}
