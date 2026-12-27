
/* Importing a printed training plan: a plan usually exists as a PDF or a
   calendar document. This reads it in the browser with PDF.js, sends each page
   to the model through the Worker, checks the answer in code, and shows an
   editable review screen before anything is saved. Nothing reaches the saved
   plans until the runner confirms. */
const PLAN_IMPORT_MAX_PAGES = 14;
const PLAN_IMPORT_MAX_BYTES = 12_000_000;
// The review screen's state: the sessions read from the file, the issues found,
// and the weeks they belong to.
const emptyPlanDraft = () => ({ sessions: [], issues: [], leftOut: [], weeks: [], printedTotals: {}, conflicts: [], year: null, scanned: 0, truncated: false });
let planDraft = emptyPlanDraft();

function planImportTypes() {
  return Object.entries(TrainingCore.SESSION_TYPES).map(([value, spec]) => `<option value="${value}">${escapeHtml(spec.label)}</option>`).join("");
}

function planImportWeekLabel(key) {
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// The plan's own label for a week, when it prints one, so a mismatched total is
// shown next to the words the runner can check against.
function planImportPrintedLabel(week) {
  if (week.printed === null || week.printed === undefined) return "";
  return week.printed === week.miles ? " · matches the plan" : ` · the plan prints ${week.printed} mi`;
}

function planImportIssuesFor(weekKey) {
  return planDraft.issues.filter((issue) => issue.weekKey === weekKey);
}

// Re-runs the code checks over whatever the review screen now holds.
function checkPlanDraft() {
  const checked = PlanChecks.checkPlanSessions(planDraft.sessions, { printedTotals: planDraft.printedTotals, firstDate: planDraft.sessions[0]?.date });
  planDraft.issues = [...planDraft.leftOut, ...checked.issues];
  planDraft.weeks = PlanChecks.reviewWeeks(planDraft.sessions, planDraft.printedTotals);
  planDraft.conflicts = PlanChecks.mergeImportedPlans(acceptedPlans, planDraft.sessions).conflicts;
}

// Said only when there is nothing to report, and only about what was checked:
// a plan without printed totals has had no mileage check.
function planImportAllClear() {
  const compared = planDraft.weeks.filter((week) => week.printed !== null).length;
  const dates = "Every day has a valid date and no day is missing.";
  if (!compared) return `${dates} No weekly totals were found in the file, so check the distances yourself.`;
  if (compared < planDraft.weeks.length) return `${dates} ${compared} of ${planDraft.weeks.length} weeks have a printed total, and those add up. Check the distances in the others yourself.`;
  return `${dates} Each week adds up to the total the plan prints.`;
}

function planImportReplaces() {
  return document.querySelector('input[name="planImportExisting"]:checked')?.value === "replace";
}

// What happens to a day the runner already has, shown next to that day.
function planImportExistingNote(session) {
  const conflict = planDraft.conflicts.find((item) => item.date === session.date);
  if (!conflict) return "";
  const { existing } = conflict;
  const label = `${existing.title}${existing.kind === "run" ? `, ${displayDistance(existing.miles)}` : ""}`;
  if (conflict.reason === "kept") return `Stays as it is: ${label} (${existing.status === "planned" ? "matched to a run" : existing.status}).`;
  return planImportReplaces() ? `Replaces your plan: ${label}.` : `Your plan stays: ${label}.`;
}

function renderPlanImportReview() {
  const root = document.querySelector("#planImportReview");
  if (!root) return;
  const issues = planDraft.issues;
  const blocking = issues.filter((issue) => PlanChecks.BLOCKING_ISSUES.includes(issue.kind));
  root.querySelector("#planImportSummary").textContent =
    `${planDraft.sessions.length} day${planDraft.sessions.length === 1 ? "" : "s"} across ${planDraft.weeks.length} week${planDraft.weeks.length === 1 ? "" : "s"}${planDraft.year ? ` from ${planDraft.year}` : ""}${planDraft.scanned ? ` · ${planDraft.scanned} page${planDraft.scanned === 1 ? "" : "s"} read as images` : ""}${planDraft.truncated ? ` · first ${PLAN_IMPORT_MAX_PAGES} pages of a longer file` : ""}.`;
  root.querySelector("#planImportIssues").innerHTML = issues.length
    ? `<ul class="plan-import-issues">${issues.map((issue) => `<li class="plan-import-issue plan-import-${escapeHtml(issue.kind)}">${escapeHtml(issue.message)}</li>`).join("")}</ul>`
    : `<p class="plan-import-clean">${escapeHtml(planImportAllClear())}</p>`;
  const differing = planDraft.conflicts.filter((conflict) => conflict.reason === "differs").length;
  root.querySelector("#planImportExisting").hidden = !differing;
  root.querySelector("#planImportExistingCount").textContent = `You already planned ${differing} of these days differently`;
  root.querySelector("#planImportSave").disabled = Boolean(blocking.length) || !planDraft.sessions.length;

  const board = root.querySelector("#planImportWeeks");
  // Redrawing after an edit must not close the week being edited or lose the
  // field the runner just moved to.
  const open = new Set([...board.querySelectorAll(".plan-import-week[open]")].map((week) => week.dataset.week));
  const active = document.activeElement?.closest?.("#planImportWeeks .plan-import-day");
  const focus = active ? { index: active.dataset.index, field: document.activeElement.dataset.field } : null;
  board.innerHTML = planDraft.weeks.map((week) => {
    const weekIssues = planImportIssuesFor(week.key);
    const mismatch = weekIssues.some((issue) => issue.kind === "weekly-total");
    const printed = planImportPrintedLabel(week);
    return `<details class="plan-import-week${mismatch ? " is-mismatched" : ""}" data-week="${escapeHtml(week.key)}"${weekIssues.length || open.has(week.key) ? " open" : ""}>
      <summary><strong>Week of ${escapeHtml(planImportWeekLabel(week.key))}</strong> · ${week.miles} mi${week.incomplete ? " + unreadable" : ""}${escapeHtml(printed)}${weekIssues.length ? ` · ${weekIssues.length} issue${weekIssues.length === 1 ? "" : "s"}` : ""}</summary>
      <ol class="plan-import-days">${week.sessions.map((session) => {
        const index = planDraft.sessions.indexOf(session);
        const run = session.kind === "run";
        const existing = planImportExistingNote(session);
        return `<li class="plan-import-day" data-index="${index}">
          <label class="plan-import-date"><span class="visually-hidden">Date</span><input type="date" value="${escapeHtml(session.date)}" data-field="date" aria-label="Date for this session"></label>
          <label class="plan-import-type"><span class="visually-hidden">Session type</span><select data-field="type" aria-label="Session type">${planImportTypes()}</select></label>
          <label class="plan-import-miles"><span class="visually-hidden">Miles</span><input type="number" inputmode="decimal" min="0" max="200" step="0.1" value="${run && session.miles !== null ? session.miles : ""}" placeholder="${run ? "unreadable" : "rest"}" data-field="miles" aria-label="Miles for this session"></label>
          <label class="plan-import-detail"><span class="visually-hidden">Description</span><input type="text" maxlength="500" value="${escapeHtml(session.detail || "")}" data-field="detail" aria-label="Description printed for this day"></label>
          <button type="button" class="plan-import-remove" data-action="remove-day" aria-label="Remove this day">Remove</button>
          ${existing ? `<p class="plan-import-existing-note">${escapeHtml(existing)}</p>` : ""}
        </li>`;
      }).join("")}</ol>
      ${weekIssues.length ? `<ul class="plan-import-issues plan-import-week-issues">${weekIssues.map((issue) => `<li class="plan-import-issue plan-import-${escapeHtml(issue.kind)}">${escapeHtml(issue.message)}</li>`).join("")}</ul>` : ""}
    </details>`;
  }).join("");
  // The type selects are filled in after the markup exists, since their options
  // are generated from the app's session types.
  for (const select of board.querySelectorAll('[data-field="type"]')) {
    const session = planDraft.sessions[Number(select.closest(".plan-import-day").dataset.index)];
    select.value = session?.type || "rest";
  }
  if (focus?.field) board.querySelector(`.plan-import-day[data-index="${focus.index}"] [data-field="${focus.field}"]`)?.focus();
}

// Reads the review screen back into sessions. A blank distance on a run stays
// unreadable rather than becoming zero.
function readPlanImportReview(root) {
  for (const row of root.querySelectorAll(".plan-import-day")) {
    const session = planDraft.sessions[Number(row.dataset.index)];
    if (!session) continue;
    const date = row.querySelector('[data-field="date"]').value;
    const type = row.querySelector('[data-field="type"]').value;
    const miles = row.querySelector('[data-field="miles"]').value;
    const detail = row.querySelector('[data-field="detail"]').value;
    if (date) session.date = date;
    if (type !== session.type && Object.hasOwn(TrainingCore.SESSION_TYPES, type)) {
      // The printed heading no longer describes the day once its type changes.
      session.title = TrainingCore.SESSION_TYPES[type].title;
      session.type = type;
      session.kind = type === "rest" ? "rest" : "run";
    }
    // A blank distance on a run stays unreadable. Turning it into zero would
    // quietly under-count the week and hide a page the model could not read.
    session.miles = session.kind === "rest" ? 0 : miles === "" ? null : Math.min(200, Math.max(0, Number(Number(miles).toFixed(2))));
    session.detail = detail.trim().slice(0, 500);
  }
}

function setupPlanImport() {
  const controls = document.querySelector(".plan-controls");
  if (!controls || document.querySelector("#planImportInput")) return;
  controls.insertAdjacentHTML("beforeend", '<label class="file-button plan-import-button">Import a plan PDF<input id="planImportInput" type="file" accept="application/pdf,.pdf"></label>');
  document.body.insertAdjacentHTML("beforeend", `<dialog id="planImportReview" class="plan-import-dialog" aria-labelledby="planImportReviewTitle">
    <form><header><h2 id="planImportReviewTitle">Review the imported plan</h2><button type="button" class="plan-import-close" aria-label="Close">&times;</button></header>
    <p id="planImportSummary" role="status"></p>
    <div id="planImportIssues"></div>
    <fieldset id="planImportExisting" class="plan-import-existing" hidden><legend id="planImportExistingCount"></legend>
      <label><input type="radio" name="planImportExisting" value="keep" checked> Keep my planned days</label>
      <label><input type="radio" name="planImportExisting" value="replace"> Use the imported days</label>
    </fieldset>
    <div id="planImportWeeks" class="plan-import-weeks"></div>
    <p class="plan-import-note">Nothing is saved yet: edit or remove any day first. A day that is done, skipped or matched to a run always stays as it is.</p>
    <p id="planImportStatus" class="plan-import-status" role="status"></p>
    <div class="plan-import-actions"><button type="button" id="planImportCancel" class="plan-import-cancel">Discard</button><button type="button" id="planImportSave" class="plan-import-save">Save these weeks</button></div></form>
  </dialog>`);

  const dialog = document.querySelector("#planImportReview");
  // Every edit re-runs the code checks, so a week whose printed total stops
  // matching is highlighted as soon as the runner changes it.
  const refresh = () => {
    readPlanImportReview(dialog);
    checkPlanDraft();
    renderPlanImportReview();
  };
  // Enter in a field applies the edit; it must not close the review and lose it.
  dialog.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); refresh(); });
  dialog.querySelector(".plan-import-close").addEventListener("click", () => dialog.close());
  document.querySelector("#planImportCancel").addEventListener("click", () => dialog.close());
  document.querySelector("#planImportSave").addEventListener("click", () => {
    refresh();
    if (!document.querySelector("#planImportSave").disabled) savePlanImport();
  });
  dialog.addEventListener("change", (event) => { if (event.target.closest(".plan-import-day, #planImportExisting")) refresh(); });
  dialog.addEventListener("click", (event) => {
    const row = event.target.closest('[data-action="remove-day"]')?.closest(".plan-import-day");
    if (!row) return;
    readPlanImportReview(dialog);
    planDraft.sessions.splice(Number(row.dataset.index), 1);
    checkPlanDraft();
    renderPlanImportReview();
  });

  document.querySelector("#planImportInput").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await importPlanFile(file);
  });
}

// Opens the review, reads the file and shows the result. Whatever goes wrong on
// the way is said in the dialog, so it never sits on "Asking…" forever.
async function importPlanFile(file) {
  if (file.size > PLAN_IMPORT_MAX_BYTES) { setStatus("That PDF is too large. Import fewer pages at a time.", true); return; }
  if (!(await ensureAnalysisConsent())) return;
  const dialog = document.querySelector("#planImportReview");
  const status = document.querySelector("#planImportStatus");
  // Nothing from an earlier import may show through while this one is read.
  const draft = emptyPlanDraft();
  planDraft = draft;
  for (const id of ["#planImportSummary", "#planImportIssues", "#planImportWeeks"]) document.querySelector(id).replaceChildren();
  document.querySelector("#planImportExisting").hidden = true;
  document.querySelector('input[name="planImportExisting"][value="keep"]').checked = true;
  document.querySelector("#planImportSave").disabled = true;
  if (!dialog.open) dialog.showModal();
  // Closing the review and starting another import leaves this one behind.
  const say = (message) => { if (planDraft === draft) status.textContent = message; };
  try {
    say(`Reading ${file.name}…`);
    const result = await readPlanFile(file, say);
    if (planDraft !== draft) return;
    Object.assign(draft, result);
    checkPlanDraft();
    renderPlanImportReview();
    say("");
  } catch (error) {
    say(error.message || "The plan could not be read. Try again, or add the days yourself.");
  }
}

// Extracts each page and asks the model about it. A scanned page is rendered to
// an image and sent that way instead.
async function readPlanFile(file, say) {
  let read;
  try {
    read = await PdfPlanImport.readPdfPages(new Uint8Array(await file.arrayBuffer()), {
      maxPages: PLAN_IMPORT_MAX_PAGES,
      onProgress: ({ index, total }) => say(`Reading page ${index} of ${total}…`)
    });
  } catch (error) {
    throw new Error(`${error.message} Try another PDF, or add the days yourself.`);
  }
  if (!read.pages.length) throw new Error("That PDF has no pages.");

  const pages = [];
  for (const page of read.pages) {
    if (!page.scanned) { pages.push({ text: page.text, image: null }); continue; }
    say(`Reading page ${page.index} as an image…`);
    try { pages.push({ text: "", image: await PdfPlanImport.renderPageImage(page.page) }); }
    catch { throw new Error(`Page ${page.index} is a scan this browser could not read. Try another PDF, or add the days yourself.`); }
  }

  say(`Asking the analysis service about ${pages.length} page${pages.length === 1 ? "" : "s"}. This can take a minute…`);
  const response = await fetch("/api/plan-import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pages })
  });
  const data = await readApiJson(response);
  if (!response.ok) throw new Error(data.error || "The plan could not be read.");
  return {
    sessions: data.sessions,
    printedTotals: data.printedTotals || {},
    // Days the Worker could not place; the other checks run again here.
    leftOut: (data.issues || []).filter((issue) => issue.kind === "unusable-date"),
    year: data.year,
    scanned: pages.filter((page) => page.image).length,
    truncated: read.truncated
  };
}

// Folds the reviewed sessions into the saved plans. A day that is done, skipped
// or matched to a run is kept; other planned days follow the runner's choice.
function savePlanImport() {
  const status = document.querySelector("#planImportStatus");
  const unreadable = planDraft.sessions.filter(PlanChecks.needsMiles);
  if (unreadable.length) {
    // A made-up distance would put a wrong weekly total on the board, so the
    // runner fills these in first rather than being told after the save.
    status.textContent = `Fill in the distance for ${unreadable.length} day${unreadable.length === 1 ? "" : "s"} the plan did not read: ${unreadable.map((session) => session.date).join(", ")}.`;
    return;
  }
  const merged = PlanChecks.mergeImportedPlans(acceptedPlans, planDraft.sessions, { replacePlanned: planImportReplaces() });
  const size = PlanChecks.stateBytes(merged.plans);
  if (size > PlanChecks.MAX_STATE_BYTES) {
    status.textContent = `Saving all of these weeks needs about ${Math.ceil(size / 1000)} KB, but one saved plan holds at most ${Math.ceil(PlanChecks.MAX_STATE_BYTES / 1000)} KB. Remove some weeks and save again.`;
    return;
  }
  acceptedPlans = merged.plans;
  const saved = savePlans();
  const first = planDraft.weeks[0];
  if (first) {
    selectedPlanOffset = Math.round((TrainingCore.weekStart(new Date(`${first.key}T12:00:00`)) - TrainingCore.weekStart(new Date())) / (7 * 86400000));
  }
  document.querySelector("#planImportReview").close();
  render();
  const written = merged.added.length + merged.replaced.length;
  const kept = merged.conflicts.length - merged.replaced.length;
  setStatus(saved
    ? `Saved ${written} day${written === 1 ? "" : "s"}${kept ? `; ${kept} existing day${kept === 1 ? " was" : "s were"} kept` : ""}.`
    : "Saved in this tab. Browser storage failed; back up your plan before closing.", !saved);
}
