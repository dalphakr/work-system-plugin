import init, { start } from "craft-native";

export default async function startFilmCraft(options) {
  await init(options);
  await start("filmcraft_canvas");
  // FilmCraft exposes project.inspect in place of document.inspect.
  const api = window.filmcraft;
  api.docInspect = () => api.execute("project.inspect", {});
}
