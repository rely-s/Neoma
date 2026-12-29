import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const ctx = await browser.newContext({
    reducedMotion: "reduce",
    baseURL: "http://127.0.0.1:3000",
  });
  const p = await ctx.newPage(),
    failed = [];
  p.on("pageerror", (e) => failed.push(e.message.slice(0, 140)));
  p.on("console", (msg) => {
    if (msg.type() === "error" && /hydrat/i.test(msg.text()))
      failed.push("hydration");
  });
  const go = async (path) => {
    await p.goto(path);
    await p.locator("h1").waitFor();
    await p.evaluate(() => document.fonts.ready);
  };
  const btn = (name) => p.getByRole("button", { name, exact: true });
  for (const width of [1440, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 900 });
    for (const path of [
      "/",
      "/app",
      "/app/meetings",
      "/app/record",
      "/app/topics",
      "/app/insights",
      "/app/actions",
      "/app/settings",
      "/login",
      "/privacy",
      "/app/meetings/aea040ce-7b30-4000-8000-000000000001",
    ]) {
      await go(path);
      if (
        await p.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        )
      )
        failed.push([width, path, "overflow"]);
      if (["/", "/app"].includes(path) || path.endsWith("001"))
        await p.screenshot({
          fullPage: width > 900 || path === "/",
          path:
            "screens/" +
            (path === "/"
              ? "landing"
              : path === "/app"
                ? "workspace"
                : "review") +
            "-" +
            width +
            ".png",
        });
      if ([1440, 320].includes(width)) {
        const { violations } = await new AxeBuilder({ page: p }).analyze();
        for (const v of violations)
          failed.push([width, path, v.id, v.nodes[0].target]);
      }
    }
    await btn("Sumber 05:12").press("Enter");
    await p.locator(".highlight:focus").waitFor({ timeout: 3500 });
    console.log(width, failed.length);
  }
  await go("/");
  await p.getByRole("tab", { name: "Ringkasan" }).press("ArrowRight");
  assert.equal(
    await p
      .getByRole("tab", { name: "Transkrip" })
      .getAttribute("aria-selected"),
    "true",
  );
  await go("/app/meetings");
  await p.getByRole("searchbox").fill("sprint");
  assert.equal(await p.locator(".meeting").count(), 1);
  await p.getByRole("combobox").selectOption("partial");
  assert.equal(await p.locator(".meeting").count(), 0);
  await go("/app/record");
  await btn("Mulai simulasi").click();
  assert(await btn("Mulai rekam").isDisabled());
  await p.keyboard.press("Escape");
  await btn("Unggah audio").click();
  assert(await btn("Pilih berkas").isDisabled());
  await btn("Batal").click();
  await btn("Mulai simulasi").click();
  await p.getByRole("checkbox").press("Space");
  await btn("Mulai rekam").click();
  for (const name of ["Jeda", "Lanjutkan", "Berhenti"]) await btn(name).click();
  await p.getByText(/Draf lokal terakhir/).waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await go("/app");
  await p.evaluate(() =>
    Promise.all(
      ["/api/v1/me", "/login", "/private.wav"].map((url) => fetch(url)),
    ),
  );
  const urls = await p.evaluate(async () =>
    (
      await Promise.all(
        (await caches.keys()).map(async (k) =>
          (await (await caches.open(k)).keys()).map(
            (r) => new URL(r.url).pathname,
          ),
        ),
      )
    ).flat(),
  );
  assert.deepEqual(urls, ["/offline.html"]);
  await ctx.setOffline(true);
  await p.reload();
  assert.equal(await p.title(), "Neoma offline");
  console.log("Consent, timer, filters, source focus, offline passed");
  assert.deepEqual(failed, []);
} finally {
  await browser.close();
}
