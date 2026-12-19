// Screenshot helper: node design/scripts/shoot.cjs <jobs.json>
// jobs.json: [{ url, out, width, height, scheme: "dark"|"light", fullPage, actions: [...] }]
// Uses playwright-core with the locally installed Google Chrome.
const PW =
  process.env.PLAYWRIGHT_CORE ||
  "/Users/theor/local/theornet/prj.theornet/repo.theornet/node_modules/playwright-core";
const { chromium } = require(PW);
const fs = require("fs");
const path = require("path");

async function main() {
  const jobs = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  for (const job of jobs) {
    const ctx = await browser.newContext({
      viewport: { width: job.width, height: job.height },
      deviceScaleFactor: job.scale ?? 1,
      colorScheme: job.scheme ?? "dark",
      isMobile: job.width < 600,
      hasTouch: job.width < 600,
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error("pageerror", job.out, e.message));
    await page.goto(job.url, { waitUntil: "networkidle" });
    for (const a of job.actions ?? []) {
      if (a.click) await page.click(a.click);
      if (a.eval) await page.evaluate(a.eval);
      if (a.wait) await page.waitForTimeout(a.wait);
      if (a.hover) await page.hover(a.hover);
    }
    await page.waitForTimeout(job.settle ?? 150);
    fs.mkdirSync(path.dirname(job.out), { recursive: true });
    await page.screenshot({ path: job.out, fullPage: !!job.fullPage });
    console.log("shot", job.out);
    await ctx.close();
  }
  await browser.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
