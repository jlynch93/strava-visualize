const { test, expect } = require("@playwright/test");

// A small real PDF, so PDF.js runs in the browser as it does for a runner. Each
// page is a list of [x, y, text], in the order the file stores them.
function pdf(pages) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  pages.forEach((lines, index) => {
    const stream = `BT /F1 10 Tf ${lines.map(([x, y, text]) => `1 0 0 1 ${x} ${y} Tm (${text}) Tj`).join(" ")} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => { const offset = body.length; body += `${index + 1} 0 obj\n${object}\nendobj\n`; return offset; });
  const xref = body.length;
  return Buffer.from(`${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}

const PLAN_PDF = pdf([
  [[40, 560, "SUB-20 5K TRAINING CALENDAR"], [40, 540, "February 1, 2027 - February 7, 2027"], [40, 520, "PACE GUIDE easy 8:40-9:20 per mile"]],
  [
    [40, 560, "WEEK 01 Feb 1 - Feb 7 FOUNDATION 24 MI / WEEK"],
    [40, 520, "MON 1 9 mi"], [40, 505, "INTERVALS"], [40, 490, "4 x 800m in"], [40, 475, "3:08-3:12, 2:30 jog"],
    [200, 520, "TUE 2 8 mi"], [200, 505, "EASY RUN"], [200, 490, "Easy effort"], [200, 475, "all the way"]
  ]
]);

const day = (date, miles, type, title, detail) => ({ date, miles, type, kind: type === "rest" ? "rest" : "run", title, detail, status: "planned", matchedId: "" });
const SESSIONS = [
  day("2027-02-01", 9, "quality", "Intervals", "4 x 800m in 3:08-3:12, 2:30 jog"),
  day("2027-02-02", 8, "easy", "Easy run", "Easy effort all the way"),
  day("2027-02-03", 0, "rest", "Rest", "Full day off"),
  day("2027-02-04", 7, "easy", "Easy run", "Easy effort")
];

async function openPlanner(page, plans) {
  if (plans) await page.addInitScript((value) => { if (!localStorage.getItem("run-trends-plans-v1")) localStorage.setItem("run-trends-plans-v1", JSON.stringify(value)); }, plans);
  await page.goto("/");
  await page.getByRole("button", { name: "Preview demo data", exact: true }).click();
  await expect(page.locator("#activityCount")).toContainText(/runs in range/);
  await page.getByRole("link", { name: "Plan", exact: true }).click();
}

async function importPlan(page) {
  await page.locator("#planImportInput").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: PLAN_PDF });
  const consent = page.locator("#allowAnalysisButton");
  // Consent is asked once; after that the review opens straight away.
  await expect(page.locator("#analysisConsent[open], #planImportReview[open]")).toBeVisible();
  if (await consent.isVisible()) await consent.click();
}

const savedPlans = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("run-trends-plans-v1") || "{}"));

test("a plan PDF is read, reviewed, edited and saved", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let sent;
  await page.route("**/api/plan-import", (route) => { sent = route.request().postDataJSON(); return route.fulfill({ json: { sessions: SESSIONS, issues: [], printedTotals: { "2027-02-01": 24 }, year: 2027 } }); });
  await openPlanner(page);
  await importPlan(page);

  const review = page.locator("#planImportReview");
  await expect(review.locator("#planImportSummary")).toHaveText("4 days across 1 week from 2027.");
  await expect(review.locator("#planImportIssues")).toContainText("Each week adds up to the total the plan prints.");
  // Neighbouring days keep their own wrapped lines.
  expect(sent.pages).toHaveLength(2);
  expect(sent.pages[1].text).toContain("4 x 800m in\n3:08-3:12, 2:30 jog\nTUE 2 8 mi\nEASY RUN\nEasy effort\nall the way");

  // An edit re-runs the checks and keeps the week open.
  await review.locator(".plan-import-week > summary").click();
  const miles = review.getByLabel("Miles for this session");
  await miles.nth(1).fill("10");
  await miles.nth(1).press("Enter");
  await expect(review).toBeVisible();
  await expect(review.locator("#planImportIssues")).toContainText("adds up to 26 mi, but the plan prints 24 mi");
  await expect(miles.nth(1)).toBeVisible();
  await miles.nth(1).fill("8");
  await miles.nth(1).press("Tab");
  await expect(review.locator("#planImportIssues")).toContainText("Each week adds up");

  // Removing a day leaves a gap, which warns without blocking the save.
  await review.getByRole("button", { name: "Remove this day" }).nth(2).click();
  await expect(review.locator("#planImportIssues")).toContainText("No day for 2027-02-03");
  await review.getByRole("button", { name: "Save these weeks" }).click();
  await expect(review).toBeHidden();
  const saved = (await savedPlans(page))["2027-02-01"].sessions;
  expect(saved.map((session) => [session.date, session.title, session.miles])).toEqual([["2027-02-01", "Intervals", 9], ["2027-02-02", "Easy run", 8], ["2027-02-04", "Easy run", 7]]);
  // The saved plan passes the app's own validation, so a reload keeps it.
  await page.reload();
  expect(Object.keys(await savedPlans(page))).toContain("2027-02-01");
  expect(errors).toEqual([]);
});

test("days already planned are shown, and replaced only when the runner says so", async ({ page }) => {
  await page.route("**/api/plan-import", (route) => route.fulfill({ json: { sessions: SESSIONS, issues: [], printedTotals: {}, year: 2027 } }));
  await openPlanner(page, { "2027-02-01": { savedAt: "2027-01-01T00:00:00.000Z", sessions: [
    { ...day("2027-02-01", 4, "easy", "Easy run", ""), status: "completed" },
    day("2027-02-02", 5, "steady", "Steady run", "Mine")
  ] } });
  const review = page.locator("#planImportReview");
  const save = review.getByRole("button", { name: "Save these weeks" });

  await importPlan(page);
  await expect(review.locator("#planImportIssues")).toContainText("No weekly totals were found");
  await expect(review.locator("#planImportExisting")).toContainText("You already planned 1 of these days differently");
  await review.locator(".plan-import-week > summary").click();
  await expect(review).toContainText("Stays as it is: Easy run, 4.0 mi (completed).");
  await expect(review).toContainText("Your plan stays: Steady run, 5.0 mi.");
  await save.click();
  const titles = async () => (await savedPlans(page))["2027-02-01"].sessions.map((session) => `${session.title} ${session.miles}`);
  expect(await titles()).toEqual(["Easy run 4", "Steady run 5", "Rest 0", "Easy run 7"]);

  await importPlan(page);
  await review.getByLabel("Use the imported days").check();
  await review.locator(".plan-import-week > summary").click();
  await expect(review).toContainText("Replaces your plan: Steady run, 5.0 mi.");
  await save.click();
  expect(await titles()).toEqual(["Easy run 4", "Easy run 8", "Rest 0", "Easy run 7"]);
});

test("a failed import says so and leaves nothing from the last one", async ({ page }) => {
  let fail = false;
  await page.route("**/api/plan-import", (route) => (fail ? route.fulfill({ status: 502, json: { error: "The analysis service is busy." } }) : route.fulfill({ json: { sessions: SESSIONS, issues: [], printedTotals: {}, year: 2027 } })));
  await openPlanner(page);
  await importPlan(page);
  const review = page.locator("#planImportReview");
  await expect(review.locator(".plan-import-week")).toHaveCount(1);
  await review.getByRole("button", { name: "Discard" }).click();
  fail = true;
  await importPlan(page);
  await expect(review.locator("#planImportStatus")).toHaveText("The analysis service is busy.");
  await expect(review.locator(".plan-import-week")).toHaveCount(0);
  await expect(review.getByRole("button", { name: "Save these weeks" })).toBeDisabled();
});
