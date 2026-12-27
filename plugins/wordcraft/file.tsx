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
// The host keeps keyboard focus on its menu trigger after Escape. A frame
// blur therefore cannot tell us whether a menu is open. The document
// selection controls the formatting bar across focus and theme changes.
startCraftFile(
  withDocumentFonts(wordcraft, { "NanumGothic-Regular.ttf": nanumGothic }),
);
