import "@work-system/craft-plugin-kit/style.css";
import { startCraftFile } from "@work-system/craft-plugin-kit/file";
import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { buttonVariants } from "../../packages/ui/src/components/ui/button.tsx";
import { fromBase64 } from "../craft-kit/bytes.ts";
import gothicA1 from "./fonts/GothicA1-Regular.ttf?inline";
import { gridcraft } from "./gridcraft.ts";
import { gridPreferences } from "./preferences.ts";
import { setPrintFont, withPrintFont } from "./print.ts";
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

setPrintFont(() => fromBase64(gothicA1.slice(gothicA1.indexOf(",") + 1)));

const preference = "gridcraft.output";
let project = false;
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
  const bar = document.createElement("div");
  bar.className =
    "flex flex-wrap items-center justify-end gap-2 border-b px-2 py-1";
  bar.role = "group";
  bar.ariaLabel = "Workbook actions";
  // Native controls own their keys. Leave shell shortcuts to Work System.
  for (const event of ["keydown", "keyup"] as const)
    bar.addEventListener(event, (key) => {
      if (!key.metaKey && !key.ctrlKey) key.stopPropagation();
    });

  const format = document.createElement("select");
  format.ariaLabel = "Export format";
  format.className =
    "h-6 min-w-0 max-w-full rounded-md border bg-background px-2 text-xs focus-visible:ring-3 focus-visible:ring-ring";
  for (const [value, text] of Object.entries(outputs))
    format.add(new Option(text, value));
  format.value = outputType(space.preferences?.getItem(preference));
  format.onchange = () => space.preferences?.setItem(preference, format.value);
  const send = document.createElement("button");
  send.textContent = "Export";
  send.className = buttonVariants({ variant: "outline", size: "xs" });
  const picture = document.createElement("button");
  picture.textContent = "Insert project picture";
  picture.className = buttonVariants({ variant: "ghost", size: "xs" });
  const picker = window.openai;
  if (picker?.selectFiles && /\.xl[st][xm]$/i.test(name)) bar.append(picture);
  bar.append(format, send);
  document.getElementById("craft-stage")?.before(bar);

  let locked = true;
  let pending = false;
  let generation = 0;
  const current = () => bar.isConnected && space.resourceUri === uri;
  function refresh() {
    picture.hidden = locked;
    send.disabled = format.disabled = picture.disabled = pending;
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
            : "GridCraft couldn't complete this action.",
        );
    } finally {
      pending = false;
      refresh();
    }
  }
  send.onclick = () =>
    void run(() =>
      exportWorkbook(page, space, name, outputType(format.value), current),
    );
  picture.onclick = () => {
    if (!picker || locked) return;
    const token = generation;
    void run(() =>
      insertPicture(
        page,
        space,
        picker,
        () => current() && !locked && token === generation,
      ),
    );
  };
  refresh();
  return {
    remove: () => bar.remove(),
    readOnly(active: boolean) {
      if (active !== locked) generation++;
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
    // This guest owns one workspace instance. Both the Export button and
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
              "GridCraft couldn't embed the Korean font. Try exporting the workbook instead.",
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
    tools?.remove();
    tools = undefined;
    await gridcraft.open(page, name, base64);
    tools = workbookTools(page, name);
  },
  readOnly(active) {
    tools?.readOnly(active);
  },
});
