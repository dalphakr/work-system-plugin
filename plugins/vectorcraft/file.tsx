import "@work-system/craft-plugin-kit/style.css";
import "./vectorcraft.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { pdfPages } from "../craft-kit/preview-pdf.ts";
import { vectorcraft, vectorPreview } from "./vectorcraft.ts";

startCraftFile({ ...vectorcraft, preview: vectorPreview(pdfPages) });
