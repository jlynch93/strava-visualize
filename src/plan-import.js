// Importing a printed training plan. The browser extracts each PDF page's text
// (or renders a scanned page to an image) and posts it here; this signs the
// request, bounds the upload, calls the model and returns sessions for the
// runner to review. OLLAMA_API_KEY never leaves the Worker.
import { appError, json } from "./http.js";
import { requireUser } from "./auth.js";
import services from "../shared/services.cjs";
import planImport from "../shared/plan-import.cjs";
import limits from "../shared/analysis-limits.cjs";

const { requestPlanPage } = services;
const { guardedAnalysis } = limits;
const { normalizePlanSessions, readPrintedRange, readPrintedDate, resolveYear, checkPlanSessions, readWeeklyTotal, weekKeyFor } = planImport;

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
  const image = typeof raw.image === "string" && raw.image.startsWith("data:image/") ? raw.image.slice(0, MAX_IMAGE_BYTES) : "";
  if (!text.trim() && !image) throw appError(`Page ${index + 1} has no text and no image.`, 400);
  // A page is data. Anything the plan says inside it is part of the plan.
  return { text, image: image || null, scanned: !text.trim() && Boolean(image), index };
}

// A printed date the model returned: "2026-12-28", "12/28" or "Dec 28". The
// year comes from the plan's printed range; a day that jumps backwards past the
// halfway point of the year has crossed into the next year, which is what a
// plan over New Year needs.
function resolvePlanDate(printed, year, previous) {
  const parsed = readPrintedDate(printed);
  if (!parsed) return String(printed || "");
  if (parsed.year) return dateKeyFor(parsed);
  return resolveYear(parsed.month, parsed.day, year, previous) || "";
}

function dateKeyFor({ year, month, day }) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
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
  // Year needs. It is read from the pages before any model call.
  const printedRange = readPrintedRange(cleaned.map((page) => page.text).join("\n"));
  const year = Number.isInteger(input?.year) && input.year >= 1970 && input.year <= 2100 ? input.year : printedRange.year;

  const result = await guardedAnalysis(request, { ...env, ANALYSIS_PER_REQUEST_CALLS: PAGES_PER_REQUEST }, async () => {
    const sessions = [];
    const printedTotals = {};
    let model = "";
    for (const page of cleaned) {
      // A page with no text is a scan: the rendered image is what the model
      // reads, so the prompt carries no page text for it.
      const answer = await requestPlanPage({ page: { text: page.text, printedRange: printedRange.printed, year }, image: page.image }, env, request.signal);
      model = answer.model;
      for (const session of answer.sessions) {
        session.date = resolvePlanDate(session.date, year, sessions.length ? sessions[sessions.length - 1].date : null);
        sessions.push(session);
      }
      const total = readWeeklyTotal(page.text);
      if (total !== null) {
        const first = answer.sessions.find((session) => session.kind === "run" || session.kind === "rest");
        if (first) printedTotals[weekKeyFor(first.date)] = total;
      }
    }
    const normalized = normalizePlanSessions({ sessions });
    const { issues, weeks } = checkPlanSessions(normalized, { printedTotals, firstDate: normalized[0]?.date });
    return { sessions: normalized, weeks: weeks.map((week) => week.key), issues, printedRange, year, model };
    // A model that cannot answer is the service's problem, not the runner's, so
    // the failure is reported as one the page can retry rather than a server error.
  }).catch((error) => {
    if (error.status) throw error;
    throw appError(error.message || "The plan could not be read. Try again in a moment.", 502);
  });
  return json(result);
}

export { MAX_PAGES, MAX_TEXT_BYTES, MAX_REQUEST_BYTES, PAGES_PER_REQUEST };