/* Reading a printed training plan out of a PDF. The plan importer loads PDF.js
   on demand, so the 1.7 MB library never costs a page load. Text extraction
   only; the review screen and the model call live in plan-import-ui.js. */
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

  // The page's text in the PDF's own order, one line per printed line. A plan
  // is a grid of day cells and the file stores each cell whole; sorting the text
  // into rows across the page would mix the wrapped lines of neighbouring days,
  // and a workout would lose its pace.
  function pageText(content) {
    return (content?.items || [])
      .filter((item) => typeof item.str === "string")
      .map((item) => `${item.str}${item.hasEOL ? "\n" : ""}`)
      .join("")
      .replace(/[ \t]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{2,}/g, "\n")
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