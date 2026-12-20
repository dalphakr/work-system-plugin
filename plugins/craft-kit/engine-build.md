# Building a modified Craft engine

Run these commands from the plugin repository after [workspace setup](../../CONTRIBUTING.md). Only plugins with an `engine.patch` need the Rust toolchain. The adapter's web ZIP and SHA-256 remain pinned in its `build.mjs`. The matching source revision is in [engine-build.mjs](engine-build.mjs).

## Developer tools

Install Rust 1.100.0 with the WebAssembly target. Install the wasm-bindgen CLI matching the app's Cargo.lock. PhotoCraft uses 0.2.130 and the other ten apps use 0.2.129.

```sh
rustup toolchain install 1.100.0 --profile minimal --target wasm32-unknown-unknown
export WS_BINDGEN_ROOT="$HOME/.local/share/craft-tools"
host=$(rustc +1.100.0 -vV | sed -n 's/^host: //p')
for version in 0.2.129 0.2.130; do
  dest="$WS_BINDGEN_ROOT/wasm-bindgen-$version-$host"
  cargo +1.100.0 install wasm-bindgen-cli --locked --version "=$version" --root "$dest"
  ln -s bin/wasm-bindgen "$dest/wasm-bindgen"
done
```

Alternatively unpack the verified upstream CLI archives under `WS_BINDGEN_ROOT`, keeping their `wasm-bindgen-<version>-<host>/wasm-bindgen` layout. A single-app build can use the correct `wasm-bindgen` on PATH with `WS_BINDGEN_ROOT` unset.

## Build from a checked-in patch

```sh
unset WS_ENGINE_ROOT
id=gridcraft
pnpm --filter "./plugins/$id" run pack
node scripts/directory.mjs --verify "$id"
unzip -p "plugins/$id/build/$id.zip" licenses/engine-build.txt
```

The build fetches the exact upstream commit into a disposable checkout, applies the binary diff and runs a locked release build of `<id>-web` with SIMD. It uses Cargo's default package features and enables the additional `heif` feature for PhotoCraft. Leave optional upstream font and feature overrides unset for comparisons. Use an absolute `CARGO_TARGET_DIR` to share build outputs across runs. Cargo checks the source on every build.

The kit replaces the application WASM and JS in memory before the adapter's transforms. The archive, including its original assets and notices, stays intact. Compare the source revision, tool versions, archive, patch, generated JS and uncompressed WASM digests in `licenses/engine-build.txt` between builds. Compare final ZIP hashes under the same build environment.

## Extract a patch from a development checkout

Set `WS_ENGINE_ROOT` to a directory containing a checkout named after each app. Start from its pinned commit. Review the changes, including newly created files. Mark each intended new file with `git add -N -- <path>` in that checkout before extraction.

```sh
export WS_ENGINE_ROOT="$HOME/src/craft"
id=gridcraft
git -C "$WS_ENGINE_ROOT/$id" status --short
node scripts/engine-patch.mjs "$id"
pnpm --filter "./plugins/$id" run pack
```

The extraction command reads the working tree against HEAD with `git diff --binary`. It rejects an unexpected commit, untracked files or an empty diff and never overwrites an existing patch. To update an existing patch, keep the previous file outside the plugin folder for comparison. With `WS_ENGINE_ROOT` set, the build verifies the commit and exact diff before and after compilation. It does not reset or patch your checkout.

Run the fast tests without a compiler from the repository root.

```sh
node --test --test-concurrency=1 plugins/craft-kit/build.test.mjs plugins/craft-kit/engine-build.test.mjs
```
