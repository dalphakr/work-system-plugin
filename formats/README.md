# Project export approvals

[project-export.json](project-export.json) is the reviewed list of additional passive document formats for Work System. Ship the complete public object with the plugin and pass it as `formatPolicy` alongside `file` in [the export request](../docs/file-workspace.md#save-and-export). No catalog lookup is needed at save time.

The only capability is `work-system.project-file.create`. It covers a new document at a user-selected project path. The active installed File view, exact local source, account, repository and write access are checked again before publication. Existing files, scripts, app bundles, configuration, ignored paths and outputs over 100 MiB remain protected. A rejected format can still use the host's download flow subject to read access.

## Review record for 0.3.1

| Installed plugin | Approved output extensions | Data represented |
| --- | --- | --- |
| deckcraft | deckcraft | Presentation |
| effectcraft | ecproj, ecprojx, ectemplate | Composition, XML project and graphics template |
| figcraft | figcraft | Design or board |
| filmcraft | fcproj | Timeline project |
| lightcraft | lcpreset | Photo adjustment preset |
| photocraft | pcraft | Layered image document |
| vectorcraft | drawcraft, vctemplate, vectorcraft | Drawing and template |

This preserves the eleven editor-specific outputs from the previous host policy. XMP and DXF remain common formats. Opening footage in another editor does not transfer the source editor's output grant. These approvals do not require every editor to offer every export. They give no permission to edit originals, run code or add macro-enabled formats.

## Reviewing a change

1. Check the proposed output against the editor's serializer, a representative output and its intended consumer. Reject executable formats, active content, system or build instructions and configuration. Record the review here. Never derive approvals from file associations, MIME, or the directory's editable list.
2. List each approved plugin name and exact manifest version with its lowercase extensions, without leading dots. An output-only format needs no matching input declaration. Keep the object and row fields below in schema order. Use 1–128 grants and 1–128 extensions per grant. Each extension consists of 1–20 ASCII letters or digits.
3. Have the format reviewer sign the complete payload with the dedicated Ed25519 key outside the repository and build system. Publish only the public JSON, with the signature in standard padded base64. Build packages with that object. No application edit is needed to add a passive format.
4. Check a new file, a different plugin or version, a changed policy, a revoked view and a pre-existing destination. When withdrawing a grant, retire the affected release. Replacing this file alone does not revoke older signed objects.

The signature covers UTF-8 bytes of compact JSON in this order, preserving both array orders and excluding the signature field.

```js
JSON.stringify({
  schema: 1,
  capability: "work-system.project-file.create",
  grants: grants.map(({ plugin, version, extensions }) => ({
    plugin, version, extensions
  }))
})
```

The host pins this Ed25519 public key (SPKI). A plugin cannot choose a verification key.

```pem
-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAApQMKQ4S3qhqdPQpc7x0o4ffaRmvPfamwKP1wtumWOg=
-----END PUBLIC KEY-----
```

This signature authenticates format approvals for a plugin name and version. Package provenance and byte integrity remain installation checks. It does not certify file contents or the identity of a package rebuilt under the same name and version.
