/**
 * Pure geometry for "Editable text" mode: turn a pdf.js text item into a
 * PowerPoint text box that sits where the original glyphs were drawn.
 *
 * Everything is computed in a y-down frame measured in points from the page's
 * top-left corner (what `page.getViewport({scale:1}).transform` produces, so
 * page rotation is already folded in), then mapped onto the slide.
 */

/** Arial's ascent and default line height, as a fraction of the font size. */
const ASCENT = 0.905;
const LINE_HEIGHT = 1.15;
const MIN_FONT_PT = 1;
const MAX_FONT_PT = 400;

const round = (value, places) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** Multiply two PDF affine matrices (`a` applied after `b`). */
export function multiplyMatrix(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/**
 * Pick a PowerPoint font and weight from a PDF font name (e.g.
 * "ABCDEF+Times-BoldItalic") and pdf.js's generic family. The original face is
 * never embedded, so this is a lookalike, not the same font.
 * @returns {{fontFace:string, bold:boolean, italic:boolean}}
 */
export function inferFont(name = "", generic = "sans-serif") {
  const bold = /bold|black|heavy|semibold|demi/i.test(name);
  const italic = /italic|oblique/i.test(name);
  let fontFace = "Arial";
  if (/courier|mono|consolas|typewriter/i.test(name) || generic === "monospace") {
    fontFace = "Courier New";
  } else if (/times|georgia|garamond|palatino|minion|cambria|(?<!sans[-_ ]?)serif/i.test(name) || (generic === "serif" && !/arial|helvetica|sans/i.test(name))) {
    fontFace = "Times New Roman";
  }
  return { fontFace, bold, italic };
}

/**
 * Where one text item sits on the page.
 *
 * @param {{str:string, transform:number[], width:number}} item  pdf.js text item
 * @param {number[]} viewportTransform  `getViewport({scale:1}).transform`
 * @returns {{str:string, x:number, y:number, angle:number, fontSize:number, width:number}|null}
 *   `x`,`y` is the start of the baseline; `angle` is clockwise radians;
 *   null when the item cannot be placed reliably (mirrored, zero size, NaN).
 */
export function locateRun(item, viewportTransform) {
  const m = multiplyMatrix(viewportTransform, item.transform);
  const fontSize = Math.hypot(m[2], m[3]);
  const angle = Math.atan2(m[1], m[0]);
  const width = Math.abs(item.width);
  const mirrored = m[0] * m[3] - m[1] * m[2] > 0;
  if (![m[4], m[5], fontSize, angle, width].every(Number.isFinite) || fontSize <= 0 || mirrored) return null;
  return { str: item.str, x: m[4], y: m[5], angle, fontSize, width };
}

/**
 * Map a located run onto the slide.
 *
 * The box is unwrapped and zero-inset, so its top-left sits `ASCENT` above the
 * baseline; PowerPoint rotates about the box centre, so the centre is placed
 * rather than the corner.
 *
 * @param {ReturnType<typeof locateRun>} run
 * @param {{widthPt:number, heightPt:number}} page
 * @param {{x:number, y:number, w:number, h:number}} placement  page image on the slide, inches
 * @returns {{x:number,y:number,w:number,h:number,rotate:number,fontSize:number}|null}
 *   inches / points; null when the run starts outside the page. The planner
 *   keeps these pages rasterized because part of the run may still be visible.
 */
export function placeRun(run, page, placement) {
  const toSlide = placement.w / (page.widthPt / 72); // slide size per page size, unitless
  const boxW = Math.min(Math.max(run.width, run.fontSize * 0.1), page.widthPt * 2);
  const boxH = run.fontSize * LINE_HEIGHT;
  const cos = Math.cos(run.angle);
  const sin = Math.sin(run.angle);
  const lx = boxW / 2;
  const ly = (LINE_HEIGHT / 2 - ASCENT) * run.fontSize;
  const cx = run.x + cos * lx - sin * ly;
  const cy = run.y + sin * lx + cos * ly;
  if (run.x < 0 || run.y < 0 || run.x > page.widthPt || run.y > page.heightPt) return null;
  const fontSize = Math.min(Math.max(run.fontSize * toSlide, MIN_FONT_PT), MAX_FONT_PT);
  const degrees = ((run.angle * 180) / Math.PI + 360) % 360;
  const box = {
    x: round(placement.x + ((cx - boxW / 2) / 72) * toSlide, 4),
    y: round(placement.y + ((cy - boxH / 2) / 72) * toSlide, 4),
    w: round((boxW / 72) * toSlide, 4),
    h: round((boxH / 72) * toSlide, 4),
    rotate: round(degrees, 2),
    fontSize: round(fontSize, 2),
  };
  return Object.values(box).every(Number.isFinite) && box.w > 0 && box.h > 0 ? box : null;
}

/**
 * Text boxes for one page, ready for `addTextBoxes`.
 * @param {{str:string, x:number, y:number, angle:number, fontSize:number, width:number, font:object}[]} runs
 */
export function layoutRuns(runs, page, placement) {
  const boxes = [];
  for (const run of runs) {
    const box = placeRun(run, page, placement);
    if (box) boxes.push({ ...box, text: run.str, ...run.font });
  }
  return boxes;
}

/** Add native PowerPoint text boxes (above the page picture) to a PptxGenJS slide. */
export function addTextBoxes(slide, boxes) {
  for (const box of boxes) {
    slide.addText(box.text, {
      x: box.x, y: box.y, w: box.w, h: box.h,
      fontFace: box.fontFace, fontSize: box.fontSize, bold: box.bold, italic: box.italic,
      color: "000000", margin: 0, paraSpaceBefore: 0, paraSpaceAfter: 0,
      align: "left", valign: "top", wrap: false, fit: "none", rotate: box.rotate,
    });
  }
}
