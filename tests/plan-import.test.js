// The printed-plan import: reading a page, checking what the model returned,
// and folding it into the saved plans without overwriting anything.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readSessionType, readPrintedDate, readPrintedRange, resolveYear, readMiles, readWeeklyTotals, pairWeeklyTotals,
  collectSessions, readSessionList, describeSession, MAX_PLAN_DAYS,
  normalizePlanSessions, checkPlanSessions, splitWeeks, mergeImportedPlans, reviewWeeks,
  weekKeyFor, stateBytes, needsMiles, MAX_STATE_BYTES
} = require("../public/plan-checks.js");

test("printed session labels map onto the app's session types", () => {
  assert.equal(readSessionType("Threshold 6 x 800m"), "quality");
  assert.equal(readSessionType("Tempo 4mi @ T pace"), "quality");
  assert.equal(readSessionType("Intervals 5k"), "quality");
  assert.equal(readSessionType("Easy 4mi + 4x100m strides"), "easy");
  assert.equal(readSessionType("Long run 12mi"), "long");
  assert.equal(readSessionType("Marathon pace 8mi"), "steady");
  assert.equal(readSessionType("Race day 10k"), "race");
  assert.equal(readSessionType("Rest / mobility"), "rest");
  assert.equal(readSessionType(""), null);
  assert.equal(readSessionType("Something new"), null);
});

test("printed dates are read with and without a year, in either order", () => {
  assert.deepEqual(readPrintedDate("Mon 28 Dec 2026"), { month: 12, day: 28, year: 2026 });
  assert.deepEqual(readPrintedDate("December 28"), { month: 12, day: 28, year: null });
  assert.deepEqual(readPrintedDate("12/28"), { month: 12, day: 28, year: null });
  assert.deepEqual(readPrintedDate("28/12"), { month: 12, day: 28, year: null });
  assert.deepEqual(readPrintedDate("1/3"), { month: 1, day: 3, year: null });
  assert.deepEqual(readPrintedDate("2026-12-28"), { month: 12, day: 28, year: 2026 });
  assert.equal(readPrintedDate("no date here"), null);
});

test("a printed range supplies the year a plan crossing New Year needs", () => {
  const range = readPrintedRange("Plan: 12/28/26 - 1/24/27");
  assert.equal(range.year, 2026);
  assert.equal(range.start, "2026-12-28");
  assert.equal(readPrintedRange("Week of December 28, 2026").year, 2026);
  assert.equal(readPrintedRange("January 2027").year, 2027);
  assert.equal(readPrintedRange("no range").year, null);

  // 28 December 2026 then 3 January: the January day belongs to 2027.
  assert.equal(resolveYear(12, 28, 2026, null), "2026-12-28");
  assert.equal(resolveYear(1, 3, 2026, "2026-12-28"), "2027-01-03");
  // A short step backwards inside the same year stays in that year.
  assert.equal(resolveYear(3, 1, 2026, "2026-03-05"), "2026-03-01");
});

test("printed distances and weekly totals are read in miles", () => {
  assert.equal(readMiles("6 mi"), 6);
  assert.equal(readMiles("6,5 miles"), 6.5);
  assert.equal(readMiles("10k"), 6.21);
  assert.equal(readMiles("nothing"), null);
  assert.deepEqual(readWeeklyTotals("Weekly Total: 32 mi"), [32]);
  assert.deepEqual(readWeeklyTotals("Week total 40km"), [24.85]);
  assert.deepEqual(readWeeklyTotals("no total"), []);
  assert.deepEqual(readWeeklyTotals("WEEK 01 50 MI / WEEK\nMON 14 9 mi\nWEEK 02 53 miles per week"), [50, 53]);
});

test("an unreadable distance stays unreadable instead of becoming a zero", () => {
  const sessions = normalizePlanSessions({ sessions: [
    { date: "2026-12-28", miles: null, type: "easy", details: "Easy 4mi" },
    { date: "2026-12-29", miles: "N/A", type: "easy" },
    { date: "2026-12-30", miles: 6, type: "long" },
    { date: "2026-12-31", miles: 0, type: "rest" }
  ] });
  assert.deepEqual(sessions.map((session) => session.miles), [null, null, 6, 0]);
  assert.equal(needsMiles(sessions[0]), true);
  assert.equal(needsMiles(sessions[3]), false);
  // The printed description survives so the runner can still read the plan.
  assert.equal(sessions[0].detail, "Easy 4mi");
  assert.throws(() => normalizePlanSessions({ sessions: [] }), { status: 502 });
  assert.throws(() => normalizePlanSessions("not an object"), { status: 502 });
});

test("checks catch bad dates, duplicates, gaps and a wrong weekly total", () => {
  const sessions = normalizePlanSessions({ sessions: [
    { date: "2026-12-28", miles: 4, type: "easy" },
    { date: "2026-12-28", miles: 5, type: "easy" },
    { date: "2026-12-29", miles: 5, type: "easy" },
    { date: "2026-12-30", miles: 6, type: "long" },
    { date: "2026-12-31", miles: 0, type: "rest" },
    { date: "2027-01-01", miles: 0, type: "rest" },
    { date: "2027-01-02", miles: 6, type: "long" }
  ] });
  const issues = checkPlanSessions(sessions, { printedTotals: { "2026-12-28": 9 } }).issues;
  assert.deepEqual(issues.filter((issue) => ["invalid-date", "duplicate", "gap"].includes(issue.kind)).map((issue) => issue.kind), ["duplicate"]);
  // The duplicate is counted twice, so the week no longer adds up to 9.
  assert.ok(issues.some((issue) => issue.kind === "weekly-total" && issue.total === 26 && issue.printed === 9));
  // Remove the duplicate and the same printed total matches.
  const fixed = normalizePlanSessions({ sessions: [
    { date: "2026-12-28", miles: 4, type: "easy" },
    { date: "2026-12-29", miles: 5, type: "easy" },
    { date: "2026-12-30", miles: 6, type: "long" },
    { date: "2026-12-31", miles: 0, type: "rest" },
    { date: "2027-01-01", miles: 0, type: "rest" },
    { date: "2027-01-02", miles: 6, type: "long" }
  ] });
  assert.deepEqual(checkPlanSessions(fixed, { printedTotals: { "2026-12-28": 15, "2026-12-21": 99 } }).issues.map((issue) => issue.kind), ["weekly-total"]);

  // A gap in the middle of a plan is flagged, and an invalid date blocks the save.
  const gapped = normalizePlanSessions({ sessions: [
    { date: "2027-02-01", miles: 4, type: "easy" },
    { date: "2027-02-03", miles: 5, type: "easy" }
  ] });
  const gappedIssues = checkPlanSessions(gapped).issues;
  assert.deepEqual(gappedIssues.map((issue) => issue.kind), ["gap"]);
  assert.deepEqual(gappedIssues[0].dates, ["2027-02-02"]);
  // A gap is a warning: a plan may print only its running days.
  assert.deepEqual(checkPlanSessions(gapped).blocking, []);

  // A weekday the plan printed that disagrees with its date is flagged.
  const weekday = normalizePlanSessions({ sessions: [{ date: "2027-01-02", miles: 6, type: "long", printedWeekday: "Wednesday" }] });
  const weekdayIssues = checkPlanSessions(weekday).issues;
  assert.ok(weekdayIssues.some((issue) => issue.kind === "weekday"));
  // A weekday that agrees is not an issue.
  const short = normalizePlanSessions({ sessions: [{ date: "2027-01-02", miles: 6, type: "long", weekday: "WED" }] });
  assert.equal(short[0].printedWeekday, "Wed");
  assert.ok(checkPlanSessions(short).issues.some((issue) => issue.kind === "weekday"));
  const agreed = normalizePlanSessions({ sessions: [{ date: "2027-01-02", miles: 6, type: "long", printedWeekday: "Sat" }] });
  assert.equal(checkPlanSessions(agreed).issues.length, 0);
});

test("weeks are keyed by their Monday, the way the saved plans are keyed", () => {
  assert.equal(weekKeyFor("2026-12-28"), "2026-12-28"); // a Monday
  assert.equal(weekKeyFor("2027-01-03"), "2026-12-28");
  const sessions = normalizePlanSessions({ sessions: [
    { date: "2027-01-03", miles: 6, type: "long" },
    { date: "2026-12-28", miles: 4, type: "easy" }
  ] });
  const weeks = splitWeeks(sessions);
  assert.deepEqual(weeks.map((week) => week.key), ["2026-12-28"]);
  assert.deepEqual(weeks[0].sessions.map((session) => session.date), ["2026-12-28", "2027-01-03"]);
  const review = reviewWeeks(sessions, { "2026-12-28": 10 });
  assert.equal(review[0].miles, 10);
  assert.equal(review[0].printed, 10);
});

test("merging keeps a week that is done, skipped or matched to a run", () => {
  // 28 December 2026 is a Monday, so all four days belong to one stored week.
  assert.equal(weekKeyFor("2026-12-28"), "2026-12-28");
  assert.equal(weekKeyFor("2026-12-31"), "2026-12-28");
  const existing = {
    "2026-12-28": {
      savedAt: "2026-12-01T00:00:00.000Z",
      sessions: [
        { date: "2026-12-28", kind: "run", type: "easy", title: "Easy run", miles: 4, status: "completed", matchedId: "900" },
        { date: "2026-12-29", kind: "run", type: "easy", title: "Easy run", miles: 5, status: "skipped", matchedId: "" },
        { date: "2026-12-30", kind: "run", type: "long", title: "Long run", miles: 10, status: "planned", matchedId: "" },
        { date: "2026-12-31", kind: "rest", type: "rest", title: "Rest", miles: 0, status: "planned", matchedId: "" }
      ]
    }
  };
  const imported = normalizePlanSessions({ sessions: [
    { date: "2026-12-28", miles: 6, type: "quality", details: "Threshold" },
    { date: "2026-12-29", miles: 7, type: "easy" },
    { date: "2026-12-30", miles: 12, type: "long" },
    { date: "2026-12-31", miles: 0, type: "rest" }
  ] });
  const merged = mergeImportedPlans(existing, imported);
  const byDate = Object.fromEntries(Object.values(merged.plans).flatMap((plan) => plan.sessions).map((session) => [session.date, session]));
  // Done and skipped days are untouched; the import is only recorded as a conflict.
  // A completed day is kept as it is, with no suggestion attached: what
  // happened is not a suggestion.
  assert.equal(byDate["2026-12-28"].miles, 4);
  assert.equal(byDate["2026-12-28"].status, "completed");
  assert.equal(byDate["2026-12-28"].importCandidate, undefined);
  assert.equal(byDate["2026-12-29"].miles, 5);
  assert.equal(byDate["2026-12-29"].status, "skipped");
  assert.equal(byDate["2026-12-29"].importCandidate, undefined);
  // A differing planned day keeps the runner's session unless they choose the import.
  assert.equal(byDate["2026-12-30"].miles, 10);
  assert.equal(byDate["2026-12-30"].importCandidate, undefined);
  assert.equal(byDate["2026-12-31"].miles, 0);
  assert.deepEqual(merged.added, []);
  // Three conflicts: the completed day, the skipped day and the differing one.
  // The rest day already matches and is left alone.
  assert.deepEqual(merged.conflicts.map((conflict) => [conflict.date, conflict.reason]), [["2026-12-28", "kept"], ["2026-12-29", "kept"], ["2026-12-30", "differs"]]);
  assert.equal(merged.conflicts[2].existing.miles, 10);
  assert.equal(merged.conflicts[2].imported.miles, 12);
  assert.deepEqual(merged.replaced, []);
  // A week nothing was written to is not marked as edited.
  assert.equal(merged.plans["2026-12-28"].editedAt, undefined);
  // The saved timestamp of an existing week is not rewritten.
  assert.equal(merged.plans["2026-12-28"].savedAt, "2026-12-01T00:00:00.000Z");
});

test("a week the runner does not have yet is added whole", () => {
  const imported = normalizePlanSessions({ sessions: [
    { date: "2027-02-01", miles: 4, type: "easy" },
    { date: "2027-02-02", miles: 0, type: "rest" }
  ] });
  const merged = mergeImportedPlans({}, imported);
  assert.deepEqual(Object.keys(merged.plans), ["2027-02-01"]);
  assert.equal(merged.plans["2027-02-01"].sessions.length, 2);
  assert.deepEqual(merged.added, ["2027-02-01", "2027-02-02"]);
  assert.deepEqual(merged.conflicts, []);
  // Importing the same plan twice changes nothing the second time.
  const twice = mergeImportedPlans(merged.plans, imported);
  assert.deepEqual(twice.added, []);
  assert.equal(twice.plans["2027-02-01"].sessions.length, 2);
});

test("an imported plan fits inside the synced-state cap", () => {
  const sessions = [];
  for (let day = 0; day < 84; day++) {
    const date = new Date(Date.UTC(2026, 11, 28 + day)).toISOString().slice(0, 10);
    sessions.push({ date, kind: day % 7 === 0 ? "rest" : "run", type: day % 7 === 0 ? "rest" : "easy", title: day % 7 === 0 ? "Rest / mobility" : "Easy run", miles: day % 7 === 0 ? 0 : 5, status: "planned", matchedId: "" });
  }
  const merged = mergeImportedPlans({}, sessions);
  const size = stateBytes(merged.plans);
  assert.ok(size < MAX_STATE_BYTES, `${size} bytes should fit in ${MAX_STATE_BYTES}`);
  // Each week holds seven days, inside the twenty-one the app allows.
  for (const week of Object.values(merged.plans)) assert.ok(week.sessions.length <= 21);
});
test("choosing the import replaces planned days only, and keeps their notes", () => {
  const existing = { "2026-12-28": { savedAt: "2026-12-01T00:00:00.000Z", sessions: [
    { date: "2026-12-28", kind: "run", type: "easy", title: "Easy run", miles: 4, status: "completed", matchedId: "900" },
    { date: "2026-12-29", kind: "run", type: "easy", title: "Easy run", miles: 9, status: "planned", matchedId: "", notes: "With Sam", workout: { sets: [] } }
  ] } };
  // Same type and distance, but the import says what the workout is.
  const imported = normalizePlanSessions({ sessions: [
    { date: "2026-12-28", miles: 9, heading: "TEMPO", details: "5 miles" },
    { date: "2026-12-29", miles: 9, heading: "THRESHOLD", details: "4 x 1 mile" }
  ] });
  const { plans, replaced, added } = mergeImportedPlans(existing, imported, { replacePlanned: true });
  const [monday, tuesday] = plans["2026-12-28"].sessions;
  assert.equal(monday.miles, 4);
  assert.equal(monday.status, "completed");
  assert.deepEqual([tuesday.title, tuesday.type, tuesday.detail, tuesday.notes, tuesday.workout], ["Threshold", "quality", "4 x 1 mile", "With Sam", undefined]);
  assert.deepEqual([replaced, added], [["2026-12-29"], []]);
  // The runner's own saved plans are not changed in place.
  assert.equal(existing["2026-12-28"].sessions[1].title, "Easy run");
});

test("the printed heading decides the type, and a run is never turned into rest", () => {
  const typed = (heading, type, miles = 5) => describeSession({ heading, type, miles }).type;
  assert.equal(typed("TEMPO", "steady"), "quality");
  assert.equal(typed("THRESHOLD", "steady"), "quality");
  assert.equal(typed("INTERVALS", "easy"), "quality");
  assert.equal(typed("EASY + STRIDES", "quality"), "easy");
  assert.equal(typed("RACE DAY", "long"), "race");
  assert.equal(typed("RACE PACE INTERVALS", "quality"), "quality");
  assert.equal(typed("RECOVERY RUN", "easy"), "easy");
  assert.equal(typed("RECOVERY", "easy"), "easy");
  assert.equal(typed("REST", "rest", 0), "rest");
  // A heading the app does not know leaves the model's type alone.
  assert.equal(typed("Fartlek", "quality"), "quality");
  assert.equal(describeSession({ heading: "EASY + STRIDES", miles: 5 }).title, "Easy + strides");
});

test("dates without a year follow the printed year across New Year, and bad ones are counted", () => {
  const { sessions, unusable } = collectSessions([
    { date: "12/31", miles: 5, type: "easy" },
    { date: "1/1", miles: 4, type: "easy" },
    { date: "Jan 2", miles: 3, type: "easy" },
    { date: "2026-01-03", miles: 3, type: "easy" },
    { date: "someday", miles: 3, type: "easy" },
    null
  ], { year: 2026 });
  assert.deepEqual(sessions.map((session) => session.date), ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.equal(unusable, 2);
  // The next page carries on from the last date of the one before.
  assert.equal(collectSessions([{ date: "1/4", miles: 3 }], { year: 2026, previous: "2027-01-03" }).sessions[0].date, "2027-01-04");
});

test("printed totals are paired with weeks only when there is one for each", () => {
  const sessions = [{ date: "2026-12-14" }, { date: "2026-12-20" }, { date: "2026-12-21" }];
  assert.deepEqual(pairWeeklyTotals("50 MI / WEEK then 53 MI / WEEK", sessions), { "2026-12-14": 50, "2026-12-21": 53 });
  assert.deepEqual(pairWeeklyTotals("50 MI / WEEK", sessions), {});
});

test("a plan is never cut short without saying so", () => {
  assert.deepEqual(readSessionList({ sessions: [] }), []);
  assert.throws(() => readSessionList({ days: [] }), { status: 502 });
  assert.throws(() => readSessionList({ sessions: Array(MAX_PLAN_DAYS + 1).fill({}) }), { status: 413 });
});

// The page loads this file as a plain script, where require() does not exist.
test("the checks load in a browser as the PlanChecks global", () => {
  const source = require("node:fs").readFileSync(require.resolve("../public/plan-checks.js"), "utf8");
  const page = {};
  require("node:vm").runInNewContext(source, page);
  assert.deepEqual(Object.keys(page), ["PlanChecks"]);
  assert.equal(typeof page.PlanChecks.checkPlanSessions, "function");
});

test("page text keeps each day's wrapped lines together", () => {
  const { pageText } = require("../public/pdf-plan-import.js");
  // Two neighbouring cells whose lines sit at the same height on the page.
  const item = (str, y, hasEOL = true) => ({ str, hasEOL, transform: [1, 0, 0, 1, 0, y] });
  assert.equal(pageText({ items: [item("WED 24", 90, false), item(" ", 90, false), item("9 mi", 90), item("4 × 800m in", 80), item("3:08–3:12, 2:30 jog", 70), item("", 70), item("THU 25 7 mi", 90), item("Easy effort", 80)] }),
    "WED 24 9 mi\n4 × 800m in\n3:08–3:12, 2:30 jog\nTHU 25 7 mi\nEasy effort");
});

test("an unplanned run on a rest day does not block the session an import has for it", () => {
  const ran = { date: "2026-12-28", kind: "run", type: "easy", title: "Unplanned run", detail: "", miles: 4, plannedMiles: 0, status: "completed", matchedId: "9", wasRest: { title: "Rest", detail: "" } };
  const existing = { "2026-12-28": { savedAt: "2026-12-01T00:00:00.000Z", sessions: [ran] } };
  const run = normalizePlanSessions({ sessions: [{ date: "2026-12-28", miles: 7, type: "easy" }] });
  assert.deepEqual(mergeImportedPlans(existing, run).conflicts.map((conflict) => conflict.reason), ["differs"]);
  assert.equal(mergeImportedPlans(existing, run, { replacePlanned: true }).plans["2026-12-28"].sessions[0].miles, 7);
  const rest = normalizePlanSessions({ sessions: [{ date: "2026-12-28", miles: 0, type: "rest" }] });
  const kept = mergeImportedPlans(existing, rest, { replacePlanned: true });
  assert.deepEqual([kept.conflicts, kept.plans["2026-12-28"].sessions[0].title], [[], "Unplanned run"]);
});
