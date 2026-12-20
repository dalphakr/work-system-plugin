import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import { cadcraft, onReferences, onSaveRefusal } from "./cadcraft.ts";
import { onNotice } from "./outputs.ts";
import { describeMissing } from "./references.ts";

// Status lines above the drawing. A DXF CADCraft can show but not save back
// unchanged, such as an R12 one, opens read-only (canSaveOpened). Fonts,
// xrefs and images the screen couldn't load, and outputs the host couldn't
// save in hosts without workSystemCraft.notice, are said here too.
function line() {
  const element = document.createElement("p");
  element.setAttribute("role", "status");
  element.className =
    "border-b bg-muted px-4 py-2 text-sm text-muted-foreground";
  element.hidden = true;
  document
    .getElementById("craft-root")
    ?.insertBefore(element, document.getElementById("craft-stage"));
  return element;
}
const show = (element: HTMLElement, text: string) => {
  element.textContent = text;
  element.hidden = !text;
};

const refusal = line();
const references = line();
const notice = line();
let timer: ReturnType<typeof setTimeout> | undefined;

onSaveRefusal((text) => show(refusal, text ?? ""));
onReferences((found) => show(references, describeMissing(found)));
onNotice((text) => {
  show(notice, text);
  clearTimeout(timer);
  timer = setTimeout(() => show(notice, ""), 8000);
});

startCraftFile(cadcraft);
