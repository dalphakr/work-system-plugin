import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { routeSaveAs, wordcraft } from "./wordcraft.ts";

// Before the kit starts, so this listener runs ahead of the kit's.
routeSaveAs(document.getElementById("wordcraft_canvas"));
startCraftFile(wordcraft);
