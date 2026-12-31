// Screenshot helper: node design/scripts/shoot.cjs <jobs.json>
// jobs.json: [{ url, out, width, height, scheme, scale, fullPage, settle,
//               clock: ISO time to freeze, timezoneId, routes: [{ match, status, body }],
//               actions: [{ click | eval | wait | hover | fill: [sel, value] | key }] }]
const PW =
  process.env.PLAYWRIGHT_CORE ||
  "/Users/theor/local/area.apps/prj.theornet/repo.theornet/node_modules/playwright-core";
const { chromium } = require(PW);
const fs = require("fs");
const path = require("path");

async function main() {
  const jobs = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  for (const job of jobs) {
    try {
      await Promise.race([runJob(browser, job), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 30000))]);
    } catch (e) {
      console.error("failed", job.out, e.message);
    }
  }
  await browser.close();
}

async function runJob(browser, job) {
  {
    const ctx = await browser.newContext({
      viewport: { width: job.width, height: job.height },
      deviceScaleFactor: job.scale ?? 1,
      colorScheme: job.scheme ?? "dark",
      isMobile: job.width < 600,
      hasTouch: job.width < 600,
      timezoneId: job.timezoneId,
    });
    if (job.theme) await ctx.addInitScript((t) => localStorage.setItem("sc-theme", t), job.theme);
    const page = await ctx.newPage();
    if (job.clock) await page.clock.setFixedTime(new Date(job.clock));
    for (const r of job.routes ?? [])
      await page.route(r.match, (route) => route.fulfill({ status: r.status ?? 200, contentType: "application/json", body: JSON.stringify(r.body ?? {}) }));
    // Hold matching requests (to capture loading states), then let them through.
    // Blocked images, as many mail clients do by default.
    if (job.block) await page.route(job.block, (route) => route.abort());
    if (job.delay) await page.route(job.delay, async (route) => { await new Promise((r) => setTimeout(r, 8000)); await route.continue().catch(() => {}); });
    page.on("pageerror", (e) => console.error("pageerror", job.out, e.message));
    page.on("console", (m) => m.type() === "error" && console.error("console", job.out, m.text()));
    await page.goto(job.url, { waitUntil: job.delay ? "domcontentloaded" : "networkidle", timeout: 15000 });
    for (const a of job.actions ?? []) {
      if (a.click) await page.click(a.click);
      if (a.fill) await page.fill(a.fill[0], a.fill[1]);
      if (a.key) await page.keyboard.press(a.key);
      if (a.eval) await page.evaluate(a.eval);
      if (a.wait) await page.waitForTimeout(a.wait);
      if (a.hover) await page.hover(a.hover);
    }
    await page.waitForTimeout(job.settle ?? 150);
    fs.mkdirSync(path.dirname(job.out), { recursive: true });
    await page.screenshot({ path: job.out, fullPage: !!job.fullPage, omitBackground: !!job.transparent });
    console.log("shot", job.out);
    await ctx.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
