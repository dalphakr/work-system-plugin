import init from "craft-web";
import { decompress } from "fzstd";
import { z } from "zod";
import { fromBase64 } from "./bytes.ts";
import { EngineFailure } from "./errors.ts";

/** window[id] from craft-web-api: the app's page command API. */
export interface CraftPage {
  request(method: string, params?: Record<string, unknown>): Promise<unknown>;
  execute(command: string, params?: Record<string, unknown>): Promise<unknown>;
  commands(): Promise<unknown>;
  docInspect(params?: Record<string, unknown>): Promise<unknown>;
  uiInspect(params?: Record<string, unknown>): Promise<unknown>;
}

declare global {
  // The build points the glue's location.search binding here (build.mjs).
  var __workSystemCraftSearch: string | undefined;
}

export type CraftEvents = {
  readAsset?: (name: string, offset: number) => Promise<unknown>;
  dirty(dirty: boolean): void;
  separateOutput(bytes: Uint8Array, name: string): void;
  /** The app posted a save of its document under this name. */
  saved(bytes: Uint8Array, name: string): void;
  /**
   * Whether the app must not get a key, such as its New or Close shortcut.
   * egui stops every key it gets, so a key the app gets never reaches the host.
   */
  holdsKey(event: KeyboardEvent): boolean;
};

const save = z.object({
  name: z.string(),
  bytes: z.instanceof(ArrayBuffer),
  id: z.union([z.string(), z.number()]).optional(),
  saveAs: z.boolean().optional(),
  export: z.boolean().optional(),
});
const failed = z.object({ error: z.string() });
const dirty = z.object({ dirty: z.boolean() });

/** The engine the build put in the page as compressed base64 text. */
async function packagedEngine(events: CraftEvents) {
  const element = document.getElementById("craft-engine");
  const text = element?.textContent ?? "";
  element?.remove();
  let bytes: Uint8Array<ArrayBuffer>;
  if (text) bytes = fromBase64(text);
  else if (element?.dataset.workSystemDeferred && events.readAsset) {
    const parts: string[] = [];
    let offset = 0,
      total = 0;
    do {
      const { part, length } = z
        .object({
          part: z
            .string()
            .min(1)
            .max(1024 * 1024),
          length: z
            .number()
            .int()
            .positive()
            .max(100 * 1024 * 1024),
        })
        .parse(await events.readAsset("engine", offset));
      if ((total && length !== total) || offset + part.length > length)
        throw new EngineFailure("Incomplete preview engine.");
      total = length;
      parts.push(part);
      offset += part.length;
    } while (offset < total);
    bytes = fromBase64(parts.join(""));
  } else throw new EngineFailure("The app's engine is missing.");
  if (element?.dataset.codec === "zstd")
    return decompress(bytes).slice().buffer;
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

function canvasOf(id: string) {
  const canvas = document.getElementById(`${id}_canvas`);
  if (!(canvas instanceof HTMLCanvasElement))
    throw new EngineFailure("The app's canvas is missing.");
  return canvas;
}

function detail(event: Event) {
  return event instanceof CustomEvent ? event.detail : undefined;
}

/**
 * Puts holdsKey in front of every key listener the app adds. Listeners added
 * before, such as the host's and the screen's, are unchanged.
 */
function holdKeys(holds: (event: KeyboardEvent) => boolean) {
  const prototype = EventTarget.prototype;
  const add = prototype.addEventListener;
  const remove = prototype.removeEventListener;
  const wrappers = new WeakMap<
    EventListenerOrEventListenerObject,
    EventListener
  >();
  const keys = new Set(["keydown", "keypress", "keyup"]);
  function wrapper(listener: EventListenerOrEventListenerObject) {
    let wrapped = wrappers.get(listener);
    if (!wrapped) {
      wrapped = function (this: unknown, event: Event) {
        if (event instanceof KeyboardEvent && holds(event)) return;
        if (typeof listener === "function") listener.call(this, event);
        else listener.handleEvent(event);
      };
      wrappers.set(listener, wrapped);
    }
    return wrapped;
  }
  prototype.addEventListener = function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    add.call(
      this,
      type,
      listener && keys.has(type) ? wrapper(listener) : listener,
      options,
    );
  };
  prototype.removeEventListener = function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    remove.call(
      this,
      type,
      listener && keys.has(type)
        ? (wrappers.get(listener) ?? listener)
        : listener,
      options,
    );
  };
}

function method(api: object, name: string) {
  const call: unknown = Reflect.get(api, name);
  if (typeof call !== "function")
    throw new EngineFailure("The app has no page command API.");
  return (...args: unknown[]) =>
    Promise.resolve<unknown>(Reflect.apply(call, api, args));
}

function pageApi(id: string): CraftPage {
  const api: unknown = Reflect.get(window, id);
  if (!api || typeof api !== "object")
    throw new EngineFailure("The app has no page command API.");
  return {
    request: method(api, "request"),
    execute: method(api, "execute"),
    commands: method(api, "commands"),
    docInspect: method(api, "docInspect"),
    uiInspect: method(api, "uiInspect"),
  };
}

/**
 * Starts a Craft web build in page mode (craft-web-host): the canvas carries
 * data-host="page" and the messages are CustomEvents named "<id>:<kind>".
 */
export async function startCraftEngine(
  id: string,
  search: string,
  events: CraftEvents,
): Promise<CraftPage> {
  const canvas = canvasOf(id);
  globalThis.__workSystemCraftSearch = search;
  let started = false;
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new EngineFailure("The app did not start.")),
      60_000,
    );
    canvas.addEventListener(
      `${id}:ready`,
      () => {
        clearTimeout(timer);
        started = true;
        resolve();
      },
      { once: true },
    );
    canvas.addEventListener(`${id}:failed`, (event) => {
      if (started) return;
      clearTimeout(timer);
      reject(
        new EngineFailure(
          failed.safeParse(detail(event)).data?.error ??
            "The app couldn't start.",
        ),
      );
    });
  });
  ready.catch(() => {});
  canvas.addEventListener(`${id}:dirty`, (event) => {
    const message = dirty.safeParse(detail(event));
    if (message.success) events.dirty(message.data.dirty);
  });
  canvas.addEventListener(`${id}:save`, (event) => {
    // Save As and exports make other files, which only the host creates.
    const message = save.safeParse(detail(event));
    if (!message.success) return;
    if (message.data.saveAs || message.data.export) {
      // Some engines follow a separate output with dirty=false. It cannot
      // acknowledge the linked file or satisfy a pending save request.
      events.separateOutput(
        new Uint8Array(message.data.bytes),
        message.data.name,
      );
      return;
    }
    events.saved(new Uint8Array(message.data.bytes), message.data.name);
    // The screen stores what the app saved, so the app may count it as saved.
    if (message.data.id !== undefined)
      canvas.dispatchEvent(
        new CustomEvent(`${id}:saved`, { detail: { id: message.data.id } }),
      );
  });
  holdKeys(events.holdsKey);
  try {
    await init({ module_or_path: await packagedEngine(events) });
  } catch (error) {
    throw error instanceof EngineFailure
      ? error
      : new EngineFailure("The app couldn't start.");
  }
  await ready;
  canvas.dispatchEvent(
    new CustomEvent(`${id}:host`, { detail: { version: "1" } }),
  );
  return pageApi(id);
}
