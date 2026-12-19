import init, { start } from "craft-native";
import { reportOutput } from "./media.mjs";

export default async function startFilmCraft(options) {
  const canvas = document.getElementById("filmcraft_canvas");
  canvas.addEventListener(
    "filmcraft:save",
    (event) => {
      const { name } = event.detail;
      if (
        typeof name === "string" &&
        name !== canvas.dataset.project &&
        !/\(schema v\d+ backup\)\.fcproj$/i.test(name)
      )
        reportOutput(name);
    },
    true,
  );
  await init(options);
  await start("filmcraft_canvas");
  // FilmCraft exposes project.inspect in place of document.inspect.
  const api = window.filmcraft;
  api.docInspect = () => api.execute("project.inspect", {});
}
