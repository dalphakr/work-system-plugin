// The build prepends the two tables from the pinned archive.
export async function font(url, init) {
  const key = url.replace(/^\.\//, "");
  const hash = Object.hasOwn(paths, key) && paths[key];
  if (!hash || init.integrity !== `sha256-${hash}`)
    throw Error("Unrecognized VectorCraft font.");
  const payload = Uint8Array.from(atob(fonts[hash]), (c) => c.charCodeAt(0));
  const bytes = await new Response(
    new Blob([payload]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== hash)
    throw Error("VectorCraft font failed its integrity check.");
  return new Response(bytes, { headers: { "Content-Type": "font/ttf" } });
}
