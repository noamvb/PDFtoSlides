import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { assertNoErrors, ensureBuild, fixture, launchBrowser, newAppPage } from "./helpers.mjs";

let browser;
before(async () => { ensureBuild(); browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

/** A one-page PDF built in memory, so each kind of damage is visible here. */
function pdf({ font = "/F1", image, catalog = "" } = {}) {
  const content = `BT ${font} 24 Tf 20 100 Td (Hello) Tj ET${image ? " q 100 0 0 100 20 20 cm /Im1 Do Q" : ""}`;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >>${image ? " /XObject << /Im1 6 0 R >>" : ""} >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    image ?? "null",
  ];
  let out = "%PDF-1.7\n";
  const offsets = objects.map((body, index) => {
    const offset = out.length;
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { name: "made-up.pdf", mimeType: "application/pdf", buffer: Buffer.from(out, "latin1") };
}

const brokenImage = "<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /ColorSpace /DeviceRGB "
  + "/BitsPerComponent 8 /Filter /DCTDecode /Length 10 >>\nstream\nnot a jpeg\nendstream";

const modes = {
  worker: () => {},
  // No OffscreenCanvas: the page does the conversion itself.
  "main thread": () => { window.OffscreenCanvas = undefined; },
};

async function ready(page, file) {
  await page.setInputFiles("#file-input", file);
  await page.waitForFunction(() => !document.querySelector(".badge.busy") && !document.querySelector("#convert").disabled);
}

async function convert(page) {
  await page.click("#convert");
  await page.locator("#results-card").waitFor({ state: "visible", timeout: 60000 });
  return {
    title: await page.locator("#result-title").textContent(),
    detail: await page.locator("#result-detail").textContent(),
    row: await page.locator("#filelist li .f-meta").first().textContent(),
  };
}

async function withPage(run) {
  const { page, errors } = await newAppPage(browser);
  try {
    await run(page, errors);
  } finally {
    await page.close();
  }
}

describe("incomplete or failed conversions say so", { timeout: 180000 }, () => {
  for (const [mode, setup] of Object.entries(modes)) {
    for (const [what, options, expected] of [
      ["a broken image", { image: brokenImage }, /image/i],
      ["a missing font", { font: "/F9" }, /font/i],
      ["an XFA form", { catalog: "/AcroForm << /Fields [] /XFA [(template) (<template/>)] >>" }, /XFA/],
    ]) {
      test(`${what} is reported (${mode})`, () => withPage(async (page, errors) => {
        await page.evaluate(setup);
        await ready(page, pdf(options));
        const result = await convert(page);
        assert.equal(result.title, "Converted with warnings");
        assert.match(result.detail, expected);
        assert.match(result.row, expected);
        assertNoErrors(errors);
      }));
    }

    test(`a packaging failure is not blamed on opening the PDF (${mode})`, () => withPage(async (page) => {
      await page.evaluate(setup);
      await page.evaluate(() => {
        const broken = "\n;globalThis.PptxGenJS = class extends globalThis.PptxGenJS {"
          + " constructor() { super(); this.write = async () => { throw new Error('out of memory'); }; } };";
        globalThis.__CONVERTER_WORKER_SRC__ = globalThis.__CONVERTER_WORKER_SRC__.replace(
          /\n;\n(?![\s\S]*\n;\n)/, `${broken}$&`);
        globalThis.__PPTXGEN_SRC__ += broken;
      });
      await ready(page, pdf());
      const result = await convert(page);
      assert.match(result.row, /PowerPoint/);
      assert.doesNotMatch(result.row, /couldn't be opened/);
    }));
  }

  test("a clean file still reads Conversion complete", () => withPage(async (page) => {
    await ready(page, pdf());
    assert.equal((await convert(page)).title, "Conversion complete");
  }));

  test("Cancel still works in a second batch", () => withPage(async (page) => {
    await ready(page, fixture("multi-page.pdf"));
    for (let batch = 1; batch <= 2; batch += 1) {
      await page.click("#convert");
      await page.waitForFunction(() => /Page \d+ of 12/.test(document.querySelector("#prog-what")?.textContent ?? ""));
      assert.equal(await page.locator("#cancel").isDisabled(), false, `Cancel is dead in batch ${batch}`);
      await page.click("#cancel");
      await page.locator("#results-card").waitFor({ state: "visible", timeout: 30000 });
      assert.equal(await page.locator("#result-title").textContent(), "Conversion cancelled");
    }
  }));

  test("adding the same file twice says it was skipped", () => withPage(async (page) => {
    await ready(page, fixture("single-page.pdf"));
    await page.setInputFiles("#file-input", fixture("single-page.pdf"));
    await page.locator("#notice").waitFor({ state: "visible", timeout: 2000 });
    assert.match(await page.locator("#notice-text").textContent(), /single-page\.pdf.*already/);
    assert.equal(await page.locator("#filelist li").count(), 1);
  }));

  test("a different file with the same name and size is queued", () => withPage(async (page) => {
    await page.evaluate(() => {
      for (const [text, lastModified] of [["aaaa", 1000], ["bbbb", 2000]]) {
        const data = new DataTransfer();
        data.items.add(new File([text], "same.pdf", { type: "application/pdf", lastModified }));
        const input = document.querySelector("#file-input");
        input.files = data.files;
        input.dispatchEvent(new Event("change"));
      }
    });
    assert.equal(await page.locator("#filelist li").count(), 2);
  }));
});
