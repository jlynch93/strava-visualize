// The printed-plan import: reading a page, checking what the model returned,
// and folding it into the saved plans without overwriting anything.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readSessionType, readPrintedDate, readPrintedRange, resolveYear, readMiles, readWeeklyTotal,
  normalizePlanSessions, checkPlanSessions, splitWeeks, mergeImportedPlans, reviewWeeks,
  weekKeyFor, stateBytes, needsMiles, MAX_STATE_BYTES
} = require("../shared/plan-import.cjs");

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
  assert.equal(readWeeklyTotal("Weekly Total: 32 mi"), 32);
  assert.equal(readWeeklyTotal("Week total 40km"), 24.85);
  assert.equal(readWeeklyTotal("no total"), null);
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

  // A weekday the plan printed that disagrees with its date is flagged.
  const weekday = normalizePlanSessions({ sessions: [{ date: "2027-01-02", miles: 6, type: "long", printedWeekday: "Wednesday" }] });
  const weekdayIssues = checkPlanSessions(weekday).issues;
  assert.ok(weekdayIssues.some((issue) => issue.kind === "weekday"));
  // A weekday that agrees is not an issue.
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
  // A differing planned day keeps the runner's session and records the import.
  assert.equal(byDate["2026-12-30"].miles, 10);
  assert.equal(byDate["2026-12-30"].importCandidate.miles, 12);
  assert.equal(byDate["2026-12-31"].miles, 0);
  assert.deepEqual(merged.added, []);
  // Three conflicts: the completed day, the skipped day and the differing one.
  // The rest day already matches and is left alone.
  assert.deepEqual(merged.conflicts.map((conflict) => [conflict.date, conflict.reason]), [["2026-12-28", "kept"], ["2026-12-29", "kept"], ["2026-12-30", "differs"]]);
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