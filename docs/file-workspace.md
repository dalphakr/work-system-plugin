# Working with project files

An editor can save the open document, export another file, or link an asset that already belongs to the project. Keep these actions separate so that exporting a preview never replaces the source.

## Detect support

Read `result.hostContext["work-system/context"]` from the `ui/initialize` response. Check `fileWorkspace` before offering the features below. These APIs are available to installed File screens for current project files. Previews, embedded screens, historical revisions and attachments do not receive this capability. Check `file.writable` before editing a document and react to permission changes.

The examples use `request(method, params)` for a JSON-RPC call over your existing host connection. Match responses by ID and source and handle rejection. The [minimal example](catalog.md#start-with-a-small-screen) shows the initialization exchange.

## Save and export

For an in-place save use the existing resource write flow with the current revision. Keep the draft until the host acknowledges the write. Handle a conflict before retrying.

For a new output, pass a browser `File` object through the message channel. A structured clone carries the bytes. Serializing the object as JSON would discard them.

```js
async function exportReport(request, bytes) {
  const file = new File([bytes], "Report.pdf", { type: "application/pdf" })
  const { accepted } = await request("work-system/files/export", { file })
  return accepted
}
```

The user chooses a destination or cancels. A writable local project can accept a new document or media file up to 100 MiB at a project-relative path. Existing files are protected. Offer **Download** for other formats, larger outputs or files outside a linked local checkout. Wait for one dialog to close before sending the next request. A download acknowledgement means the host handed off the file. It cannot tell your plugin where the user saved it.

## Link a project asset

Ask the user to select the file, read the returned URI and keep its identity with the document. This example remembers a single choice.

```js
const { files } = await request("work-system/files/select", {})
if (files.length === 1) {
  const uri = files[0].fileId
  await request("resources/read", { uri })
  await request("work-system/storage/write", {
    scope: "document", key: "reference", value: uri
  })
}
```

On the next open, call `work-system/storage/read` with `{ scope: "document", key: "reference" }`. If `values.reference` is present, request `resources/read` again. The host checks current access before returning the content. Only a host selection can establish a remembered grant. A URI from a document or plugin settings cannot grant access. A different member, device, project, source, file, installation or release may require a new selection. If the asset is gone, changed or inaccessible, ask the user to relink it. Avoid guessing by file name.

## Save settings on this device

Both `document` and `preferences` store string values, with a 512 KiB UTF-8 limit per serialized store. A null value removes one key. A null key clears that scope. Settings are local to the current workspace, member and installation. Preferences can persist across updates. Document state is further scoped to the release and open file. Store small presentation settings and references here. Keep credentials, document contents and media in their appropriate stores.

## Native tools

The host owns desktop handoff. Supported installations can ask to open the current writable file in a matching, verified Mac application. A directory entry cannot register a system command, executable path or custom arguments. Keep regular editing available when a native tool is missing.

[Host implementation](https://github.com/dalphakr/work-system/pull/14) · [Package guide](catalog.md) · [Contributing](../CONTRIBUTING.md)
