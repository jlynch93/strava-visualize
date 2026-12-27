/* Reading a printed training plan out of a PDF. The plan importer loads PDF.js
   on demand, so the 1.7 MB library never costs a page load. Text extraction
   only; the review screen and the model call live in experience.js. */
(function (root) {
  const WORKER_URL = "/vendor/pdf.worker.min.mjs";
  let library = null;

  // PDF.js is an ES module; importing it on demand keeps it out of the initial
  // load. The worker is same-origin, which the app's CSP allows.
  async function pdfjs() {
    if (library) return library;
    const module = await import("/vendor/pdf.min.mjs");
    module.GlobalWorkerOptions.workerSrc = WORKER_URL;
    library = module;
    return module;
  }

  // A page with almost no extractable text is a scan or a picture: it has to be
  // rendered and read as an image instead.
  const MIN_PAGE_CHARACTERS = 40;
  function pageIsScanned(text) {
    return String(text || "").replace(/\s+/g, "").length < MIN_PAGE_CHARACTERS;
  }

  // Groups a page's text items into lines by their vertical position and reads
  // each line left to right. PDF.js hands back items in no reliable order, and
  // a plan is a table: without this the model gets its cells shuffled.
  function pageText(content) {
    const items = (content?.items || []).filter((item) => typeof item.str === "string" && item.str.trim());
    const lines = new Map();
    for (const item of items) {
      const transform = Array.isArray(item.transform) ? item.transform : [0, 0, 0, 0, 0, 0];
      // Round to 3px so a row's cells group together without merging rows.
      const key = Math.round(transform[5] / 3);
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push({ x: transform[4], str: item.str });
    }
    return [...lines.entries()]
      .sort(([first], [second]) => second - first)
      .map(([, cells]) => cells.sort((left, right) => left.x - right.x).map((cell) => cell.str).join("  "))
      .join("\n")
      .replace(/[ \t]{3,}/g, "  ")
      .trim();
  }

  // Reads one PDF into per-page text. Pages past the limit are reported so the
  // runner can import the rest separately rather than silently losing them.
  async function readPdfPages(bytes, { maxPages = 14, onProgress } = {}) {
    const pdfjsLib = await pdfjs();
    const document = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: true }).promise;
    const total = document.numPages;
    const pages = [];
    for (let index = 1; index <= Math.min(total, maxPages); index++) {
      const page = await document.getPage(index);
      const text = pageText(await page.getTextContent());
      pages.push({ index, text, scanned: pageIsScanned(text), page });
      onProgress?.({ index, total, scanned: pages[pages.length - 1].scanned });
    }
    return { pages, total, truncated: total > pages.length };
  }

  // Renders a scanned page to a JPEG data URL at about 2000 px wide, which is
  // what a vision model needs to read a printed table.
  async function renderPageImage(page, { width = 2000, quality = 0.85 } = {}) {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    return canvas.toDataURL("image/jpeg", quality);
  }

  const api = { MIN_PAGE_CHARACTERS, pageIsScanned, pageText, readPdfPages, renderPageImage, pdfjs };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PdfPlanImport = api;
})(typeof globalThis !== "undefined" ? globalThis : this);