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
