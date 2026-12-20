import native, { command, fontGzip, start } from "craft-native";
import { routeEvents } from "./page-events.ts";
import { fileCommands } from "./shortcuts.ts";

// The release runs commands in the next egui logic pass, returning JSON text.
// Its desktop control protocol (engine.commands, ui.inspect) is absent on web.
async function run(id: string, params: Record<string, unknown> = {}) {
  const text = await command(id, JSON.stringify(params));
  if (typeof text !== "string") throw new Error("Missing LightCraft response.");
  if (
    (/^(develop|history|edit|crop|mask|spot|profile|preset|version|pointColor|beforeAfter|album|photo)\./.test(
      id,
    ) &&
      !["develop.get", "photo.inspect", "history.list"].includes(id)) ||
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
  const status = document.createElement("div");
  status.id = "lightcraft_status";
  status.setAttribute("aria-live", "polite");
  document.body.append(status);
  Reflect.set(window, "lightcraft", {
    command,
    request: run,
    execute: run,
    commands: async () => fileCommands,
    docInspect: () => run("library.state"),
    uiInspect: () => run("web.stats"),
  });
  start(new Uint8Array(bytes));
}
