/**
 * pdf.js (v5+) fetches CMaps, standard fonts and WebAssembly decoders through
 * one `BinaryDataFactory` whose `fetch({kind, filename})` is asked for each by
 * name. The app has no network, so every resource is served from the base64
 * maps that build.mjs embeds in the page.
 */

const decode = (encoded) => Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));

const nonEmpty = (map) => map && typeof map === "object" && Object.keys(map).length > 0;

/**
 * @param {{fonts?:object, cmaps?:object, wasm?:object}} assets  filename -> base64
 * @returns {Function|undefined} undefined when no asset map is present
 */
export function createBinaryDataFactory({ fonts, cmaps, wasm }) {
  if (!nonEmpty(fonts) && !nonEmpty(cmaps) && !nonEmpty(wasm)) return undefined;
  const maps = { standardFontDataUrl: fonts, cMapUrl: cmaps, wasmUrl: wasm };
  return class BinaryDataFactory {
    async fetch({ kind, filename }) {
      const encoded = maps[kind]?.[filename];
      if (typeof encoded !== "string") throw new Error(`Missing embedded ${kind} resource: ${filename}`);
      return decode(encoded);
    }
  };
}

/** Document parameters shared by the worker and the main-thread fallback. */
export function binaryDataOptions({ fonts, cmaps, wasm }) {
  const options = { useSystemFonts: !nonEmpty(fonts) };
  const BinaryDataFactory = createBinaryDataFactory({ fonts, cmaps, wasm });
  if (BinaryDataFactory) options.BinaryDataFactory = BinaryDataFactory;
  if (nonEmpty(cmaps)) options.cMapPacked = true;
  return options;
}
