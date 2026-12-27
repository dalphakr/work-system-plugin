# Publishing a plugin directory

Work System requests `https://github.com/dalphakr/work-system-plugin/releases/latest/download/catalog.json`. The catalog's `release` field selects a single tag, `v<release>`. Each archive has a stable file name, `<plugin-name>.zip`. A workspace stores the installed package locally. Publishing a new catalog leaves previously installed versions alone.

## Host compatibility

Before promoting an editor that declares its tools through `fileMenu`, verify that the target Work System release advertises that capability for project files. Check the installed build with both a project and an attachment. An older host cannot display commands registered through this interface. If an editor needs a new project output extension, include its reviewed version in the signed [format list](../formats/project-export.json). Never put a signing key in the repository or a plugin package.

## Build and verify

1. Set the release number in the root `package.json`. Bump changed plugin manifests and package versions, including those rebuilt with a changed kit. Keep previously published tags and assets immutable.
2. In a clean checkout, use the pinned pnpm version and a supported Node version. Run `node scripts/bootstrap.mjs`, `node scripts/plugin-index.mjs`, `pnpm run check` and `pnpm run build`. If the bootstrap pin changes, move the old generated checkout aside before setup.
3. Check each plugin’s notices, dependencies, permissions, entry points and any supported file formats. Verify external downloads against pinned digests. Run `cd artifacts && shasum -a 256 -c SHA256SUMS`. The checksum file covers the catalog and all ZIPs in the current build.
4. Exercise the actual ZIPs against a disposable Work System workspace. Confirm the review step, workspace installation, member visibility and all declared entry points. For editors, reopen a changed document and verify that a read-only input cannot write.
5. Review the generated list and the readme linked from each entry. Commit the index, source, tests and notices. Exclude the bootstrap checkout, dependencies, engine caches and build outputs.

## Publish

Create a draft GitHub release targeting the reviewed commit. Upload `catalog.json`, `SHA256SUMS` and exactly the ZIPs named in the checksum file. Check the remote asset list, lengths and digests against the build. Publish the complete release as Latest only after all assets are present. Verify the public Latest URL from a clean client and install through the directory without a GitHub login.

If a release is defective, select the previous known-good release as Latest when available and publish the fix under a fresh version. The server may cache the list for up to one minute. If a checksum changes after a member opened a listing, refresh the list and review the new version before adding it.

## Catalog contract

`schemaVersion` is 1. Entries contain a stable name, display name, description, plugin version, category, file extensions, editable and conditional formats, compressed size, SHA-256 and an optional local PNG thumbnail. The host determines download locations. A catalog entry cannot specify an arbitrary download server. The index is limited to 512 KiB and the Work System package limit is 100 MiB for both ZIP and expanded content. The directory accepts packages with screens and no server program.
