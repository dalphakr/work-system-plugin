import "./deckcraft.css";
import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { deckcraft } from "./deckcraft.ts";
import { withDocumentFonts } from "./document-font.ts";
import inter from "./fonts/Inter-Regular.ttf?inline";
import nanum from "./fonts/NanumGothic-Regular.ttf?inline";

startCraftFile(
  withDocumentFonts(deckcraft, { Inter: inter, "Nanum Gothic": nanum }),
);
