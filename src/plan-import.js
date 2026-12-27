// Importing a printed training plan. The browser extracts each PDF page's text
// (or renders a scanned page to an image) and posts it here; this signs the
// request, bounds the upload, calls the model and returns sessions for the
// runner to review. OLLAMA_API_KEY never leaves the Worker.
import { appError, json } from "./http.js";
import { requireUser } from "./auth.js";
import services from "../shared/services.cjs";
import PlanChecks from "../public/plan-checks.js";
import limits from "../shared/analysis-limits.cjs";

const { requestPlanPage } = services;
const { guardedAnalysis } = limits;
const { NO_SESSIONS, MAX_PLAN_DAYS, readPrintedRange, collectSessions, pairWeeklyTotals, checkPlanSessions } = PlanChecks;

// A page of text is a few hundred bytes; an image of a page is a few hundred
// kilobytes. Both bounds keep one upload inside the Worker's request limits.
const MAX_PAGES = 14;
const MAX_TEXT_BYTES = 24_000;
const MAX_IMAGE_BYTES = 3_000_000;
const MAX_REQUEST_BYTES = 12_000_000;
// The rate limiter allows five requests a minute from one client, and this
// holds a slot for the whole import, so the per-page calls need room.
const PAGES_PER_REQUEST = MAX_PAGES;

async function readBoundedText(request, maxBytes) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw appError("That plan is too large to read. Try fewer pages.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw appError("No plan pages were supplied.", 400);
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); throw appError("That plan is too large to read. Try fewer pages.", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

// One page as the model sees it: its text, or the rendered image when the page
// is a scan with almost no text.
function cleanPage(raw, index) {
  if (!raw || typeof raw !== "object") throw appError(`Page ${index + 1} is not readable.`, 400);
  const text = String(raw.text ?? "").slice(0, MAX_TEXT_BYTES);
  const image = typeof raw.image === "string" && raw.image.startsWith("data:image/") ? raw.image : "";
  // Cutting an image short would send the model a broken picture.
  if (image.length > MAX_IMAGE_BYTES) throw appError(`Page ${index + 1} is too large to read as an image. Import a smaller scan.`, 413);
  if (!text.trim() && !image) throw appError(`Page ${index + 1} has no text and no image.`, 400);
  // A page is data. Anything the plan says inside it is part of the plan.
  return { text, image: image || null, scanned: !text.trim() && Boolean(image), index };
}

export async function handlePlanImport(env, request) {
  await requireUser(env, request);
  let input;
  try {
    input = JSON.parse(await readBoundedText(request, MAX_REQUEST_BYTES));
  } catch (error) {
    if (error.status) throw error;
    throw appError("The plan pages are not valid JSON.", 400);
  }
  const pages = Array.isArray(input?.pages) ? input.pages : null;
  if (!pages || !pages.length) throw appError("No plan pages were supplied.", 400);
  if (pages.length > MAX_PAGES) throw appError(`Read ${pages.length} pages; ${MAX_PAGES} is the most at once. Import the rest separately.`, 413);
  const cleaned = pages.map(cleanPage);

  // The printed date range supplies the year, which is what a plan crossing New
  // Year needs. It is read from the pages before any model call. A plan that
  // prints no year is taken to start this year.
  const printedRange = readPrintedRange(cleaned.map((page) => page.text).join("\n"));
  const year = Number.isInteger(input?.year) && input.year >= 1970 && input.year <= 2100 ? input.year : printedRange.year ?? new Date().getUTCFullYear();

  const result = await guardedAnalysis(request, { ...env, ANALYSIS_PER_REQUEST_CALLS: PAGES_PER_REQUEST }, async () => {
    const sessions = [];
    const printedTotals = {};
    const leftOut = [];
    let model = "";
    for (const page of cleaned) {
      // A page with no text is a scan: the rendered image is what the model
      // reads, so the prompt carries no page text for it.
      const answer = await requestPlanPage({ page: { text: page.text, printedRange: printedRange.printed, year }, image: page.image }, env, request.signal);
      model = answer.model;
      // An overview or pace-guide page has no days on it, which is not an error.
      const read = collectSessions(answer.sessions, { year, previous: sessions.at(-1)?.date ?? null });
      if (read.unusable) leftOut.push({ kind: "unusable-date", message: `Page ${page.index + 1}: ${read.unusable} day${read.unusable === 1 ? " has" : "s have"} no date that could be read, so ${read.unusable === 1 ? "it was" : "they were"} left out. Compare that page with your plan.` });
      sessions.push(...read.sessions);
      if (sessions.length > MAX_PLAN_DAYS) throw appError(`That plan has more than ${MAX_PLAN_DAYS} days. Import fewer pages at a time.`, 413);
      Object.assign(printedTotals, pairWeeklyTotals(page.text, read.sessions));
    }
    if (!sessions.length) throw appError(leftOut.length ? "The analysis service returned sessions without usable dates. Try again." : NO_SESSIONS, 502);
    const { issues, weeks } = checkPlanSessions(sessions, { printedTotals, firstDate: sessions[0].date });
    return { sessions, weeks: weeks.map((week) => week.key), issues: [...leftOut, ...issues], printedTotals, printedRange, year, model };
    // A model that cannot answer is the service's problem, not the runner's, so
    // the failure is reported as one the page can retry rather than a server error.
  }).catch((error) => {
    if (error.status) throw error;
    throw appError(error.message || "The plan could not be read. Try again in a moment.", 502);
  });
  return json(result);
}

export { MAX_PAGES, MAX_TEXT_BYTES, MAX_REQUEST_BYTES, PAGES_PER_REQUEST };
