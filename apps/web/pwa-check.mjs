import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "msedge" });
try {
  const ctx = await browser.newContext({
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  const origin = "http://127.0.0.1:3011";
  await page.goto(origin + "/app/record");
  await page.waitForFunction(
    () =>
      navigator.serviceWorker.controller !== null ||
      document.readyState === "complete",
  );
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const link = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (
    await ctx.request.get(new URL(link, origin).href)
  ).json();
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/app");
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((i) => i.sizes === size + "x" + size);
    assert(icon);
    const dims = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }, icon.src);
    assert.deepEqual(dims, [size, size]);
  }
  await page.goto(origin + manifest.start_url);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const paths = await page.evaluate(async () => {
    const all = await Promise.all(
      (await caches.keys()).map(async (key) => (await caches.open(key)).keys()),
    );
    return all.flat().map((r) => new URL(r.url).pathname);
  });
  assert.deepEqual(paths, ["/offline.html"]);
  await ctx.setOffline(true);
  await page.goto(origin + "/app/record");
  assert.equal(await page.title(), "Neoma offline");
  await ctx.setOffline(false);
  await page.getByRole("button", { name: "Coba lagi" }).tap();
  await page.getByLabel("Sandi pilot").waitFor();
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  console.log(
    "Pilot manifest, icon dimensions, private cache boundary and offline recovery passed",
  );
} finally {
  await browser.close();
}
