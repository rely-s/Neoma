import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { once } from "node:events";
const password = randomBytes(24).toString("hex");
const child = spawn(
  ".venv/Scripts/python.exe",
  [
    "test_server.py",
    ...(process.argv.includes("--topics") ? ["--topics"] : []),
  ],
  {
    cwd: "../../services/pilot",
    stdio: ["pipe", "pipe", "inherit"],
  },
);
child.stdin.write(password + "\n");
let browser;
try {
  await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("Port pilot tidak tersedia");
    }),
  ]);
  browser = await chromium.launch({
    channel: "msedge",
    args: ["--use-fake-device-for-media-stream"],
  });
  const ctx = await browser.newContext({
    permissions: ["microphone"],
    reducedMotion: "reduce",
  });
  await ctx.route("http://127.0.0.1:8011/**", (route) =>
    route.continue({ url: route.request().url().replace(":8011/", ":8012/") }),
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(50000);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  const web = "http://127.0.0.1:3011";
  await page.goto(web + "/app/record", { timeout: 120000 });
  const signIn = async () => {
    await page.getByLabel("Sandi pilot").fill(password);
    await btn("Buka ruang rapat").click();
    await btn("Rekam rapat").waitFor();
  };
  await signIn();
  if (process.argv.includes("--topics")) {
    await page.locator("article").first().getByRole("button").click();
    await page.getByText(/Synthetic fixture/).waitFor();
    page.once("dialog", (d) => d.accept());
    await btn("Temukan topik").click();
    const topics = page.locator(".topics");
    await topics
      .getByText(/kelompok terdeteksi|Analisis gagal|Model lokal belum/)
      .waitFor({ timeout: 500000 });
    console.log(await topics.locator("p").first().innerText());
    assert.equal(await topics.locator("figure").count(), 1);
    await topics.locator(".topicList button").nth(1).click();
    assert((await topics.locator(".topicSources>div").count()) < 30);
    await topics.locator(".topicSources button").first().click();
    await page.locator(".highlight:focus").waitFor();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await topics.screenshot({ path: "screens/topics-" + width + ".png" });
    }
    assert.deepEqual(
      (await new AxeBuilder({ page }).analyze()).violations.map((v) => [
        v.id,
        v.nodes[0].target,
      ]),
      [],
    );
    await page.reload();
    await signIn();
    await page.locator("article").first().getByRole("button").click();
    await topics.locator("figure").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Topic ML, projection, filtering, evidence, re-login and axe passed",
    );
  } else {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 820 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    const axe = async () => {
      const result = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(
        result.violations.map((v) => [v.id, v.nodes[0].target]),
        [],
      );
    };
    await axe();
    const consent = async (name) => {
      assert(await btn(name).isDisabled());
      await page.getByRole("checkbox").press("Space");
      await btn(name).click();
    };
    await btn("Rekam rapat").click();
    await axe();
    await page.keyboard.press("Escape");

    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Denied", "NotAllowedError");
      };
    });
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await page.getByText(/Tidak dapat merekam/).waitFor();
    await page.evaluate(() => {
      delete navigator.mediaDevices.getUserMedia;
    });
    await ctx.setOffline(true);
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await btn("Jeda").waitFor();
    await page.waitForTimeout(3400);
    await btn("Jeda").click();
    await btn("Lanjutkan").click();
    await page.waitForTimeout(500);
    await btn("Berhenti").click();
    await page.getByText("Draf tersimpan di perangkat.").waitFor();
    const download = page.waitForEvent("download");
    await btn("Ekspor").click();
    assert((await download).suggestedFilename().endsWith(".webm"));
    await ctx.setOffline(false);
    await page.reload();
    await signIn();
    await btn("Unggah ke server lokal").click();

    await page.getByText(/Diterima server lokal/).waitFor();
    console.log("Offline capture, export, recovery and WebM validation passed");
    await btn("Pilih audio").click();
    await consent("Pilih berkas");
    const wav = Buffer.alloc(1600044);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    await page.locator("input[type=file]").setInputFiles({
      name: "silence.wav",
      mimeType: "audio/wav",
      buffer: wav,
    });
    await page.getByText(/Berkas tersimpan lokal/).waitFor();
    const offsets = [];
    let reject = true;
    await page.route("**/uploads/*", (route) => {
      const r = route.request();
      if (r.method() === "PATCH") {
        offsets.push(r.headers()["upload-offset"]);
        if (offsets.length === 2 && reject) {
          reject = false;
          return route.abort();
        }
      }
      return route.fallback();
    });
    await btn("Unggah ke server lokal").click();

    await page.getByText(/Unggahan belum selesai/).waitFor();
    await btn("Lanjut unggahan").click();
    await page
      .getByText(/Diterima server lokal/)
      .nth(1)
      .waitFor();
    assert.deepEqual(offsets, ["0", "1048576", "1048576"]);
    console.log("Resumed after injected disconnect at 1 MiB");
    await page
      .getByText("Tidak ada ucapan yang terdeteksi.")
      .first()
      .waitFor({ timeout: 120000 });
    const speech = Buffer.from(
      execFileSync(
        "powershell.exe",
        ["-NoProfile", "-File", "../../services/pilot/speech.ps1"],
        { encoding: "ascii", maxBuffer: 3000000 },
      ),
      "base64",
    );
    await btn("Pilih audio").click();
    await consent("Pilih berkas");
    await page.locator("input[type=file]").setInputFiles({
      name: "synthetic.wav",
      mimeType: "audio/wav",
      buffer: speech,
    });
    await page.getByText(/Berkas tersimpan lokal/).waitFor();
    await btn("Unggah ke server lokal").click();
    const first = page.locator("article").first();
    await first
      .locator("p[id]")
      .filter({ hasText: /Monday/i })
      .waitFor({ timeout: 120000 });
    await first
      .locator("p[id]")
      .filter({ hasText: /Friday/i })
      .waitFor();
    await first.getByRole("searchbox").fill("zzzzzz");
    await first.getByText("Tidak ada kutipan yang cocok.").waitFor();
    console.log(
      "PostgreSQL + Faster Whisper synthetic speech and silence passed",
    );
    await first.getByText(/Belum cukup data untuk menemukan topik/).waitFor();
    const panel = first.locator(".notes");
    await panel.getByText("Buat sorotan lokal").click();
    await panel.getByRole("button", { name: "Sunting", exact: true }).waitFor();
    await panel.locator(".sourceTime").first().click();
    await first.locator(".highlight:focus").waitFor();
    await panel.getByRole("button", { name: "Sunting", exact: true }).click();
    await panel
      .getByLabel("Isi catatan")
      .first()
      .fill("Review the Monday meeting.");
    await panel.getByText("Simpan draf").click();
    await panel.getByText(/Draf lokal.*v2/).waitFor();
    page.once("dialog", (d) => d.accept());
    await panel.getByText("Setujui catatan").click();
    await panel.getByText(/Disetujui.*v3/).waitFor();
    const file = page.waitForEvent("download");
    await panel.getByText("Ekspor MD").click();
    const contents = await (
      await import("node:fs/promises")
    ).readFile(await (await file).path(), "utf8");
    assert.match(contents, /Disetujui/);
    assert.match(contents, /Monday/);
    await page.setViewportSize({ width: 320, height: 820 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await axe();
    await page.setViewportSize({ width: 1440, height: 820 });
    console.log(
      "Local notes, evidence jump, editing, approval and Markdown export passed",
    );
    const origin = "http://127.0.0.1:8012/api/v1";
    const headers = {
      Origin: web,
      Authorization:
        "Basic " + Buffer.from("pilot:" + password).toString("base64"),
    };
    const me = await (await fetch(origin + "/me", { headers })).json();
    headers.Authorization = "Bearer " + me.access_token;
    const path = origin + "/workspaces/";
    const c = {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify({
        notice_version: "pilot-1",
        source: "record",
        attested: false,
        attested_at: new Date().toISOString(),
        research_opt_in: false,
        provider_opt_in: false,
      }),
    };
    assert.equal(
      (await fetch(path + randomUUID() + "/consents", c)).status,
      404,
    );
    assert.equal(
      (await fetch(path + me.workspace_id + "/consents", c)).status,
      422,
    );

    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await btn("Jeda").waitFor();
    await page.waitForTimeout(3600);
    page.once("dialog", (d) => d.accept());
    await page.reload();
    await signIn();
    await page.getByText(/Terputus/).waitFor();
    assert(await btn("Ekspor").first().isEnabled());
    console.log("Permission denial and interrupted chunk recovery passed");
    page.once("dialog", (d) => d.accept());
    await btn("Keluar").click();
    await signIn();
    await page.getByText(/Belum ada draf/).waitFor();
    await page.getByText("Arsip server lokal").waitFor();
    await page.locator("article").first().getByRole("button").click();
    await page.getByText(/Disetujui.*v3/).waitFor();
    await page.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === "chunks")
          throw new DOMException("Quota", "QuotaExceededError");
        return add.apply(this, args);
      };
    });
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await page.getByText(/Rekaman terputus atau ruang habis/).waitFor();
    assert(await btn("Ekspor").isDisabled());
    assert.equal(await btn("Unggah ke server lokal").count(), 0);
    console.log("Quota failure stopped recording without a success claim");
    assert.deepEqual(errors, []);
    console.log(
      "Authorization, consent, logout, axe and viewport checks passed",
    );
  }
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    const end = once(child, "exit");
    child.stdin.end("\n");
    await end;
  }
}
