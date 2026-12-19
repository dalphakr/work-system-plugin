import {
  pluginBridge,
  pluginFileRevision,
} from "@work-system/protocol/plugins";
import { z } from "zod";
import { toBase64 } from "./bytes.ts";
import type {
  DocumentDraft,
  DocumentSnapshot,
  DocumentWrite,
} from "./document-sync.ts";
import type { HostConnection } from "./host.ts";

type Host = Pick<HostConnection, "request">;
const revision = pluginFileRevision.shape.revision;
const readResult = z.object({
  contents: z.array(
    z.object({
      uri: z.string(),
      text: z.string().optional(),
      blob: z.string().optional(),
      _meta: z
        .object({
          etag: z.string().optional(),
          revision: revision.optional(),
          editVersion: revision.optional(),
        })
        .optional(),
    }),
  ),
});
// The host keeps a draft as text, so a binary draft travels as base64.
const draftRecord = z.object({
  ifMatch: z.string().min(1),
  revision,
  text: z.string(),
});
const draftResult = z.object({ draft: draftRecord.nullable() });
const keptDraft = z.object({ kept: z.literal(true), revision });

export async function readDocument(
  host: Host,
  uri: string,
): Promise<DocumentSnapshot> {
  const { contents } = readResult.parse(
    await host.request("resources/read", { uri }),
  );
  const content = contents.find((item) => item.uri === uri);
  if (!content) throw new Error("The host did not return the linked file.");
  // A text type such as CSV can come back as text.
  const blob =
    content.blob ??
    (content.text === undefined
      ? undefined
      : toBase64(new TextEncoder().encode(content.text)));
  if (blob === undefined) throw new Error("The host returned no file content.");
  return {
    blob,
    etag: content._meta?.etag ?? "",
    revision: content._meta?.revision ?? content._meta?.editVersion,
  };
}

export async function writeDocument(
  host: Host,
  uri: string,
  input: DocumentWrite,
) {
  const params = pluginBridge["openai/resources/write"].parse({
    uri,
    blob: input.blob,
    ifMatch: input.ifMatch,
    revision: input.revision,
  });
  return pluginFileRevision.parse(
    await host.request("openai/resources/write", params),
  );
}

export async function readDocumentDraft(
  host: Host,
  uri: string,
): Promise<DocumentDraft | null> {
  const { draft } = draftResult.parse(
    await host.request("work-system/resources/readDraft", { uri }),
  );
  return (
    draft && {
      blob: draft.text,
      ifMatch: draft.ifMatch,
      revision: draft.revision,
    }
  );
}

export async function keepDocumentDraft(
  host: Host,
  uri: string,
  draft: DocumentDraft,
) {
  return keptDraft.parse(
    await host.request("work-system/resources/keepDraft", {
      uri,
      text: draft.blob,
      ifMatch: draft.ifMatch,
      revision: draft.revision,
    }),
  );
}

export async function discardDocumentDraft(
  host: Host,
  uri: string,
  draft: Pick<DocumentDraft, "ifMatch" | "revision">,
) {
  await host.request("work-system/resources/discardDraft", {
    uri,
    ifMatch: draft.ifMatch,
    revision: draft.revision,
  });
}
