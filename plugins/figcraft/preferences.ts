import type { CraftPage } from "@work-system/craft-plugin-kit/types";
import { z } from "zod";

// The page bridge in the released engine persists its native shortcut, timer,
// spotlight and sticker settings. These three additional preferences have
// documented, non-toggling getters. Never persist account or server details.
const settings = {
  "pref.accentColor": z.object({ color: z.string().regex(/^#[a-f0-9]{6}$/i) }),
  "pref.uiScale": z.object({ scale: z.number().min(0.75).max(3) }),
  "pref.nudge": z.object({
    small: z.number().min(0.01).max(1000),
    big: z.number().min(0.01).max(10000),
  }),
};

export async function preferences(page: CraftPage, store: Storage) {
  const readers = await Promise.all(
    Object.entries(settings).map(async ([command, shape]) => {
      const key = `figcraft.${command}`;
      const read = async () =>
        JSON.stringify(shape.parse(await page.execute(command, {})));
      try {
        const raw = store.getItem(key);
        if (raw) await page.execute(command, shape.parse(JSON.parse(raw)));
      } catch {
        store.removeItem(key);
      }
      let last = await read();
      return async () => {
        const next = await read();
        if (last !== next) {
          store.setItem(key, next);
          last = next;
        }
      };
    }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const capture = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => void Promise.allSettled(readers.map((run) => run())),
      400,
    );
  };
  for (const event of ["pointerup", "keyup", "blur"])
    window.addEventListener(event, capture, true);
}
