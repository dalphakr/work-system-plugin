import "./wordcraft.css";
import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { restoreAccess } from "./actions.ts";
import { registerCopies, showCopies } from "./copies.ts";
import { withDocumentFonts } from "./document-fonts.ts";
import nanumGothic from "./fonts/NanumGothic-Regular.ttf?inline";
import { watchEngine } from "./outputs.ts";
import { installStorage } from "./preferences.ts";
import { installPicker } from "./project-files.ts";
import { screen } from "./screen.ts";
import { wordcraft } from "./wordcraft.ts";

// Before the kit starts: the engine reads its storage as it starts, and these
// save and dirty listeners run ahead of the kit's.
installStorage();
installPicker();
watchEngine(
  document.getElementById("wordcraft_canvas"),
  showCopies,
  async (page, name) => {
    await registerCopies(page, name);
    restoreAccess();
  },
);
// A host popup takes focus out of the frame. Reserve the same selection
// slot until focus returns so the page and its hit targets do not jump.
function hostFocus(away: boolean) {
  const { page, id, preview } = screen;
  if (!preview && page && id !== undefined)
    void page
      .execute("ui.workSystem", { action: "hostFocus", doc: id, away })
      .catch(() => {});
}
window.addEventListener("blur", () => hostFocus(true));
window.addEventListener("focus", () => hostFocus(false));

startCraftFile(
  withDocumentFonts(wordcraft, { "NanumGothic-Regular.ttf": nanumGothic }),
);
