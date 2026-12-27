// Turning a printed training plan (a PDF page or a calendar document) into the
// week sessions the app stores. Pure logic: no network, no DOM, so the Worker,
// the browser review screen and the tests all run the same code. It lives in
// public/ so the page can load it as a plain script, like training-core.js.
//
// Units are miles and seconds, matching public/training-core.js.
(function (root) {
  const fail = (message, status) => Object.assign(new Error(message), { status });

  // The app's session types, in the order the review screen offers them.
  const SESSION_TYPES = ["rest", "easy", "steady", "quality", "long", "race"];

  // A printed plan labels its days in ways the app does not use. Every one of
  // these maps onto a SESSION_TYPES entry; anything unrecognised is left to the
  // model's own `type` field and validated afterwards.
  const TYPE_WORDS = [
    [/^(?:rest|recovery(?! (?:run|jog))|off|mobility|stretch|cross[- ]?train(?:ing)?|xt)\b/, "rest"],
    [/\brace\b(?! (?:pace|prep|specific))|\brd\b|\bcrit\b|\btt\b|time trial/, "race"],
    [/\blong\b|\blr\b|\bdistance\b/, "long"],
    [/\bthreshold\b|\btempo\b|\binterval|\bvo2\b|\brepeats?\b|\brep\b|\bhard\b|\bquality\b|\bstrides?\b.*\bhard\b/, "quality"],
    [/\bsteady\b|\bmoderate\b|\bmarathon pace\b|\bmp\b/, "steady"],
    [/\beasy\b|\be\b|\brecovery run\b|\bjog\b|\baerobic\b/, "easy"]
  ];

  // Reads a session type out of a printed description. A rest day wins over any
  // run word it may also contain ("Rest / easy spin").
  function readSessionType(text) {
    const source = String(text || "").toLowerCase().trim();
    if (!source) return null;
    for (const [pattern, type] of TYPE_WORDS) if (pattern.test(source)) return type;
    return null;
  }

  function dateKey(year, month, day) {
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function validDateKey(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ""))) return false;
    const date = new Date(`${key}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === key;
  }

  // The weekday a date falls on, named the way the app's plan board names it.
  const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function weekdayOf(key) {
    return validDateKey(key) ? WEEKDAY_NAMES[new Date(`${key}T00:00:00Z`).getUTCDay()] : null;
  }

  // A printed date with or without a year: "12/28", "12-28-2026", "2026-12-28",
  // "28 Dec 2026", "December 28". Plans print their own year range; this reads
  // what is there and leaves the year null when the plan omits it.
  const MONTH_PATTERN = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
  const MONTH_ABBR = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)";
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const monthNumber = (word) => MONTHS[String(word || "").slice(0, 3).toLowerCase()] || null;

  // Reads a printed date. Returns { month, day, year } with year null when the
  // plan omits it, which is the normal case for a week-by-week training plan.
  // "28 Dec 2026" and "December 28" are read month-name first; "12/28" and
  // "12/28/2026" are read month first, and "28/12" day first because 28 cannot be
  // a month. The weekday a plan prints ahead of the date ("Mon Dec 28") is
  // skipped, and a bare two-digit year is read as 20xx.
  const WEEKDAY_WORD = "(?:(?:mon|tues?|wed|thur?s?|fri|sat|sun)(?:day)?)";
  function readPrintedDate(text) {
    const source = String(text || "").replace(new RegExp(`${WEEKDAY_WORD}\\.?\\s*(?=[A-Za-z0-9])`, "gi"), " ").replace(/\s+/g, " ").trim();
    // A month name followed by a day: "Dec 28", "December 28", "Sept 5 2027",
    // "May 4th, 2027". The month always comes first, so a year is only read from
    // an explicit four-digit group and "Dec 2026" is a month, not December 20th.
    const named = source.match(new RegExp(`(${MONTH_PATTERN}|${MONTH_ABBR})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?(?!\\s*\\d)`, "i"));
    if (named) {
      const month = monthNumber(named[1]);
      const day = Number(named[2]);
      const year = named[3] ? Number(named[3]) : null;
      if (month && day >= 1 && day <= 31) return { month, day, year };
    }
    // A day before a month name: "28 Dec", "3 Jan 2027".
    const before = source.match(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_PATTERN}|${MONTH_ABBR})\\.?(?:,?\\s*(\\d{4}))?`, "i"));
    if (before) {
      const month = monthNumber(before[2]);
      const day = Number(before[1]);
      const year = before[3] ? Number(before[3]) : null;
      if (month && day >= 1 && day <= 31) return { month, day, year };
    }
    const iso = source.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      const month = Number(iso[2]);
      const day = Number(iso[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return { month, day, year: Number(iso[1]) };
    }
    const numeric = source.match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{2,4}))?/);
    if (numeric) {
      const first = Number(numeric[1]);
      const second = Number(numeric[2]);
      const rawYear = numeric[3] ? Number(numeric[3]) : null;
      const year = rawYear === null ? null : rawYear < 100 ? 2000 + rawYear : rawYear;
      const monthFirst = first <= 12;
      const month = monthFirst ? first : second;
      const day = monthFirst ? second : first;
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return { month, day, year };
    }
    return null;
  }

  // A plan's printed date range: "Week of December 28, 2026", "12/28/26 - 1/24/27",
  // "January 2027". The year is what a plan crossing New Year needs: 12/28 is 2026
  // and 1/3 is 2027. Returns { start, year, printed }.
  function readPrintedRange(text) {
    const source = String(text || "");
    const withYear = source.match(/(\d{1,2})\s*[\/-]\s*(\d{1,2})\s*[\/-]\s*(\d{2,4})/);
    if (withYear) {
      const parsed = readPrintedDate(withYear[0]);
      const year = parsed?.year ?? (Number(withYear[3]) < 100 ? 2000 + Number(withYear[3]) : Number(withYear[3]));
      if (parsed && parsed.month >= 1 && parsed.month <= 12 && parsed.day >= 1 && parsed.day <= 31) {
        return { start: dateKey(year, parsed.month, parsed.day), year, printed: withYear[0] };
      }
    }
    const named = source.match(new RegExp(`(${MONTH_PATTERN}|${MONTH_ABBR})\\.?(\\s+(\\d{1,2})(?:st|nd|rd|th)?(,)?|\\s*,?)\\s*(\\d{4})`, "i"));
    if (named) {
      const month = monthNumber(named[1]);
      const day = named[3] ? Number(named[3]) : null;
      const year = Number(named[5]);
      if (month && (!day || (day >= 1 && day <= 31))) return { start: dateKey(year, month, day || 1), year, printed: named[0] };
    }
    // A bare month and year, for a plan printed as "January 2027".
    const bare = source.match(new RegExp(`${MONTH_PATTERN}\\.?\\s+(\\d{4})`, "i"));
    if (bare) {
      const month = monthNumber(bare[1]);
      const year = Number(bare[2]);
      if (month && year >= 1970 && year <= 2100) return { start: dateKey(year, month, 1), year, printed: bare[0] };
    }
    return { start: null, year: null, printed: null };
  }

  // Assigns a real year to a printed month and day. The year comes from the
  // printed range; a day that jumps backwards past the halfway point of the year
  // has crossed into the next one, which is what a plan over New Year needs
  // (12/28/2026 then 1/3 must become 2027-01-03, not 2026-01-03).
  function resolveYear(month, day, year, previous) {
    if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31) || !Number.isInteger(year)) return null;
    const resolved = dateKey(year, month, day);
    if (!validDateKey(resolved)) return null;
    if (!previous || resolved >= previous) return resolved;
    const daysBack = (Date.parse(`${previous}T00:00:00Z`) - Date.parse(`${resolved}T00:00:00Z`)) / 86400000;
    return daysBack > 183 && validDateKey(dateKey(year + 1, month, day)) ? dateKey(year + 1, month, day) : resolved;
  }

  // Miles out of a printed distance: "6", "6.0 mi", "6 miles", "10k", "6,5".
  function readMiles(text) {
    const source = String(text || "");
    const match = source.match(/(\d+(?:[.,]\d+)?)\s*(mi|miles?|km|k\b)?/i);
    if (!match) return null;
    const value = Number(match[1].replace(",", "."));
    if (!Number.isFinite(value) || value < 0 || value > 200) return null;
    // A "10k" or "10 km" is a distance in kilometres, which the app stores in miles.
    const kilometres = Boolean(match[2]) && /^k/i.test(match[2]);
    return Number((kilometres ? value * 0.621371 : value).toFixed(2));
  }

  // The weekly totals a page prints, in reading order: "Weekly Total: 32 mi",
  // "Total: 32", "50 MI / WEEK", "32 miles per week". A page can hold several weeks.
  const WEEKLY_TOTAL = /(?:(?:week(?:ly)?\s*)?totals?\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*(mi|miles?|km|k\b)?)|(?:(\d+(?:[.,]\d+)?)\s*(mi|miles?|km|k)\s*(?:\/|per|a)\s*(?:week|wk)\b)/gi;
  function readWeeklyTotals(text) {
    const totals = [];
    for (const match of String(text || "").matchAll(WEEKLY_TOTAL)) {
      const value = Number((match[1] ?? match[3]).replace(",", "."));
      if (!Number.isFinite(value) || value <= 0 || value > 300) continue;
      const kilometres = /^k/i.test(match[2] ?? match[4] ?? "");
      totals.push(Number((kilometres ? value * 0.621371 : value).toFixed(2)));
    }
    return totals;
  }

  // Pairs a page's printed totals with the weeks its sessions fall in. Unless
  // there is exactly one total per week the pairing would be a guess, and a wrong
  // guess is a false alarm, so those weeks are left unchecked.
  function pairWeeklyTotals(text, sessions) {
    const totals = readWeeklyTotals(text);
    const keys = [...new Set(sessions.map((session) => weekKeyFor(session.date)))];
    return totals.length === keys.length ? Object.fromEntries(keys.map((key, index) => [key, totals[index]])) : {};
  }

  const NO_SESSIONS = "The analysis service did not find any sessions in that plan. Try a clearer file, or add the days yourself.";
  const DETAIL_MAX = 500;
  const TITLE_MAX = 100;

  // "EASY + STRIDES" reads as "Easy + strides"; "5K", "VO2" and "MP" stay as printed.
  function readHeading(value) {
    const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
    if (!text || /[a-z]/.test(text)) return text;
    const lower = text.replace(/[A-Z0-9]+/g, (word) => (/^[A-Z]{3,}$/.test(word) ? word.toLowerCase() : word));
    return lower[0].toUpperCase() + lower.slice(1);
  }

  // The kind and type a session gets. The heading the plan prints decides, so
  // "Tempo" is always quality; the model's own type is used when the heading says
  // nothing the app knows. A day with a distance is never turned into a rest day.
  // A run keeps the workout as written so the runner can still read the plan.
  function describeSession(raw) {
    const printed = String(raw?.details ?? raw?.detail ?? raw?.description ?? "").trim().slice(0, DETAIL_MAX);
    const heading = readHeading(raw?.heading ?? raw?.title ?? raw?.name);
    const distance = raw?.miles === null || raw?.miles === undefined ? NaN : Number(raw.miles);
    const model = SESSION_TYPES.includes(raw?.type) ? raw.type : null;
    let type = readSessionType(heading) || model || readSessionType(printed) || (distance > 0 ? "easy" : "rest");
    if (type === "rest" && distance > 0) type = model && model !== "rest" ? model : "easy";
    const kind = type === "rest" ? "rest" : "run";
    // An unreadable distance stays null; a rest day has none to read, so it is a real zero.
    const miles = kind === "rest" ? 0 : Number.isFinite(distance) ? Number(Math.min(200, Math.max(0, distance)).toFixed(2)) : null;
    const title = heading || (kind === "rest" ? "Rest / mobility" : `${type[0].toUpperCase()}${type.slice(1)} run`);
    const session = { date: String(raw?.date || ""), type, kind, title, miles, status: "planned", matchedId: "" };
    if (printed) session.detail = printed;
    return session;
  }

  // The most days one plan can hold: more than a year. A longer list is refused,
  // never cut short, because a silently shortened plan looks like a complete one.
  const MAX_PLAN_DAYS = 400;

  // The model's {"sessions":[...]} answer as a list. An empty list is a valid
  // answer: an overview or pace-guide page has no days on it.
  function readSessionList(value) {
    const list = Array.isArray(value?.sessions) ? value.sessions : Array.isArray(value) ? value : null;
    if (!list) throw fail("The analysis service returned an unreadable plan page. Try again.", 502);
    if (list.length > MAX_PLAN_DAYS) throw fail(`That plan has more than ${MAX_PLAN_DAYS} days. Import fewer pages at a time.`, 413);
    return list;
  }

  // A date from the model as a real calendar day, or null. A missing year comes
  // from the plan's printed range, and a date that jumps back more than half a
  // year has crossed New Year.
  function resolveSessionDate(printed, year, previous) {
    const parsed = readPrintedDate(printed);
    return parsed ? resolveYear(parsed.month, parsed.day, parsed.year ?? year, previous) : null;
  }

  // Turns raw answers into sessions. `unusable` counts the entries without a
  // usable date, so the caller can say that days were left out.
  function collectSessions(list, { year = null, previous = null } = {}) {
    const sessions = [];
    let unusable = 0;
    let last = previous;
    for (const raw of list) {
      const date = raw && typeof raw === "object" ? resolveSessionDate(raw.date, year, last) : null;
      if (!date) { unusable += 1; continue; }
      last = date;
      // A distance the model could not read stays unreadable. Writing zero would
      // turn a missing number into a rest day that quietly under-counts the week.
      const text = String(raw.miles ?? "").trim().replace(",", ".");
      const session = describeSession({ ...raw, date, miles: text === "" || !Number.isFinite(Number(text)) ? null : Number(text) });
      // The weekday the plan printed next to the date is kept so a date and a
      // weekday that disagree can be caught. It is not part of the description.
      const weekday = String(raw.printedWeekday ?? raw.weekday ?? "").match(/mon|tue|wed|thu|fri|sat|sun/i);
      if (weekday) session.printedWeekday = weekday[0][0].toUpperCase() + weekday[0].slice(1).toLowerCase();
      sessions.push(session);
    }
    return { sessions, unusable };
  }

  // A whole answer that has to contain sessions.
  function normalizePlanSessions(value, options) {
    const list = readSessionList(value);
    if (!list.length) throw fail(NO_SESSIONS, 502);
    const { sessions } = collectSessions(list, options);
    if (!sessions.length) throw fail("The analysis service returned sessions without usable dates. Try again.", 502);
    return sessions;
  }

  /* ---------- Checking the result in code ---------- */

  // Splits sessions into whole weeks starting Monday, the way the app's plan
  // board and the stored plans key weeks.
  function splitWeeks(sessions) {
    const weeks = new Map();
    for (const session of sessions) {
      if (!validDateKey(session.date)) continue;
      const date = new Date(`${session.date}T00:00:00Z`);
      const start = new Date(date);
      start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
      const key = start.toISOString().slice(0, 10);
      if (!weeks.has(key)) weeks.set(key, []);
      weeks.get(key).push(session);
    }
    return [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, list]) => ({ key, sessions: list.sort((a, b) => a.date.localeCompare(b.date)) }));
  }

  // What stops a save. Everything else is a warning the runner can accept.
  const BLOCKING_ISSUES = ["invalid-date", "duplicate"];

  // Everything wrong with the imported sessions, checked without guessing:
  // invalid dates, duplicates, gaps, a weekday that disagrees with its date, and
  // a weekly total that does not match the printed one.
  function checkPlanSessions(sessions, options = {}) {
    const printedTotals = options.printedTotals || {};
    const issues = [];
    const seen = new Map();
    const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date));

    for (const session of ordered) {
      if (!validDateKey(session.date)) { issues.push({ kind: "invalid-date", date: session.date, message: `${session.date || "A day"} is not a date this plan can use.` }); continue; }
      if (seen.has(session.date)) issues.push({ kind: "duplicate", date: session.date, message: `${session.date} appears more than once. Keep one and delete the other.` });
      seen.set(session.date, session);
      if (options.firstDate && options.firstDate !== ordered[0].date && session.date < options.firstDate) {
        issues.push({ kind: "before-range", date: session.date, message: `${session.date} is before the plan's first printed day (${options.firstDate}).` });
      }
      // A printed weekday that disagrees with the date means one of them is wrong.
      if (session.printedWeekday && weekdayOf(session.date) && session.printedWeekday.toLowerCase() !== weekdayOf(session.date).toLowerCase()) {
        issues.push({ kind: "weekday", date: session.date, message: `${session.date} is a ${weekdayOf(session.date)}, but the plan printed ${session.printedWeekday}. Check which is right.` });
      }
    }

    // Gaps are worth a look but do not block the save: many plans print only the
    // days with a run, and a runner can remove a day on purpose.
    const dates = [...new Set(ordered.map((session) => session.date).filter(validDateKey))].sort();
    for (let index = 1; index < dates.length; index++) {
      const previous = new Date(`${dates[index - 1]}T00:00:00Z`);
      const current = new Date(`${dates[index]}T00:00:00Z`);
      const missing = Math.round((current - previous) / 86400000) - 1;
      if (missing > 0) {
        const gap = [];
        for (let offset = 1; offset <= missing; offset++) {
          const day = new Date(previous); day.setUTCDate(day.getUTCDate() + offset);
          gap.push(day.toISOString().slice(0, 10));
        }
        issues.push({ kind: "gap", dates: gap, message: `No day for ${gap.join(", ")}. The plan skips ${gap.length} day${gap.length === 1 ? "" : "s"}.` });
      }
    }

    // Weekly totals: compare what the sessions add up to with what the page prints.
    const weeks = splitWeeks(ordered.filter((session) => validDateKey(session.date)));
    for (const week of weeks) {
      const printed = printedTotals[week.key];
      const total = weekMiles(week.sessions);
      const unreadable = weekHasUnreadableMiles(week.sessions);
      if (unreadable) issues.push({ kind: "unreadable-mileage", weekKey: week.key, message: `A run in the week of ${week.key} has no readable distance, so its total cannot be checked. Fill it in on the review screen.` });
      if (printed === undefined || printed === null) continue;
      if (Math.abs(printed - total) > 0.51) {
        issues.push({ kind: "weekly-total", weekKey: week.key, printed, total, difference: Number((total - printed).toFixed(2)), message: `The week of ${week.key} adds up to ${total} mi, but the plan prints ${printed} mi.` });
      }
    }
    return { issues, weeks, blocking: issues.filter((issue) => BLOCKING_ISSUES.includes(issue.kind)) };
  }

  /* ---------- Merging into the saved plans ---------- */

  // The stored shape is { "2026-12-28": { savedAt, editedAt, sessions: [] } } keyed
  // by the Monday of the week, which is what the app's planKey() produces.
  function weekKeyFor(date) {
    const start = new Date(`${date}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    return start.toISOString().slice(0, 10);
  }

  // What one week's imported days add up to. A run with no readable distance is
  // left out rather than counted as zero, because the week cannot be checked
  // against the printed total until that distance is filled in.
  function weekMiles(sessions) {
    return Number(sessions.reduce((sum, session) => sum + (Number(session.miles) || 0), 0).toFixed(2));
  }

  function weekHasUnreadableMiles(sessions) {
    return sessions.some((session) => session.kind === "run" && session.miles === null);
  }

  // A session the import must not touch: one that is done, skipped, or matched to
  // a recorded run. Those describe what actually happened.
  function isKept(session) {
    return session?.status === "completed" || session?.status === "skipped" || Boolean(session?.matchedId);
  }

  // A day the import could not read a distance for. It stays a suggestion the
  // runner has to fill in: saving it with a made-up number would put a wrong total
  // on the board, and saving it with zero would look like a rest day.
  function needsMiles(session) {
    return session?.kind === "run" && session.miles === null;
  }

  // Whether an imported day says the same as the planned one, so there is nothing
  // to choose between.
  function sameSession(current, imported) {
    if (current.kind === "rest" && imported.kind === "rest") return true;
    return current.kind === imported.kind && current.type === imported.type
      && Math.abs((Number(current.miles) || 0) - (Number(imported.miles) || 0)) < 0.05
      && String(current.title || "") === String(imported.title || "") && String(current.detail || "") === String(imported.detail || "");
  }

  // Folds imported weeks into the saved plans. A day that is done, skipped or
  // matched is always kept. A day the runner planned differently is kept too,
  // unless they chose the imported version (`replacePlanned`); its notes stay.
  // Conflicts list both, so the review screen can show them before anything is saved.
  function mergeImportedPlans(plans, sessions, { replacePlanned = false } = {}) {
    const existing = plans && typeof plans === "object" && !Array.isArray(plans) ? plans : {};
    const merged = {};
    const conflicts = [];
    const added = [];
    const replaced = [];
    const now = new Date().toISOString();
    for (const [key, plan] of Object.entries(existing)) merged[key] = { ...plan, sessions: (plan?.sessions || []).map((session) => ({ ...session })) };

    for (const session of sessions) {
      const key = weekKeyFor(session.date);
      const { printedWeekday: _printed, ...rest } = session;
      const imported = { ...rest, status: "planned", matchedId: "" };
      const index = merged[key] ? merged[key].sessions.findIndex((other) => other.date === session.date) : -1;
      const current = index >= 0 ? merged[key].sessions[index] : null;
      // A run recorded on a rest day is still a rest day in the plan: it stays
      // when the import says rest, and may give way to a session the import has.
      if (current?.wasRest && imported.kind === "rest") continue;
      if (current && !current.wasRest && isKept(current)) { conflicts.push({ date: session.date, reason: "kept", existing: current }); continue; }
      if (current && sameSession(current, imported)) continue;
      if (current) {
        conflicts.push({ date: session.date, reason: "differs", existing: current, imported });
        if (!replacePlanned) continue;
        merged[key].sessions[index] = current.notes ? { ...imported, notes: current.notes } : imported;
        replaced.push(session.date);
      } else {
        if (!merged[key]) merged[key] = { savedAt: now, sessions: [] };
        merged[key].sessions.push(imported);
        added.push(session.date);
      }
      if (!merged[key].savedAt) merged[key].savedAt = now;
      merged[key].editedAt = now;
    }

    for (const plan of Object.values(merged)) plan.sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { plans: merged, conflicts, added, replaced };
  }

  // The synced-state cap: one key holds at most 256,000 bytes, and an 84-day plan
  // is a large part of that on its own.
  const MAX_STATE_BYTES = 256_000;
  function stateBytes(plans) {
    return new TextEncoder().encode(JSON.stringify(plans || {})).byteLength;
  }

  // Groups imported sessions into the weeks the review screen shows, oldest
  // first, with each week's mileage total and the printed total beside it.
  function reviewWeeks(sessions, printedTotals = {}) {
    return splitWeeks(sessions).map((week) => ({
      key: week.key,
      sessions: week.sessions,
      miles: weekMiles(week.sessions),
      incomplete: weekHasUnreadableMiles(week.sessions),
      printed: printedTotals[week.key] ?? null
    }));
  }

  const api = {
    NO_SESSIONS,
    MAX_PLAN_DAYS,
    BLOCKING_ISSUES,
    SESSION_TYPES,
    TYPE_WORDS,
    WEEKDAY_NAMES,
    DETAIL_MAX,
    TITLE_MAX,
    MAX_STATE_BYTES,
    readSessionType,
    readPrintedDate,
    readPrintedRange,
    readMiles,
    readWeeklyTotals,
    pairWeeklyTotals,
    readSessionList,
    collectSessions,
    resolveYear,
    dateKey,
    validDateKey,
    weekdayOf,
    weekKeyFor,
    weekMiles,
    weekHasUnreadableMiles,
    needsMiles,
    describeSession,
    normalizePlanSessions,
    splitWeeks,
    checkPlanSessions,
    mergeImportedPlans,
    isKept,
    stateBytes,
    reviewWeeks
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PlanChecks = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
