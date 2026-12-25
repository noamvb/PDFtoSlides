import assert from "node:assert/strict";
import { test } from "node:test";
import { captureWarnings, describeWarning } from "../../src/core/warnings.js";

test("pdf.js warnings about lost content are described", () => {
  const image = describeWarning('Warning: Unable to decode image "img_p0_1": "JpxError: bad".');
  const font = describeWarning('Warning: Font "F9" is not available -- attempting to fallback to a default font.');
  assert.match(image, /image/i);
  assert.match(font, /font/i);
  assert.match(describeWarning('Warning: getOperatorList - ignoring XObject: "FormatError: x".'), /missing/i);
  assert.match(describeWarning('Warning: FormatError: Required "loca" table is not found'), /missing/i);
});

test("every pdf.js 4.10 message for skipped content is described", () => {
  for (const message of [
    'Invalid stream: "FormatError: x"',
    'Filter "FooDecode" is not supported.',
    'getContentStream - ignoring sub-stream (5R): "FormatError: x".',
    'parseShading - ignoring shading: "FormatError: x".',
    'handleTilingType - ignoring pattern: "FormatError: x".',
    'getOperatorList - ignoring operator: 19',
    'getOperatorList - ignoring annotation data during "page 0" task: "x".',
    '_parsedAnnotations: "x".',
    'Skipping command re: expected 4 args, but received 1 args.',
    'getAllPageDicts - Skipping invalid first page: "x".',
    'ensureStateFont: "FormatError: x".',
    'Font file is empty in "A" (g_f1)',
    'Type3 font resource "a" is not available.',
    'Type3 character "a" is not available.',
    'getPathGenerator - ignoring character: "x".',
    "JPEG ran out of data -- ignoring the rest of the image data.",
  ]) assert.notEqual(describeWarning(`Warning: ${message}`), null, message);
});

test("pdf.js recovering or restyling is not reported", () => {
  for (const message of [
    "Indexing all PDF objects",
    'getTransferableImage - failed: "x".',
    'getTextContent - ignoring XObject: "x".',
    'getOperatorList - ignoring ExtGState: "x".',
    'parseColorSpace - ignoring ColorSpace: "x".',
    'Empty "FlateDecode" stream.',
    "Unterminated string",
  ]) assert.equal(describeWarning(`Warning: ${message}`), null, message);
});

test("harmless pdf.js chatter is ignored", () => {
  assert.equal(describeWarning("Warning: Setting up fake worker."), null);
  assert.equal(describeWarning("Warning: TT: undefined function: 32"), null);
  assert.equal(describeWarning("hello"), null);
  assert.equal(describeWarning({}), null);
});

test("captureWarnings collects each kind once and restores console.log", () => {
  const passed = [];
  const fake = { log: (line) => passed.push(line) };
  const original = fake.log;
  const found = new Set();
  const restore = captureWarnings(found, fake);
  fake.log("Warning: Dependent image isn't ready yet");
  fake.log('Warning: Unable to decode image "a": "b".');
  restore();
  assert.equal(found.size, 1);
  assert.equal(passed.length, 2);
  assert.equal(fake.log, original);
});
