import "@work-system/craft-plugin-kit/style.css";
import "./preview.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { fromBase64 } from "../craft-kit/bytes.ts";
import gothicA1 from "./fonts/GothicA1-Regular.ttf?inline";
import { displayAccess, gridcraft, setBlankWorkbook } from "./gridcraft.ts";
import { gridPreferences } from "./preferences.ts";
import { setPrintFont, withPrintFont } from "./print.ts";
import blank from "./templates/Blank.xlsx?url&inline";
import type { Picker } from "./workbook-io.ts";
import { workbookTools } from "./workbook-tools.ts";

declare global {
  interface Window {
    gridcraftPreferences: ReturnType<typeof gridPreferences>;
    openai?: Picker;
  }
}

setBlankWorkbook(blank.slice(blank.indexOf(",") + 1));
setPrintFont(() => fromBase64(gothicA1.slice(gothicA1.indexOf(",") + 1)));

let project = false;
let accessPage: CraftPage | undefined;
let lastAccess: boolean | undefined;
let tools: ReturnType<typeof workbookTools> | undefined;

startCraftFile({
  ...gridcraft,
  bindHost() {
    // The kit deliberately withholds this hook in attachments and Preview.
    project = true;
  },
  query(start) {
    window.gridcraftPreferences = gridPreferences(
      project ? window.workSystemCraft?.preferences : undefined,
    );
    // This guest owns one workspace instance. Both Export commands and
    // GridCraft's native PDF save event end here, exactly once per file.
    const space = window.workSystemCraft;
    if (project && space?.exportFile) {
      const exportFile = space.exportFile.bind(space);
      space.exportFile = (name, data) => {
        if (data instanceof Uint8Array && /\.pdf$/i.test(name)) {
          try {
            data = withPrintFont(data);
          } catch {
            space.notice(
              "Sheet couldn't embed the Korean font. Try exporting the workbook instead.",
            );
            return Promise.resolve(false);
          }
        }
        return exportFile(name, data);
      };
    }
    return gridcraft.query(start);
  },
  async inspect(page) {
    const doc = await gridcraft.inspect(page);
    if (page === accessPage) tools?.schedule();
    return doc;
  },
  async open(page, name, base64) {
    accessPage = undefined;
    lastAccess = undefined;
    tools?.remove();
    tools = undefined;
    await gridcraft.open(page, name, base64);
    accessPage = page;
    if (project)
      tools = workbookTools(
        page,
        name,
        window.workSystemCraft,
        window.openai,
        window,
      );
  },
  readOnly(active) {
    const page = accessPage;
    if (!page || active === lastAccess) return;
    lastAccess = active;
    if (active) tools?.readOnly(true);
    void displayAccess(page, active)
      .then(() => {
        if (accessPage === page && lastAccess === active)
          tools?.readOnly(active);
      })
      .catch(() => {
        if (accessPage !== page || lastAccess !== active) return;
        lastAccess = undefined;
        tools?.readOnly(true);
        window.workSystemCraft?.notice("Couldn't update spreadsheet tools.");
      });
  },
});
