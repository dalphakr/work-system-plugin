# Working with project files

An editor can save the open document, export another file, or link an asset that already belongs to the project. Keep these actions separate so that exporting a preview never replaces the source.

## Detect support

Read `result.hostContext["work-system/context"]` from the `ui/initialize` response. Check `fileWorkspace` before offering the features below. These APIs are available to installed File screens for current project files. Previews, embedded screens, historical revisions and attachments do not receive this capability. Check `file.writable` before editing a document and react to permission changes.

The examples use `request(method, params)` for a JSON-RPC call over your existing host connection. Match responses by ID and source and handle rejection. The [minimal example](catalog.md#start-with-a-small-screen) shows the initialization exchange.

## Choose what the user sees

- In a File view, work on the document the host opened. Keep the file name, navigation, project permissions and collaboration actions in Work System. Use the editor surface for the content and tools specific to that document.
- In a Preview, show the readable content of the attachment. Leave the file name, opening and download actions to the surrounding post. Skip editing tools, status bars, workspace navigation and permission prompts for linked files.
- Keep annotations embedded in a document separate from the conversation attached to the project file. Saving a document should never publish a workspace comment.

## Add commands to a project file

When the host advertises `fileMenu`, install a handler for `work-system/files/action` before sending the first `work-system/files/menu` request. The host draws the controls. Send plain command descriptions and keep the handlers in the current document.

```js
await request("work-system/files/menu", {
  revision: 1,
  copy: true, save: true, print: false, printing: false,
  items: [
    { id: "insert-row", label: "Row below", menu: "Insert", placement: "toolbar", icon: "plus" },
    { id: "summary", label: "Summary", icon: "table" },
    { id: "csv", group: "export", label: "Rows (.csv)" }
  ]
})
```

A toolbar item can move into **⋮** when space runs out. Items with the same `menu` share a dropdown. Use `presentation: "icon"` for a familiar symbol or `"label"` to keep a changing value visible. Omit it for automatic sizing. Secondary tools and exports remain in the file menu. Publish the full set of at most 256 commands with unique IDs and an increasing revision when availability changes.

For a page or artboard navigator, use `placement: "center"`. A stand-alone `counter: { current: 3, total: 8 }` displays a page input. The host sends a one-based integer in `value` with the command. Validate it against the current document before navigating. To show a named choice with a count, set `menu` and `menuValue` on the group and mark the current choice with `checked`. Changing selection should republish the group without marking the document dirty.

Use `menuPath` for up to two submenu levels. Every choice still has its own ID. The plugin retains the operation and its parameters. For example, a table picker can declare a rectangle of `menuCell: { column, row }` choices in row order. Register only sizes the editor can insert. Hovering highlights the grid. The command runs when the user confirms a size. [The kit guide](../plugins/craft-kit/README.md#submenus-and-compact-choices) covers palettes, icon rows and how to provide equivalent commands for an older host.

For ordinary commands the host sends `{ id, revision }` to this view. Advance the revision when the command target changes, even if the labels and enabled states stay the same. A delayed command for the previous selection must never run on the new one. Reject stale, unknown and disabled actions with `{ accepted: false }`. Return `{ accepted: true }` after handling a valid action. Reserve `:save`, `:copy` and `:print` for the corresponding flags. Recheck the current document before making changes. Keep the host's navigation, comments, path actions and menu intact. An attachment preview should render the document with only the navigation needed to read it.

## Load large preview assets on demand

A preview can use an embedded image or a document's existing text without loading its entire rendering engine. Mark a base64 data block with `<script type="application/octet-stream" data-work-system-defer="viewer">…</script>`. Keep the opt-in attribute last. The host may replace large payloads with an empty block marked `data-work-system-deferred="true"`. Otherwise read the inline data normally.

When rendering needs that payload, request `work-system/resources/inlineData` with `{ name: "viewer", offset: 0 }`. Append each response's `part` and advance the offset by its string length until the combined base64 length equals `length`. Decode once. Names are local to the current view. Each part contains at most 1 MiB of base64 text. No disk location or network URL is accepted.

## Create a document

To offer a new file in Project Files, add a template to the matching entry in `extensions["work-system"].fileTypes` and include the file in the package. For example, this entry creates a normal presentation.

```json
{
  "kind": "file",
  "extension": "pptx",
  "name": "Presentation",
  "icon": "assets/icon.svg",
  "template": "templates/Blank.pptx",
  "preferred": true
}
```

The template is a complete document. Use an ordinary DOCX, XLSX or PPTX without macros, a simple PDF or PDF-compatible AI, a PSD v1 or a text DXF. Check the first edit, save and reopen in the original application. Do not ship sample credentials or personal author information. The host validates the package and copies the document without executing a generator. An existing destination is never replaced.

For a folder document, use `"kind": "folder"`, a unique extension, a template directory and a `required` array of member paths relative to that directory. The host groups matching folders as one project item. Register a separate file handler if older documents used a single file.

A plugin can request creation from a user action with `request("work-system/customFile.create", { extension })`. The host owns destination selection. A successful response has a `uri`. Treat cancellation as a no-op. A new document never changes the save target of another tab.

An explicit workspace default takes precedence over `preferred`. Set the preference only on primary formats. Registering a template does not require taking over an existing viewer. A file association says which plugin opens a file. It does not certify write support.

## Preserve existing files

Keep the original bytes and the editor's initial interpretation separate. Derive each save from the user's changes and preserve unrelated package members, relationships, unknown properties and media. A missing field after import does not establish that the user deleted it. Verify the result before writing. Keep edits recoverable if a lossless operation cannot be verified. Advance the committed revision only after the host accepts the write.

For non-destructive image adjustments a plugin can declare `sidecarFor` on its XMP file type with the source image extensions it also handles. The host limits this facility to active local project views. Call `work-system/files/companions` with the open resource URI. Read the existing files and match their revisions to that observation before editing. Send `work-system/files/writeCompanion` the original URI, observation token, the XMP revision as `ifMatch` (null only for creation) and the complete base64 XMP in `blob`. The host determines the destination. An ACR file can guard the pair without granting write access to it. Never retry a denied or stale companion write through the ordinary file writer.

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

### Confirm a project file in a plugin dialog

If your dialog lists project files itself, mark the visible native source select and the affirmative button in the same dialog. Put the exact `resourceUri` from each listing row on its option, including any percent encoding. Show the exact project-relative path in the option. You can also show `path · source`, `projectName / path · source`, or the resource URI. The label and visible text must agree and identify exactly one current row. The button label can use any language.

```js
sourceSelect.dataset.workSystemFile = ""
confirmButton.dataset.workSystemConfirmFile = ""
for (const row of files) {
  const option = new Option(row.path)
  option.dataset.workSystemUri = row.resourceUri
  sourceSelect.add(option)
}
```

The host uses the selected option’s `data-work-system-uri` when the user activates the enabled `data-work-system-confirm-file` button. Mark only the file source with `data-work-system-file`. Leave Cancel, type filters and replacement destinations unmarked. Disable confirmation while loading and when the list is empty. Reapply the URI to each new option when the list changes. The host still checks project access on read.

## Offer display options

For a small number of on/off preferences, declare `displayOptions` under `extensions["work-system"]` in `plugin.json`. The host renders a Settings tab on the installed plugin’s details page. Each switch belongs to the current member, workspace and device.

```json
{
  "displayOptions": [
    {
      "key": "outline",
      "label": "Outline",
      "description": "Show headings beside the page.",
      "default": true
    }
  ]
}
```

Read the boolean at `app.getHostContext()?.["work-system/context"]?.displayOptions?.outline` after initialization and handle host context changes for live updates. Use the declared default if the host omits a value. Keep keys stable across updates. A plugin may declare up to 24 unique keys. Start each key with a lowercase ASCII letter and use only letters and digits, up to 48 characters. Avoid reserved object keys. Keep labels within 80 characters and descriptions within 240 characters.

## Save settings on this device

Both `document` and `preferences` store string values, with a 512 KiB UTF-8 limit per serialized store. A null value removes one key. A null key clears that scope. Settings are local to the current workspace, member and installation. Preferences can persist across updates. Document state is further scoped to the release and open file. Store small presentation settings and references here. Keep credentials, document contents and media in their appropriate stores.

## Save a custom format

When the output needs a reviewed custom extension, send the [signed format list](../formats/project-export.json) in the optional `formatPolicy` field beside `file`. The local runtime verifies its signature, the current file view, active installation, version and destination. Registering a reader alone gives no permission to create files. Keep the extension when renaming an output. Offer a download if the host cannot save that format to the project.

## Print a document

When `printPdf` is available, send `work-system/files/print` with `{ file }`. The file must contain a PDF, PNG or JPEG up to 100 MiB. Generate the document itself, without the editor controls. Work System checks the current file, asks for confirmation when the gesture has expired and opens the system print panel. Printing never overwrites the source.

## Compare views

Work System owns tab and pane placement. Open the file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. The host checks access separately for each view. A plugin should restore the current document and selection without adding another tab bar or window controls.

## Run a background job

When `backgroundJobs` is available, send `work-system/jobs/start` with `{ name, task, label, payload }`. Choose an output filename, a stable task ID such as `aggregate` and an optional label such as `Summarize rows`. Use a structured-clone snapshot of the document and authorized inputs without credentials. Your plugin implements the task and chooses the output MIME type. Acceptance means Work System queued the job. It does not mean the output has been saved.

Work System loads the same package in a separate sandbox. Detect `meta[name="work-system-background"]` before initializing the editor. Notify the host with `work-system/background-ready` and accept a single `run` message from the host window. Use its private message port for progress and the output Blob. The [kit implementation](../plugins/craft-kit/job.ts) handles the protocol. A job has no file grants. Work System checks access again before saving. Users can close the document tab, cancel pending work and save finished results during the same workspace session.

### Show progress in the open file

Request `work-system/jobs/list` with `{}` to read jobs for the current document. Each entry in `jobs` contains an ID, name, task and status. Optional `progress` ranges from 0 to 1. A `work-system/notifications/jobs-changed` notification tells the view to refresh. The [kit watcher](../plugins/craft-kit/jobs.ts) coalesces these reads and ignores late responses when the document changes.

Send `work-system/jobs/action` with `{ id, action }` from a user gesture in the active file. The actions are `open`, `save` and `cancel`. Work System rechecks the current account, project, checkout, document and permissions. Clear the controls when access changes. If the host lacks job controls, keep the workspace queue available.
