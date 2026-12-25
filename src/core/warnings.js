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

const RULES = [
  [/^(Unable to decode (inline )?image|Dependent image isn't ready|Image exceeded maximum|Image dimensions are missing)/, IMAGE],
  [/^(Font ".*" is not available|loadFont - |translateFont - fetching|Error during font loading|Failed to load font|Failed to compile font|buildFontPaths - ignoring)/, FONT],
  [/^(getOperatorList - ignoring (XObject|Shading|errors during)|\w*Error: )/, CONTENT],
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
