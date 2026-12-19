# FilmCraft for Work System

Install `build/filmcraft.zip` to open .fcproj video projects from Work System or the FilmCraft file list. The File and Preview screens run the official FilmCraft 0.21.1 WebAssembly engine on the page canvas. The File screen saves edits to the linked project through the Work System revision and conflict checks. Use Work System to switch projects, close tabs and save. Preview starts on the Program monitor. Use a timeline selection or the playhead for comments.

Media files are separate. Use File > Import to select Work System project files, or drop media from the device. Browser file references depend on the virtual media table. Use Link Media to reconnect offline sources after reopening. The File screen scrolls in narrow tabs so the desktop-sized canvas keeps its controls accessible. For persistent project media and exported files use the bundled Agent skill with authorized workspace paths. Desktop recovery, background render workers, proxy creation, Project Manager and mask tracking are outside this web runtime.

Run `pnpm check`, `pnpm build` and `pnpm run pack` in this folder with the workspace dependencies installed. The build checks the pinned web archive and embeds the engine and audio worklet. FilmCraft is distributed under MIT or Apache-2.0. The package includes its notices, font licenses and the upstream icon attribution.
