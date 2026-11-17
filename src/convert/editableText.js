import { inferFont, locateRun, placeRun } from "../core/textLayout.js";

const normalize = (text) => text.normalize("NFKC").replace(/\s+/g, "");

/**
 * Decide whether a page's text can become native text boxes, and if so how to
 * leave it out of the page picture.
 *
 * pdf.js's `operationsFilter` lets the renderer skip individual painting
 * operators, so the picture keeps every graphic and image and only the glyph
 * draws are dropped. That is only safe when each drawn glyph is also reported
 * by `getTextContent`; otherwise a glyph would vanish with no text box to
 * replace it. The page therefore stays a plain picture when:
 *  - the drawn glyph count and the extracted character count disagree, or
 *  - any text is invisible (render mode 3, e.g. a scan's OCR layer) or is used
 *    as a clipping path (modes 4-7), since a box would show or hide it wrongly, or
 *  - an item cannot be located or placed (mirrored, degenerate or off-edge text).
 *
 * @param {object} page   pdf.js page proxy
 * @param {object} OPS    pdf.js operator codes
 * @returns {Promise<{runs:object[], operationsFilter:Function|undefined, reason?:string}>}
 *   `runs` is null when the page must stay a picture.
 */
export async function planEditableText(page, OPS) {
  const glyphOps = new Set(
    [OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]
      .filter((code) => code !== undefined),
  );
  const keep = (reason) => ({ runs: null, operationsFilter: undefined, reason });

  const { fnArray, argsArray } = await page.getOperatorList();
  const pushes = new Set([OPS.save, OPS.paintFormXObjectBegin, OPS.beginAnnotation]);
  const pops = new Set([OPS.restore, OPS.paintFormXObjectEnd, OPS.endAnnotation]);
  const stack = [];
  let mode = 0;
  let drawn = 0;
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    if (pushes.has(fn)) stack.push(mode);
    else if (pops.has(fn)) mode = stack.pop() ?? 0;
    else if (fn === OPS.setTextRenderingMode) mode = argsArray[i][0];
    else if (glyphOps.has(fn)) {
      const glyphs = argsArray[i][0];
      if (!Array.isArray(glyphs)) return keep("unreadable text operator");
      const count = glyphs.reduce((n, g) => n + (typeof g?.unicode === "string" ? normalize(g.unicode).length : 0), 0);
      if (count === 0) continue;
      if (mode === 3) return keep("invisible text (e.g. an OCR layer)");
      if (mode >= 4) return keep("text used as a clipping path");
      drawn += count;
    }
  }

  const content = await page.getTextContent();
  const viewport = page.getViewport({ scale: 1 });
  const pageSize = { widthPt: viewport.width, heightPt: viewport.height };
  const placement = { x: 0, y: 0, w: viewport.width / 72, h: viewport.height / 72 };
  const runs = [];
  let extracted = 0;
  for (const item of content.items) {
    if (typeof item.str !== "string") continue;
    const letters = normalize(item.str).length;
    if (letters === 0) continue;
    extracted += letters;
    const located = locateRun(item, viewport.transform);
    // A baseline outside the crop can still have visible glyphs inside it.
    // Refuse suppression unless every run will receive a replacement box.
    if (!located || !placeRun(located, pageSize, placement)) return keep("text that could not be placed");
    const style = content.styles[item.fontName];
    let name = "";
    try { name = page.commonObjs.get(item.fontName)?.name ?? ""; } catch { /* font not resolved */ }
    runs.push({ ...located, font: inferFont(name, style?.fontFamily) });
  }
  if (extracted !== drawn) return keep("text that could not be matched to what is drawn");

  const operationsFilter = drawn > 0
    ? (index, list) => !glyphOps.has(list.fnArray[index])
    : undefined;
  return { runs, operationsFilter };
}
