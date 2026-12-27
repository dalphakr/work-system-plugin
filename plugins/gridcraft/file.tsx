import "@work-system/craft-plugin-kit/style.css";
import "./preview.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { fromBase64 } from "../craft-kit/bytes.ts";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import gothicA1 from "./fonts/GothicA1-Regular.ttf?inline";
import { displayAccess, gridcraft, setBlankWorkbook } from "./gridcraft.ts";
import { editingActions } from "./header.ts";
import { gridPreferences } from "./preferences.ts";
import { setPrintFont, withPrintFont } from "./print.ts";
import blank from "./templates/Blank.xlsx?url&inline";
import {
  exportWorkbook,
  insertPicture,
  outputs,
  outputType,
  type Picker,
} from "./workbook-io.ts";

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

function workbookTools(page: CraftPage, name: string) {
  const space = window.workSystemCraft;
  const uri = space?.resourceUri;
  if (
    !project ||
    !uri ||
    !/^ws-file:\/\/[\w-]+\/[^?#]+$/.test(uri) ||
    !space?.exportFile
  )
    return;
  const picker = window.openai;
  let locked = true;
  let pending = false;
  let disposed = false;
  let generation = 0;
  let clear: (() => void) | undefined;
  const current = () => !disposed && space.resourceUri === uri;
  function refresh() {
    if (!current()) return;
    const token = generation;
    const writable = () => current() && !locked && generation === token;
    const actions: FileAction[] = editingActions(
      page,
      writable,
      pending,
      run,
      picker?.selectFiles && /\.xl[st][xm]$/i.test(name)
        ? () => insertPicture(page, space, picker, writable)
        : undefined,
    );
    const exports: FileAction[] = Object.entries(outputs).map(
      ([id, label]) => ({
        id: `export-${id}`,
        group: "export",
        icon: "download",
        label,
        disabled: pending,
        run: () =>
          run(() => exportWorkbook(page, space, name, outputType(id), current)),
      }),
    );
    actions.push(...exports);
    clear = setFileActions("gridcraft", actions);
  }
  async function run(action: () => Promise<unknown>) {
    if (pending || !current()) return;
    pending = true;
    refresh();
    try {
      await action();
    } catch (error) {
      if (current())
        space.notice(
          error instanceof Error
            ? error.message
            : "Sheet couldn't complete this action.",
        );
    } finally {
      pending = false;
      refresh();
    }
  }
  refresh();
  return {
    remove() {
      disposed = true;
      clear?.();
    },
    readOnly(active: boolean) {
      if (active === locked) return;
      generation++;
      locked = active;
      refresh();
    },
  };
}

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
  async open(page, name, base64) {
    accessPage = undefined;
    lastAccess = undefined;
    tools?.remove();
    tools = undefined;
    await gridcraft.open(page, name, base64);
    accessPage = page;
    tools = workbookTools(page, name);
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
