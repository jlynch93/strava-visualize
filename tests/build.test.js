const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const os = require("node:os");
test("production HTML points to existing content-fingerprinted assets with cache rules", () => {
  const repo = path.resolve(__dirname, "..");
  const result = spawnSync(process.execPath, ["scripts/build-assets.js"], { cwd: repo, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const output = path.join(repo, ".build/public");
  const manifest = JSON.parse(fs.readFileSync(path.join(output, "asset-manifest.json"), "utf8"));
  const html = fs.readFileSync(path.join(output, "index.html"), "utf8");
  assert.equal(Object.keys(manifest).length, 17);
  for (const [source, filename] of Object.entries(manifest)) {
    const content = fs.readFileSync(path.join(repo, "public", source));
    const hash = createHash("sha256").update(content).digest("hex").slice(0, 12);
    assert.ok(filename.includes(hash));
    assert.ok(html.includes(`/${filename}"`));
    assert.deepEqual(fs.readFileSync(path.join(output, filename)), content);
  }
  assert.match(fs.readFileSync(path.join(output, "_headers"), "utf8"), /immutable/);
});

test("crawler files ship in the build and point crawlers at the real pages", () => {
  const repo = path.resolve(__dirname, "..");
  spawnSync(process.execPath, ["scripts/build-assets.js"], { cwd: repo, encoding: "utf8" });
  const output = path.join(repo, ".build/public");

  // The SPA fallback serves index.html for unknown paths, so these files only
  // help if they exist as real assets in the deployment.
  const robots = fs.readFileSync(path.join(output, "robots.txt"), "utf8");
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/runlore\.app\/sitemap\.xml/);

  const sitemap = fs.readFileSync(path.join(output, "sitemap.xml"), "utf8");
  assert.match(sitemap, /<loc>https:\/\/runlore\.app\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/runlore\.app\/guide<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/runlore\.app\/privacy<\/loc>/);

  // llms.txt describes the app for AI crawlers and must not name private data.
  const llms = fs.readFileSync(path.join(output, "llms.txt"), "utf8");
  assert.match(llms, /Runlore/);
  assert.match(llms, /https:\/\/runlore\.app\/privacy/);

  // Canonicals collapse the query-string duplicates the app itself creates.
  for (const [file, canonical] of [["index.html", "https://runlore.app/"], ["guide.html", "https://runlore.app/guide"], ["privacy.html", "https://runlore.app/privacy"]]) {
    const html = fs.readFileSync(path.join(output, file), "utf8");
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`), `${file} is missing its canonical link`);
  }

  // Bing site verification: the token file must ship at the site root, or the
  // SPA fallback answers Bing's check with HTML and verification fails silently.
  const bing = fs.readFileSync(path.join(output, "BingSiteAuth.xml"), "utf8");
  assert.match(bing, /<users>\s*<user>[A-F0-9]{32}<\/user>\s*<\/users>/);

  // Everything the sitemap and llms.txt advertise must resolve, or a crawler
  // gets the SPA fallback's index.html with a 200 instead of the page.
  for (const [, page] of sitemap.matchAll(/<loc>https:\/\/runlore\.app\/([^<]*)<\/loc>/g)) {
    const file = page === "" ? "index.html" : `${page}.html`;
    assert.ok(fs.existsSync(path.join(output, file)), `sitemap lists ${page} but ${file} is not built`);
  }
});

test("the guide page is real server-rendered content and its numbers match the code", () => {
  const repo = path.resolve(__dirname, "..");
  spawnSync(process.execPath, ["scripts/build-assets.js"], { cwd: repo, encoding: "utf8" });
  const output = path.join(repo, ".build/public");
  const guide = fs.readFileSync(path.join(output, "guide.html"), "utf8");

  // The dashboard is client-rendered; this page is the one part with prose to index.
  // Stripping tags must leave substantial readable text, not a shell.
  const text = guide.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.ok(text.length > 2000, `guide has only ${text.length} characters of text`);

  // Crawler-visible copy quoting a formula or threshold must agree with the code.
  // A wrong time constant here would be a real bug in published documentation.
  const core = fs.readFileSync(path.join(output, "fitness-core.js"), "utf8");
  const training = fs.readFileSync(path.join(output, "training-core.js"), "utf8");
  const expectations = [
    ["42-day fitness constant", /fitnessDecay = 1 - Math\.exp\(-1 \/ 42\)/, "42-day"],
    ["7-day fatigue constant", /fatigueDecay = 1 - Math\.exp\(-1 \/ 7\)/, "7-day"],
    ["threshold heart-rate reserve", /THRESHOLD_HRR = 0\.88/, "88% of reserve"],
    ["form ratio floor", /Math\.max\(fitness, 10\)/, "floored at 10"],
    ["very fresh band", /ratio > 0\.25/, "above 0.25"],
    ["overreaching band", /ratio > -0\.3/, "below −0.30"],
    ["form weight", /label: "Form", weight: 0\.4/, "<td>40%</td>"],
    ["training cycle weight", /label: "Training cycle", weight: 0\.2/, "<td>20%</td>"],
    ["load ramp weight", /label: "Load ramp", weight: 0\.25/, "<td>25%</td>"],
    ["check-in weight", /label: "Your check-in", weight: 0\.15/, "<td>15%</td>"],
    ["VO2 window", /windowDays = 42/, "42-day window"],
    ["VO2 minimum run", /meters < 3000 \|\| seconds < 20 \* 60/, "at least 3 km"],
    ["steady ACWR ceiling", /acwr <= 1\.3/, "0.8 to 1.3"],
    ["spiking ACWR floor", /acwr <= 1\.5 \?[\s\S]*Spiking above your base/, "above 1.5"],
    ["ramp rate window", /begin\.setDate\(begin\.getDate\(\) - 28\)/, "two complete calendar weeks"]
  ];
  for (const [label, pattern, claim] of expectations) {
    const source = pattern.source.startsWith("begin") ? training : core;
    assert.match(source, pattern, `${label} no longer matches fitness-core/training-core; update the guide`);
    assert.ok(guide.includes(claim), `guide does not state the ${label} it claims`);
  }
});

test("public pages carry structured data and a readable no-JavaScript fallback", () => {
  const repo = path.resolve(__dirname, "..");
  spawnSync(process.execPath, ["scripts/build-assets.js"], { cwd: repo, encoding: "utf8" });
  const output = path.join(repo, ".build/public");

  const home = fs.readFileSync(path.join(output, "index.html"), "utf8");
  const block = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(block, "index.html has no JSON-LD");
  const graph = JSON.parse(block[1])["@graph"];
  const types = graph.map((node) => node["@type"]);
  assert.deepEqual([...types].sort(), ["Organization", "SoftwareApplication", "WebSite"]);
  const application = graph.find((node) => node["@type"] === "SoftwareApplication");
  assert.equal(application.applicationCategory, "FitnessApplication");
  assert.ok(application.url.startsWith("https://runlore.app/"));
  assert.equal(application.isAccessibleForFree, true);

  // The guide is cited as an Article and must name itself consistently.
  const guide = fs.readFileSync(path.join(output, "guide.html"), "utf8");
  const guideLd = JSON.parse(guide.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(guideLd["@type"], "Article");
  assert.equal(guideLd.mainEntityOfPage, "https://runlore.app/guide");

  // Without JavaScript the dashboard renders nothing and body.is-loading is never
  // cleared, so the fallback must both describe the app and hide the stuck shell.
  const noscript = home.match(/<noscript>([\s\S]*?)<\/noscript>/);
  assert.ok(noscript, "index.html has no <noscript> fallback");
  // The stuck shell is hidden by id, not by a .app-loading selector, which the
  // dashboard's own rule would otherwise win against.
  assert.match(noscript[1], /body\.is-loading \.app#app \{ display: none; \}/);
  assert.ok(noscript[1].includes('href="/guide"'), "the fallback must link to the guide page");
  assert.ok(noscript[1].includes('href="/privacy"'), "the fallback must link to the privacy policy");
  const fallbackText = noscript[1].replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ");
  assert.match(fallbackText, /Strava and Garmin/);
});

test("direct Wrangler deploy builds assets from a checkout with no build output", { timeout: 60_000 }, () => {
  const repo = path.resolve(__dirname, "..");
  const prefix = path.join(os.tmpdir(), "strava-clean-deploy-");
  const checkout = fs.mkdtempSync(prefix);
  try {
    for (const entry of ["public", "src", "shared", "scripts", "package.json", "wrangler.jsonc"]) {
      fs.cpSync(path.join(repo, entry), path.join(checkout, entry), { recursive: true });
    }
    assert.equal(fs.existsSync(path.join(checkout, ".build/public")), false);
    const result = spawnSync(process.execPath, [path.join(repo, "node_modules/wrangler/bin/wrangler.js"), "deploy", "--dry-run", "--outdir", ".build/worker"], {
      cwd: checkout, encoding: "utf8", timeout: 55_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" }
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.ok(fs.existsSync(path.join(checkout, ".build/public/index.html")));
    assert.ok(fs.existsSync(path.join(checkout, ".build/public/asset-manifest.json")));
    assert.match(result.stdout, /Built 17 fingerprinted assets/);
  } finally {
    if (!path.resolve(checkout).startsWith(path.resolve(prefix))) throw new Error("Unexpected temporary checkout path.");
    fs.rmSync(checkout, { recursive: true, force: true });
  }
});
