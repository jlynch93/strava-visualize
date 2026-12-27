
/* Importing a printed training plan: a plan usually exists as a PDF or a
   calendar document. This reads it in the browser with PDF.js, sends each page
   to the model through the Worker, checks the answer in code, and shows an
   editable review screen before anything is saved. Nothing reaches the saved
   plans until the runner confirms. */
const PLAN_IMPORT_MAX_PAGES = 14;
const PLAN_IMPORT_MAX_BYTES = 12_000_000;
// The review screen's state: the sessions read from the file, the issues found,
// and the weeks they belong to.
const planDraft = { sessions: [], issues: [], weeks: [], year: null, printedRange: null, scanned: 0, truncated: false, fileName: "" };

function planImportTypes() {
  return Object.entries(TrainingCore.SESSION_TYPES).map(([value, spec]) => `<option value="${value}">${escapeHtml(spec.label)}</option>`).join("");
}

function planImportWeekLabel(key) {
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// The plan's own label for a week, when it prints one, so a mismatched total is
// shown next to the words the runner can check against.
function planImportPrintedLabel(week) {
  return week.printed === null || week.printed === undefined ? "" : ` · the plan prints ${week.printed} mi`;
}

function planImportIssuesFor(weekKey) {
  return planDraft.issues.filter((issue) => issue.weekKey === weekKey);
}

// Re-runs the code checks over whatever the review screen now holds.
function planImportChecks() {
  const printedTotals = Object.fromEntries(planDraft.weeks.filter((week) => week.printed !== null).map((week) => [week.key, week.printed]));
  const PlanChecks = TrainingCore.PlanChecks;
  const checked = PlanChecks.checkPlanSessions(planDraft.sessions, { printedTotals, firstDate: planDraft.sessions[0]?.date });
  return { issues: checked.issues, weeks: PlanChecks.reviewWeeks(planDraft.sessions, printedTotals) };
}

function renderPlanImportReview() {
  const root = document.querySelector("#planImportReview");
  if (!root) return;
  const issues = planDraft.issues;
  const blocking = issues.filter((issue) => ["invalid-date", "duplicate", "gap"].includes(issue.kind));
  root.querySelector("#planImportSummary").textContent =
    `${planDraft.sessions.length} day${planDraft.sessions.length === 1 ? "" : "s"} across ${planDraft.weeks.length} week${planDraft.weeks.length === 1 ? "" : "s"}${planDraft.year ? ` from ${planDraft.year}` : ""}${planDraft.scanned ? ` · ${planDraft.scanned} page${planDraft.scanned === 1 ? "" : "s"} read as images` : ""}${planDraft.truncated ? ` · first ${PLAN_IMPORT_MAX_PAGES} pages of a longer file` : ""}.`;
  root.querySelector("#planImportIssues").innerHTML = issues.length
    ? `<ul class="plan-import-issues">${issues.map((issue) => `<li class="plan-import-issue plan-import-${escapeHtml(issue.kind)}">${escapeHtml(issue.message)}</li>`).join("")}</ul>`
    : '<p class="plan-import-clean">Every day has a valid date, no week has a gap, and each week adds up to the total the plan prints.</p>';
  root.querySelector("#planImportSave").disabled = Boolean(blocking.length) || !planDraft.sessions.length;

  const board = root.querySelector("#planImportWeeks");
  board.innerHTML = planDraft.weeks.map((week) => {
    const weekIssues = planImportIssuesFor(week.key);
    const mismatch = weekIssues.some((issue) => issue.kind === "weekly-total");
    const printed = planImportPrintedLabel(week);
    return `<details class="plan-import-week${mismatch ? " is-mismatched" : ""}"${weekIssues.length ? " open" : ""}>
      <summary><strong>Week of ${escapeHtml(planImportWeekLabel(week.key))}</strong> · ${week.miles} mi${week.incomplete ? " + unreadable" : ""}${escapeHtml(printed)}${weekIssues.length ? ` · ${weekIssues.length} issue${weekIssues.length === 1 ? "" : "s"}` : ""}</summary>
      <ol class="plan-import-days">${week.sessions.map((session) => {
        const index = planDraft.sessions.indexOf(session);
        const run = session.kind === "run";
        return `<li class="plan-import-day" data-index="${index}">
          <label class="plan-import-date"><span class="visually-hidden">Date</span><input type="date" value="${escapeHtml(session.date)}" data-field="date" aria-label="Date for this session"></label>
          <label class="plan-import-type"><span class="visually-hidden">Session type</span><select data-field="type" aria-label="Session type">${planImportTypes()}</select></label>
          <label class="plan-import-miles"><span class="visually-hidden">Miles</span><input type="number" inputmode="decimal" min="0" max="200" step="0.1" value="${run && session.miles !== null ? session.miles : ""}" placeholder="${run ? "unreadable" : "rest"}" data-field="miles" aria-label="Miles for this session"></label>
          <label class="plan-import-detail"><span class="visually-hidden">Description</span><input type="text" maxlength="500" value="${escapeHtml(session.detail || "")}" data-field="detail" aria-label="Description printed for this day"></label>
          <button type="button" class="plan-import-remove" data-action="remove-day" aria-label="Remove this day">Remove</button>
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
    if (Object.hasOwn(TrainingCore.SESSION_TYPES, type)) {
      session.type = type;
      session.kind = type === "rest" ? "rest" : "run";
      if (session.kind === "rest") session.miles = 0;
    }
    // A blank distance on a run stays unreadable. Turning it into zero would
    // quietly under-count the week and hide a page the model could not read.
    session.miles = miles === "" ? (session.kind === "run" ? null : 0) : Number(Number(miles).toFixed(2));
    session.detail = detail.trim().slice(0, 500);
  }
}

function setupPlanImport() {
  const controls = document.querySelector(".plan-controls");
  if (!controls || document.querySelector("#planImportInput")) return;
  controls.insertAdjacentHTML("beforeend", '<label class="file-button plan-import-button">Import a plan PDF<input id="planImportInput" type="file" accept="application/pdf,.pdf"></label>');
  document.body.insertAdjacentHTML("beforeend", `<dialog id="planImportReview" class="plan-import-dialog" aria-labelledby="planImportReviewTitle">
    <form method="dialog"><header><h2 id="planImportReviewTitle">Review the imported plan</h2><button type="submit" class="plan-import-close" aria-label="Close">&times;</button></header>
    <p id="planImportSummary" role="status"></p>
    <div id="planImportIssues"></div>
    <div id="planImportWeeks" class="plan-import-weeks"></div>
    <p class="plan-import-note">Weeks you already have keep any day that is done, skipped or matched to a run. Everything else here is a suggestion you can edit or remove before saving.</p>
    <p id="planImportStatus" class="plan-import-status" role="status"></p>
    <div class="plan-import-actions"><button type="button" id="planImportCancel" class="plan-import-cancel">Discard</button><button type="button" id="planImportSave" class="plan-import-save">Save these weeks</button></div></form>
  </dialog>`);

  const dialog = document.querySelector("#planImportReview");
  // Every edit re-runs the code checks, so a week whose printed total stops
  // matching is highlighted as soon as the runner changes it.
  const refresh = () => {
    readPlanImportReview(dialog);
    const checked = planImportChecks();
    planDraft.issues = checked.issues;
    planDraft.weeks = checked.weeks;
    renderPlanImportReview();
  };
  document.querySelector("#planImportCancel").addEventListener("click", () => dialog.close());
  document.querySelector("#planImportSave").addEventListener("click", () => { refresh(); savePlanImport(); });
  dialog.addEventListener("change", (event) => { if (event.target.closest(".plan-import-day")) refresh(); });
  dialog.addEventListener("click", (event) => {
    const row = event.target.closest('[data-action="remove-day"]')?.closest(".plan-import-day");
    if (!row) return;
    refresh();
    planDraft.sessions.splice(Number(row.dataset.index), 1);
    refresh();
  });

  document.querySelector("#planImportInput").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await importPlanFile(file);
  });
}

// Reads the file, extracts each page, and asks the model about the ones with
// text. A scanned page is rendered to an image and sent that way instead.
async function importPlanFile(file) {
  const status = document.querySelector("#planImportStatus");
  if (file.size > PLAN_IMPORT_MAX_BYTES) { setStatus("That PDF is too large. Import fewer pages at a time.", true); return; }
  if (!(await ensureAnalysisConsent())) return;
  const dialog = document.querySelector("#planImportReview");
  if (!dialog.open) dialog.showModal();
  status.textContent = `Reading ${file.name}…`;
  document.querySelector("#planImportSave").disabled = true;
  document.querySelector("#planImportWeeks").replaceChildren();

  let read;
  try {
    read = await PdfPlanImport.readPdfPages(new Uint8Array(await file.arrayBuffer()), {
      maxPages: PLAN_IMPORT_MAX_PAGES,
      onProgress: ({ index, total }) => { status.textContent = `Reading page ${index} of ${total}…`; }
    });
  } catch (error) {
    status.textContent = `${error.message} Try another PDF, or add the days yourself.`;
    return;
  }
  if (!read.pages.length) { status.textContent = "That PDF has no pages."; return; }

  const pages = [];
  for (const page of read.pages) {
    if (!page.scanned) { pages.push({ text: page.text, image: null }); continue; }
    status.textContent = `Reading page ${page.index} as an image…`;
    try { pages.push({ text: "", image: await PdfPlanImport.renderPageImage(page.page) }); }
    catch { pages.push({ text: "", image: null }); }
  }

  status.textContent = `Asking the analysis service about ${pages.length} page${pages.length === 1 ? "" : "s"}…`;
  let data;
  try {
    const response = await fetch("/api/plan-import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pages })
    });
    data = await readApiJson(response);
    if (!response.ok) throw new Error(data.error || "The plan could not be read.");
  } catch (error) {
    status.textContent = error.message;
    return;
  }

  planDraft.sessions = data.sessions;
  planDraft.year = data.year;
  planDraft.printedRange = data.printedRange;
  planDraft.scanned = pages.filter((page) => page.image).length;
  planDraft.truncated = read.truncated;
  planDraft.fileName = file.name;
  const checked = planImportChecks();
  planDraft.issues = checked.issues;
  planDraft.weeks = checked.weeks;
  status.textContent = "";
  renderPlanImportReview();
}

// Folds the reviewed sessions into the saved plans. Existing weeks are merged,
// never replaced, and a day that is done, skipped or matched to a run is kept.
function savePlanImport() {
  const status = document.querySelector("#planImportStatus");
  const PlanChecks = TrainingCore.PlanChecks;
  const unreadable = planDraft.sessions.filter(PlanChecks.needsMiles);
  if (unreadable.length) {
    // A made-up distance would put a wrong weekly total on the board, so the
    // runner fills these in first rather than being told after the save.
    status.textContent = `Fill in the distance for ${unreadable.length} day${unreadable.length === 1 ? "" : "s"} the plan did not read: ${unreadable.map((session) => session.date).join(", ")}.`;
    return;
  }
  const merged = PlanChecks.mergeImportedPlans(acceptedPlans, planDraft.sessions);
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
  const kept = merged.conflicts.length;
  setStatus(saved
    ? `Saved ${merged.added.length} day${merged.added.length === 1 ? "" : "s"}${kept ? `; ${kept} existing day${kept === 1 ? "" : "s"} were kept as they were` : ""}.`
    : "Saved in this tab. Browser storage failed; back up your plan before closing.", !saved);
}
