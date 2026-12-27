import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { type FileAction, setFileActions } from "../craft-kit/menu.ts";
import { editingActions } from "./header.ts";
import { type SheetMenu, sheetMenu } from "./sheet-menu.ts";
import {
  exportWorkbook,
  insertPicture,
  outputs,
  outputType,
  type Picker,
} from "./workbook-io.ts";

export function workbookTools(
  page: CraftPage,
  name: string,
  space: CraftWorkspace,
  picker: Picker | undefined,
  eventsTarget: EventTarget,
) {
  const uri = space?.resourceUri;
  if (!uri || !/^ws-file:\/\/[\w-]+\/[^?#]+$/.test(uri) || !space?.exportFile)
    return;
  let locked = true;
  let pending = false;
  let disposed = false;
  let generation = 0;
  let clear: (() => void) | undefined;
  const events = new AbortController();
  let state: SheetMenu | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let query = 0;
  const current = () => !disposed && space.resourceUri === uri;
  function refresh() {
    if (!current()) return;
    const token = generation;
    const binding = state;
    const writable = () =>
      !!binding &&
      state === binding &&
      current() &&
      !locked &&
      generation === token;
    const register = (legacy: boolean) =>
      editingActions(
        page,
        writable,
        pending,
        run,
        picker?.selectFiles && /\.xl[st][xm]$/i.test(name)
          ? () => insertPicture(page, space, picker, writable)
          : undefined,
        binding,
        legacy,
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
    clear = setFileActions(
      "gridcraft",
      [...register(false), ...exports],
      state ? [...register(true), ...exports] : undefined,
    );
  }
  async function syncMenu() {
    if (locked || !current() || pending) return;
    const ticket = ++query;
    try {
      const next = sheetMenu.parse(await page.request("ui.workSystemMenu"));
      if (!current() || locked || pending || query !== ticket) return;
      if (state?.target === next.target && state.busy === next.busy) return;
      state = next;
      refresh();
    } catch {
      // A window switch can temporarily leave no editable workbook.
      if (query === ticket && state && current()) {
        state = undefined;
        refresh();
      }
    }
  }
  function schedule() {
    if (locked || !current() || pending || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void syncMenu();
    }, 60);
  }
  // A command, Go To or comment reveal can change the private target without
  // a DOM input event. Read it after the native frame unwinds and invalidate
  // any outstanding inspection of the old selection. Never retry an edit.
  eventsTarget.addEventListener(
    "gridcraft:menu-change",
    () => {
      if (locked || !current() || pending) return;
      ++query;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void syncMenu();
      }, 0);
    },
    { capture: true, signal: events.signal },
  );
  for (const event of ["pointerup", "keyup", "paste", "drop", "focus", "blur"])
    eventsTarget.addEventListener(event, schedule, {
      capture: true,
      signal: events.signal,
    });
  async function run(action: () => Promise<unknown>) {
    if (pending || !current()) return;
    ++query;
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
      void syncMenu();
    }
  }
  refresh();
  return {
    schedule,
    remove() {
      disposed = true;
      events.abort();
      clearTimeout(timer);
      clear?.();
    },
    readOnly(active: boolean) {
      if (active === locked) return;
      generation++;
      ++query;
      state = undefined;
      locked = active;
      refresh();
      if (!active) void syncMenu();
    },
  };
}
