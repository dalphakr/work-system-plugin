import type { CraftAdapter, CraftPage } from "./types.ts";

/** Only the linked adapter save can produce an undoable refusal. A transport
 * failure or an export with the same error name must not offer Undo. */
export class SaveRefusal extends Error {
  constructor(
    message: string,
    readonly token: string,
  ) {
    super(message);
  }
}

export async function saveLinked(
  adapter: Pick<CraftAdapter, "save">,
  page: CraftPage,
  token: string,
) {
  try {
    await adapter.save(page);
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "UnsafeOverwriteError" &&
      error.message.trim()
    )
      throw new SaveRefusal(error.message, token);
    throw error;
  }
}
