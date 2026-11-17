import assert from "node:assert/strict";
import { test } from "node:test";
import { inferFont, layoutRuns, locateRun, multiplyMatrix, placeRun } from "../../src/core/textLayout.js";

const near = (actual, expected, tolerance = 0.001) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

const LETTER = { widthPt: 612, heightPt: 792 };
const FULL = { x: 0, y: 0, w: 8.5, h: 11 };
const UPRIGHT = [1, 0, 0, -1, 0, 792];

test("multiplyMatrix applies the right-hand matrix first", () => {
  assert.deepEqual(multiplyMatrix([2, 0, 0, 3, 10, 20], [1, 0, 0, 1, 5, 5]), [2, 0, 0, 3, 20, 35]);
});

test("locateRun finds the baseline start and font size of upright text", () => {
  const run = locateRun({ str: "Hi", transform: [24, 0, 0, 24, 72, 700], width: 30 }, UPRIGHT);
  assert.equal(run.x, 72);
  assert.equal(run.y, 92);
  assert.equal(run.fontSize, 24);
  assert.equal(run.angle, 0);
  assert.equal(run.width, 30);
});

test("locateRun follows page rotation", () => {
  const run = locateRun({ str: "Hi", transform: [20, 0, 0, 20, 72, 700], width: 30 }, [0, 1, 1, 0, 0, 0]);
  assert.equal(run.x, 700);
  assert.equal(run.y, 72);
  near(run.angle, Math.PI / 2);
});

test("locateRun refuses mirrored, empty and non-finite text", () => {
  assert.equal(locateRun({ str: "x", transform: [12, 0, 0, -12, 1, 1], width: 5 }, UPRIGHT), null);
  assert.equal(locateRun({ str: "x", transform: [0, 0, 0, 0, 1, 1], width: 5 }, UPRIGHT), null);
  assert.equal(locateRun({ str: "x", transform: [12, 0, 0, 12, NaN, 1], width: 5 }, UPRIGHT), null);
  assert.equal(locateRun({ str: "x", transform: [12, 0, 0, 12, 1, 1], width: Infinity }, UPRIGHT), null);
});

test("placeRun puts the top of the box an ascent above the baseline, in inches", () => {
  const run = locateRun({ str: "Hi", transform: [24, 0, 0, 24, 72, 700], width: 200 }, UPRIGHT);
  const box = placeRun(run, LETTER, FULL);
  assert.equal(box.x, 1);
  near(box.y, (92 - 0.905 * 24) / 72);
  near(box.w, 200 / 72);
  near(box.h, (24 * 1.15) / 72);
  assert.equal(box.fontSize, 24);
  assert.equal(box.rotate, 0);
});

test("placeRun scales sizes and offsets onto a smaller, centred page image", () => {
  const run = locateRun({ str: "Hi", transform: [24, 0, 0, 24, 72, 700], width: 200 }, UPRIGHT);
  const box = placeRun(run, LETTER, { x: 1, y: 0.5, w: 4.25, h: 5.5 });
  assert.equal(box.fontSize, 12);
  assert.equal(box.x, 1.5);
  near(box.y, 0.5 + (92 - 0.905 * 24) / 72 / 2);
});

test("a rotated box keeps the baseline start where the PDF put it", () => {
  const run = locateRun({ str: "Up", transform: [0, 14, -14, 0, 300, 100], width: 60 }, UPRIGHT);
  near(run.angle, -Math.PI / 2);
  const box = placeRun(run, LETTER, FULL);
  assert.equal(box.rotate, 270);
  // Undo the rotation about the box centre to recover the baseline start (inches).
  const lx = box.w / 2;
  const ly = box.h / 2 - (0.905 * 14) / 72;
  const theta = (box.rotate * Math.PI) / 180;
  const originX = box.x + box.w / 2 - (lx * Math.cos(theta) - ly * Math.sin(theta));
  const originY = box.y + box.h / 2 - (lx * Math.sin(theta) + ly * Math.cos(theta));
  near(originX, 300 / 72);
  near(originY, 692 / 72);
});

test("placeRun drops text outside the page and bounds degenerate sizes", () => {
  const off = locateRun({ str: "x", transform: [12, 0, 0, 12, 900, 100], width: 20 }, UPRIGHT);
  assert.equal(placeRun(off, LETTER, FULL), null);
  const tiny = locateRun({ str: "x", transform: [0.2, 0, 0, 0.2, 72, 700], width: 0 }, UPRIGHT);
  const box = placeRun(tiny, LETTER, FULL);
  assert.equal(box.fontSize, 1);
  assert.ok(box.w > 0 && box.h > 0);
  const wide = locateRun({ str: "x", transform: [12, 0, 0, 12, 72, 700], width: 99999 }, UPRIGHT);
  assert.ok(placeRun(wide, LETTER, FULL).w <= 17);
});

test("layoutRuns carries text and font through and skips off-page runs", () => {
  const font = { fontFace: "Arial", bold: true, italic: false };
  const on = { ...locateRun({ str: "keep", transform: [12, 0, 0, 12, 72, 700], width: 30 }, UPRIGHT), font };
  const off = { ...locateRun({ str: "gone", transform: [12, 0, 0, 12, -500, 700], width: 30 }, UPRIGHT), font };
  const boxes = layoutRuns([on, off], LETTER, FULL);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].text, "keep");
  assert.equal(boxes[0].bold, true);
});

test("inferFont maps PDF font names to a lookalike family, weight and slant", () => {
  assert.deepEqual(inferFont("ABCDEF+Times-BoldItalic", "serif"), { fontFace: "Times New Roman", bold: true, italic: true });
  assert.deepEqual(inferFont("Helvetica-Oblique", "sans-serif"), { fontFace: "Arial", bold: false, italic: true });
  assert.deepEqual(inferFont("Courier", "monospace"), { fontFace: "Courier New", bold: false, italic: false });
  assert.equal(inferFont("Arial-BoldMT", "sans-serif").bold, true);
  assert.equal(inferFont("NotoSans-Regular", "serif").fontFace, "Arial");
  assert.equal(inferFont("DejaVuSerif", "serif").fontFace, "Times New Roman");
  assert.equal(inferFont("", undefined).fontFace, "Arial");
});
