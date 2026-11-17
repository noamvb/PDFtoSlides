/**
 * "Editable text" mode, observed from the outside: drive the built app, save
 * the .pptx it downloads, and read the slide XML and the page picture back.
 *
 * Fixtures (hand-written base-14 PDFs, no embedded fonts):
 *  - editable-text.pdf   Letter; five text runs, a red and a blue rectangle.
 *  - editable-scan.pdf    a bare picture page, and a picture with a hidden OCR text layer.
 *  - editable-rotated.pdf  page 1 is /Rotate 90; page 2 mixes 36pt, 8pt, a
 *    vertical run and a 45-degree run.
 */

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  ensureBuild, launchBrowser, newAppPage, assertNoErrors, queue, convertAndSave,
  tempDir, cleanupDir, unzip,
} from "./helpers.mjs";

const EMU = 914400;
const STRINGS = ["Quarterly Report Alpha", "Second line beta", "mono gamma 123", "Caption delta", "Fancy epsilon"];
const SETTINGS_KEY = "pdf-to-slides:settings:v1";

const decode = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** Native text shapes of one slide: text, position/size in inches, font size in pt, rotation in degrees. */
function textBoxes(xml) {
  return [...xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)].map(([sp]) => {
    const off = sp.match(/<a:off x="(-?\d+)" y="(-?\d+)"/);
    const ext = sp.match(/<a:ext cx="(\d+)" cy="(\d+)"/);
    return {
      text: [...sp.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decode(m[1])).join(""),
      x: Number(off[1]) / EMU, y: Number(off[2]) / EMU, w: Number(ext[1]) / EMU, h: Number(ext[2]) / EMU,
      size: Number(sp.match(/sz="(\d+)"/)[1]) / 100,
      rot: Number(sp.match(/<a:xfrm(?: rot="(-?\d+)")?/)[1] ?? 0) / 60000,
      bold: /\bb="1"/.test(sp), italic: /\bi="1"/.test(sp),
      face: sp.match(/<a:latin typeface="([^"]+)"/)?.[1],
    };
  });
}

function slidesOf(buf) {
  const entries = unzip(buf);
  const names = [...entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));
  const presentation = entries.get("ppt/presentation.xml").toString("utf8");
  const size = presentation.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  return {
    entries,
    widthIn: Number(size[1]) / EMU, heightIn: Number(size[2]) / EMU,
    slides: names.map((n) => entries.get(n).toString("utf8")),
  };
}

const pictures = (xml) => (xml.match(/<p:pic\b/g) ?? []).length;

function firstImage(entries) {
  const name = [...entries.keys()].filter((n) => /^ppt\/media\/.+\.(jpe?g|png)$/i.test(n)).sort()[0];
  assert.ok(name, "the deck contains no slide image");
  return entries.get(name);
}

/** Dark-pixel count and sampled colour of regions of the page picture; regions are in PDF points, top-left origin. */
async function probeImage(page, bytes, pageWidthPt, regions, points) {
  return page.evaluate(async ([arr, widthPt, regs, pts]) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(arr)]));
    const cv = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const k = bmp.width / widthPt;
    const dark = regs.map(([x0, y0, x1, y1]) => {
      const { data } = ctx.getImageData(Math.floor(x0 * k), Math.floor(y0 * k), Math.ceil((x1 - x0) * k), Math.ceil((y1 - y0) * k));
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 110 && data[i + 1] < 110 && data[i + 2] < 110) n += 1;
      return n;
    });
    const colours = pts.map(([x, y]) => [...ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data.slice(0, 3)]);
    return { dark, colours };
  }, [Array.from(bytes), pageWidthPt, regions, points]);
}

// Letter page, y measured from the top: baselines 700/650/620/550 become 92/142/172/242.
const TITLE_REGION = [70, 70, 300, 98];
const CAPTION_REGION = [70, 228, 200, 247];
const RED_POINT = [172, 362];
const BLUE_POINT = [350, 362];

describe("editable text mode", { timeout: 300000 }, () => {
  let browser;
  let dir;

  before(async () => {
    ensureBuild();
    browser = await launchBrowser();
    dir = await tempDir();
  });
  after(async () => {
    await browser?.close();
    await cleanupDir(dir);
  });

  /** Open the app, optionally forcing the main-thread fallback, and record which path converts. */
  async function open({ fallback = false } = {}) {
    const { page, errors } = await newAppPage(browser);
    await page.evaluate((disableWorkers) => {
      window.__convertMessages = 0;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message?.type === "convert") window.__convertMessages += 1;
        return post.call(this, message, ...rest);
      };
      if (disableWorkers) window.Worker = class { constructor() { throw new Error("workers disabled for test"); } };
    }, fallback);
    return { page, errors };
  }

  async function convert(page, name, { mode, format } = {}) {
    await queue(page, [name]);
    if (format) await page.selectOption("#format", format);
    if (mode) await page.selectOption("#text-mode", mode);
    const out = `${dir}/${Math.random().toString(36).slice(2)}.pptx`;
    await convertAndSave(page, out);
    return slidesOf(await readFile(out));
  }

  test("1. default mode keeps one picture, no text boxes, and the text pixels are in the picture", async () => {
    const { page, errors } = await open();
    assert.equal(await page.inputValue("#text-mode"), "image");
    const deck = await convert(page, "editable-text.pdf");
    assert.equal(deck.slides.length, 1);
    assert.equal(pictures(deck.slides[0]), 1);
    assert.equal(textBoxes(deck.slides[0]).length, 0);
    assert.ok(!deck.slides[0].includes("<a:t>"));
    const { dark } = await probeImage(page, firstImage(deck.entries), 612, [TITLE_REGION, CAPTION_REGION], []);
    assert.ok(dark[0] > 100 && dark[1] > 50, `the text should be painted into the picture: ${dark}`);
    assertNoErrors(errors);
    await page.close();
  });

  test("2. editable mode (worker) writes the exact strings as native text at the right place and size", async () => {
    const { page, errors } = await open();
    const deck = await convert(page, "editable-text.pdf", { mode: "editable" });
    assert.equal(await page.evaluate(() => window.__convertMessages), 1, "the Web Worker should have converted");
    const boxes = textBoxes(deck.slides[0]);
    assert.deepEqual(boxes.map((b) => b.text).sort(), [...STRINGS].sort());
    const by = Object.fromEntries(boxes.map((b) => [b.text, b]));
    assert.equal(pictures(deck.slides[0]), 1);
    const title = by["Quarterly Report Alpha"];
    assert.equal(title.size, 24);
    assert.ok(Math.abs(title.x - 1) < 0.01, `title x ${title.x}`);
    assert.ok(Math.abs(title.y - (92 - 0.905 * 24) / 72) < 0.02, `title y ${title.y}`);
    assert.ok(title.w > 1 && title.h > 0.2, `title box ${title.w}x${title.h}`);
    assert.equal(by["Second line beta"].size, 12);
    assert.equal(by["mono gamma 123"].size, 10);
    assert.ok(by["Second line beta"].y > title.y && by["Caption delta"].y > by["mono gamma 123"].y);
    assert.equal(by["mono gamma 123"].face, "Courier New");
    assert.equal(by["Second line beta"].face, "Times New Roman");
    assert.ok(by["Caption delta"].bold && !by["Caption delta"].italic);
    assert.ok(by["Fancy epsilon"].bold && by["Fancy epsilon"].italic);
    assertNoErrors(errors);
    await page.close();
  });

  test("3. editable mode (main-thread fallback) matches the worker's strings, positions and sizes", async () => {
    const worker = await open();
    const fromWorker = textBoxes((await convert(worker.page, "editable-text.pdf", { mode: "editable" })).slides[0]);
    await worker.page.close();
    const { page, errors } = await open({ fallback: true });
    const fromFallback = textBoxes((await convert(page, "editable-text.pdf", { mode: "editable" })).slides[0]);
    assert.equal(await page.evaluate(() => window.__convertMessages), 0, "the worker must not have been used");
    assert.equal(fromFallback.length, STRINGS.length);
    assert.deepEqual(fromFallback, fromWorker);
    assertNoErrors(errors);
    await page.close();
  });

  test("4. editable background keeps the graphics and loses the text ink that image mode has", async () => {
    const regions = [TITLE_REGION, CAPTION_REGION];
    const { page, errors } = await open();
    const image = await convert(page, "editable-text.pdf", { format: "png" });
    const control = await probeImage(page, firstImage(image.entries), 612, regions, [RED_POINT, BLUE_POINT]);
    await page.click("#clear-all");
    const editable = await convert(page, "editable-text.pdf", { mode: "editable" });
    const probe = await probeImage(page, firstImage(editable.entries), 612, regions, [RED_POINT, BLUE_POINT]);
    assert.ok(control.dark[0] > 100 && control.dark[1] > 50, `positive control lacks text ink: ${control.dark}`);
    assert.deepEqual(control.colours, [[255, 0, 0], [0, 0, 255]]);
    assert.ok(probe.colours[0][0] > 235 && probe.colours[0][1] < 25 && probe.colours[1][2] > 235 && probe.colours[1][0] < 25, `graphics lost: ${probe.colours}`);
    assert.ok(probe.dark[0] <= control.dark[0] * 0.02 && probe.dark[1] <= control.dark[1] * 0.02, `text ink remains: ${probe.dark} vs ${control.dark}`);
    assert.equal(textBoxes(editable.slides[0]).length, STRINGS.length);
    assertNoErrors(errors);
    await page.close();
  });

  test("5. raster-only PDFs convert with their pictures and no invented text", async () => {
    const { page, errors } = await open();
    // Probe check: the same extractor finds text boxes where text really exists.
    const text = await convert(page, "editable-text.pdf", { mode: "editable" });
    assert.equal(textBoxes(text.slides[0]).length, STRINGS.length);
    await page.click("#clear-all");
    // editable-scan.pdf: page 1 is a bare picture, page 2 a picture with a hidden (render mode 3) OCR layer.
    const scan = await convert(page, "editable-scan.pdf", { mode: "editable" });
    assert.equal(scan.slides.length, 2);
    for (const xml of scan.slides) {
      assert.equal(pictures(xml), 1);
      assert.equal(textBoxes(xml).length, 0);
      assert.ok(!xml.includes("<a:t>"));
    }
    assert.ok(firstImage(scan.entries).length > 500);
    await page.click("#clear-all");
    // raster-image.pdf has two real caption lines over a photo: the photo stays, only the captions become text.
    const photo = await convert(page, "raster-image.pdf", { mode: "editable" });
    assert.equal(photo.slides.length, 2);
    for (const xml of photo.slides) {
      assert.equal(pictures(xml), 1);
      assert.equal(textBoxes(xml).length, 2);
    }
    assert.ok(firstImage(photo.entries).length > 1000);
    assertNoErrors(errors);
    await page.close();
  });

  test("cropped and off-edge text stays visible as a picture in both conversion paths", async () => {
    for (const fallback of [false, true]) {
      const decks = {};
      for (const mode of ["image", "editable"]) {
        const { page, errors } = await open({ fallback });
        try {
          const deck = await convert(page, "editable-cropped.pdf", { mode, format: "png" });
          assert.equal(deck.slides.length, 2);
          assert.ok(deck.slides.every((slide) => pictures(slide) === 1));
          assert.ok(deck.slides.every((slide) => textBoxes(slide).length === 0));
          decks[mode] = [...deck.entries]
            .filter(([name]) => /^ppt\/media\/.+\.png$/.test(name))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, bytes]) => bytes);
          assert.equal(decks[mode].length, 2);
          const { dark } = await probeImage(page, firstImage(deck.entries), 512, [[0, 60, 250, 105]], []);
          assert.ok(dark[0] > 100, "the visible part of the cropped text must remain in the picture");
          assertNoErrors(errors);
        } finally {
          await page.close();
        }
      }
      assert.deepEqual(decks.editable, decks.image, "editable fallback must preserve both page pictures exactly");
    }
  });

  test("6. the setting persists across reloads and old stored settings default to image", async () => {
    const { page, errors } = await open();
    await page.selectOption("#text-mode", "editable");
    assert.equal(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), SETTINGS_KEY)).textMode, "editable");
    await page.reload();
    assert.equal(await page.inputValue("#text-mode"), "editable");
    await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ quality: "standard", format: "png", optimize: false })), SETTINGS_KEY);
    await page.reload();
    assert.equal(await page.inputValue("#text-mode"), "image");
    assert.equal(await page.inputValue("#format"), "png");
    await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ textMode: "bogus" })), SETTINGS_KEY);
    await page.reload();
    assert.equal(await page.inputValue("#text-mode"), "image");
    assertNoErrors(errors);
    await page.close();
  });

  test("7. rotated pages and mixed sizes give bounded, correctly turned text boxes", async () => {
    const { page, errors } = await open();
    const deck = await convert(page, "editable-rotated.pdf", { mode: "editable" });
    assert.equal(deck.slides.length, 2);
    const [first, second] = deck.slides.map(textBoxes);
    const find = (boxes, text) => boxes.find((b) => b.text === text) ?? assert.fail(`missing "${text}"`);
    assert.deepEqual(first.map((b) => b.text).sort(), ["Lower text eta", "Rotated page zeta"]);
    assert.deepEqual(second.map((b) => b.text).sort(), ["Big Title theta", "Diagonal lambda", "Vertical kappa", "tiny print iota"]);
    for (const box of [...first, ...second]) {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      assert.ok(cx > 0 && cx < deck.widthIn && cy > 0 && cy < deck.heightIn, `${box.text} centre is off the slide`);
      assert.ok(box.w > 0 && box.h > 0 && box.w < deck.widthIn && box.h < deck.heightIn, `${box.text} size ${box.w}x${box.h}`);
      assert.ok(box.size >= 1 && box.size <= 400);
    }
    assert.equal(find(first, "Rotated page zeta").rot, 90);
    assert.equal(find(first, "Rotated page zeta").size, 20);
    assert.equal(find(second, "Vertical kappa").rot, 270);
    assert.equal(find(second, "Diagonal lambda").rot, 315);
    assert.equal(find(second, "Big Title theta").rot, 0);
    assert.equal(find(second, "Big Title theta").size, 36);
    assert.equal(find(second, "tiny print iota").size, 8);
    assertNoErrors(errors);
    await page.close();
  });
});
