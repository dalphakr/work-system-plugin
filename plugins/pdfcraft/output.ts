import type { CraftWorkspace } from "@work-system/craft-plugin-kit/types";

export type Output = { name: string; bytes: ArrayBuffer; mime?: string };

export function workspace(): CraftWorkspace | undefined {
  return typeof window === "undefined" ? undefined : window.workSystemCraft;
}

// The image exporter sends a synchronous burst of one file per page. Keep
// dialogs serial and drop the rest of that burst after cancellation.
export class OutputQueue {
  private batch?: { stopped: boolean };
  private tail: Promise<boolean> = Promise.resolve(true);

  constructor(private readonly canSend: () => boolean) {}

  deliver({ name, bytes, mime }: Output): Promise<boolean> {
    if (!this.batch) {
      this.batch = { stopped: false };
      queueMicrotask(() => {
        this.batch = undefined;
      });
    }
    const batch = this.batch;
    const source = workspace()?.resourceUri;
    const send = async () => {
      if (batch.stopped || !this.canSend()) return false;
      const io = workspace();
      if (!io || io.resourceUri !== source) return false;
      try {
        const saved = await io.exportFile(
          name,
          mime ? new Blob([bytes], { type: mime }) : bytes,
        );
        if (!saved) {
          batch.stopped = true;
          io.notice(
            "Export didn’t finish. No more files from this batch will be sent.",
          );
        }
        return saved;
      } catch {
        batch.stopped = true;
        io.notice("Couldn’t export the file. Try exporting it again.");
        return false;
      }
    };
    this.tail = this.tail.then(send, send);
    return this.tail;
  }
}
