/**
 * pdf.js does not fail a page when an image or font cannot be read: it logs a
 * warning and draws the page without it. These rules turn those warnings into
 * something the result screen can say.
 */

const IMAGE = "Some images couldn't be read and are missing from the slides.";
const FONT = "A font couldn't be loaded, so some text may be missing or look different.";
const CONTENT = "Some page content couldn't be read and may be missing.";
export const XFA_WARNING =
  "This is an XFA form, which can't be drawn here: the slides may show a placeholder instead of the form.";

// Matched against pdf.js 4.10.38. Listed: it gave up on something and drew the
// page without it. Left out: it recovered, swapped a style (colour space, blend
// mode, mask) or was reading metadata, outlines or text extraction.
const RULES = [
  [/^(Unable to decode (inline )?image|Dependent image isn't ready|Image exceeded maximum|Image dimensions are missing)/, IMAGE],
  [/-- ignoring the rest of the image data\.$/, IMAGE],
  [/^(Font ".*" is not available|Font file is empty|loadFont - |translateFont - fetching|Error during font loading|Failed to load font|Failed to compile font|buildFontPaths - ignoring)/, FONT],
  [/^(Type3 font resource .* is not available|Type3 character .* is not available|getPathGenerator - ignoring)/, FONT],
  [/^(Invalid stream: |Filter ".*" is not supported|getContentStream - ignoring|getAllPageDicts - Skipping)/, CONTENT],
  [/^(getOperatorList - ignoring (XObject|Shading|operator|annotation|errors during)|Skipping command |ensureStateFont: )/, CONTENT],
  [/^(parseShading - ignoring|handleTilingType - ignoring|_parsedAnnotations: |\w*Error: )/, CONTENT],
];

/** @returns {string|null} what to tell the user about one console line */
export function describeWarning(line) {
  if (typeof line !== "string" || !line.startsWith("Warning: ")) return null;
  const text = line.slice("Warning: ".length);
  return RULES.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/**
 * pdf.js only reports these through console.log, so listen there.
 * @param {Set<string>} found  receives the descriptions
 * @returns {() => void}  stops listening
 */
export function captureWarnings(found, target = console) {
  const original = target.log;
  target.log = (...args) => {
    const description = describeWarning(args[0]);
    if (description) found.add(description);
    original.apply(target, args);
  };
  return () => { target.log = original; };
}
