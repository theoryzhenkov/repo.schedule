// Screenshot the live meet.theor.net join screen with this app's branding, by
// adding brandingDataUrl to the page's config in the browser only.
//   node design/scripts/meet-shot.cjs <app url> <room> <out dir>
const { chromium } = require(
  process.env.PLAYWRIGHT_CORE || "/Users/theor/local/area.apps/prj.theornet/repo.theornet/node_modules/playwright-core",
);
const [app, room, out] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessChecks"],
  });
  for (const [name, width, height] of [["desktop", 1440, 900], ["short", 1280, 640], ["mobile", 390, 844]]) {
    const page = await (await browser.newContext({ viewport: { width, height }, isMobile: width < 600 })).newPage();
    // Jitsi's server inlines config.js into the page; add ours right after it.
    await page.route(`https://meet.theor.net/${room}`, async (route) => {
      const res = await route.fetch();
      const extra = `<script>config.brandingDataUrl = "${app}/api/meet-branding"; config.hideConferenceSubject = true; config.disableDeepLinking = true;</script>`;
      await route.fulfill({ response: res, body: (await res.text()).replace('<script src="libs/lib-jitsi-meet', `${extra}$&`) });
    });
    page.on("console", (m) => /brand/i.test(m.text()) && console.log(name, m.text().slice(0, 200)));
    await page.goto(`https://meet.theor.net/${room}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(7000);
    await page.screenshot({ path: `${out}/${name}.png` });
  }
  await browser.close();
})();
