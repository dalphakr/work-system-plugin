// EffectCraft's standalone release installs no page API or canvas events on its
// own. Keep the engine's public control protocol and provide the kit's facade.
import init, * as ec from "craft-native";
import { bindFiles, nativeOutput } from "./project.ts";

export default async function start(options) {
  const canvas = document.getElementById("effectcraft_canvas");
  await init(options);
  ec.installDownloadRoute(nativeOutput);
  await ec.start(canvas.id);
  const request = (method, params = {}) => ec.request(method, params);
  const execute = (command, params = {}) =>
    request("engine.execute", { command, params });
  const inspect = () => request("ui.inspect");
  window.effectcraft = {
    request,
    execute,
    commands: () => request("engine.commands"),
    inspect,
    uiInspect: inspect,
    docInspect: () => execute("project.summary"),
    info: ec.info,
    files: ec.files,
    readFile: ec.readFile,
    renderFrame: (params) =>
      request("render.frame", { base64: true, ...params }),
    screenshot: (params) => request("ui.screenshot", params),
  };
  bindFiles(ec, canvas);
  canvas.dispatchEvent(new CustomEvent("effectcraft:ready"));
}
