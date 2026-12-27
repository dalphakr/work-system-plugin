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
import { errorCode, type HostConnection } from "./host.ts";

type Host = Pick<HostConnection, "request">;
const revision = pluginFileRevision.shape.revision;
const readResult = z.object({
  contents: z.array(
    z.object({
      uri: z.string(),
      mimeType: z.string().optional(),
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

async function readContent(host: Host, uri: string) {
  const { contents } = readResult.parse(
    await host.request("resources/read", { uri }),
  );
  const content = contents.find((item) => item.uri === uri);
  if (!content) throw new Error("The host did not return the linked file.");
  return content;
}

function snapshot(
  content: Awaited<ReturnType<typeof readContent>>,
): DocumentSnapshot {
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

export async function readDocument(host: Host, uri: string) {
  return snapshot(await readContent(host, uri));
}

const directory = z.array(z.object({ path: z.string(), uri: z.string() }));

/** Keep the outer URI for navigation and comments, and pin all I/O to one resource.
 * A host directory is an unversioned JSON listing. A native file has its own
 * content, even if it shares the folder suffix. Never follow a redirected URI.
 */
export function documentResource(host: Host, root: string, member?: string) {
  let uri = member && root.startsWith("ws-file://") ? undefined : root;
  let resolving: Promise<string> | undefined;
  let initial: DocumentSnapshot | undefined;
  async function identify(name: string) {
    const content = await readContent(host, root);
    if (
      content.mimeType !== "application/json" ||
      content.blob !== undefined ||
      content._meta?.etag !== undefined ||
      content._meta?.revision !== undefined ||
      content._meta?.editVersion !== undefined
    ) {
      initial = snapshot(content);
      return root;
    }
    const entries = directory.parse(JSON.parse(content.text ?? ""));
    const matches = entries.filter((entry) => entry.path === name);
    // Insert the member before a pinned commit query without re-encoding the root.
    const child = root.replace(
      /(?=\?|$)/,
      () => "/" + encodeURIComponent(name),
    );
    if (matches.length !== 1 || matches[0]?.uri !== child)
      throw new Error("The folder does not contain the expected document.");
    return matches[0].uri;
  }
  async function resolve() {
    if (uri || !member) return rootOrMember();
    try {
      resolving ??= identify(member);
      uri = await resolving;
      return uri;
    } finally {
      resolving = undefined;
    }
  }
  function rootOrMember() {
    if (!uri) throw new Error("No document has been opened.");
    return uri;
  }

  return {
    matches: (updated: string) => updated === root || updated === uri,
    async read() {
      const target = await resolve();
      const first = initial;
      initial = undefined;
      return first ?? readDocument(host, target);
    },
    async readDraft() {
      try {
        await resolve();
      } catch (error) {
        // A deleted single file can still have a recoverable draft at the root.
        if (errorCode(error) !== "not_found") throw error;
        const draft = await readDocumentDraft(host, root);
        if (draft) uri = root;
        return draft;
      }
      try {
        return await readDocumentDraft(host, rootOrMember());
      } catch (error) {
        initial = undefined;
        throw error;
      }
    },
    write: (input: DocumentWrite) => writeDocument(host, rootOrMember(), input),
    keepDraft: (draft: DocumentDraft) =>
      keepDocumentDraft(host, rootOrMember(), draft),
    discardDraft: (draft: DocumentDraft) =>
      discardDocumentDraft(host, rootOrMember(), draft),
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

type AdapterAccess = {
  resourceUri?: string;
  fileWorkspace?: boolean;
  attachment?: boolean;
  ref?: string;
  writable: boolean;
};

/** Companion files have their own conditional transport. The host verifies
 * local origin, declared types, observed versions and current access again. */
export function adapterRequestAllowed(
  method: string,
  params: object,
  access: AdapterAccess,
) {
  if (access.attachment) return false;
  if (method === "resources/read") return true;
  if (method === "work-system/command")
    return "name" in params && params.name === "customFile.list";
  if (
    !access.fileWorkspace ||
    access.ref !== undefined ||
    !access.resourceUri?.startsWith("ws-file://") ||
    !("uri" in params) ||
    params.uri !== access.resourceUri
  )
    return false;
  return (
    method === "work-system/files/companions" ||
    (method === "work-system/files/writeCompanion" && access.writable)
  );
}
