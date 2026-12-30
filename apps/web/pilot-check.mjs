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
    ...(process.argv.includes("--issues") ? ["--issues"] : []),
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
  const nav = page.getByRole("navigation", { name: "Menu rapat" });
  const go = async (name) =>
    nav.getByRole("button", { name, exact: true }).click();
  const latest = async () => {
    await go("Rapat");
    await page.locator(".meeting-line:visible").first().click();
  };
  const signIn = async () => {
    await page.getByLabel("Sandi pilot").fill(password);
    await btn("Buka ruang rapat").click();
    await btn("Rekam rapat").waitFor();
  };
  await signIn();
  if (process.argv.includes("--issues")) {
    const loaded = page.waitForResponse(
      (r) => r.url().endsWith("/actions") && r.request().method() === "GET",
    );
    await go("Tugas");
    await page.getByText("Tindak lanjut rapat").click();
    const data = await loaded;
    assert.equal(data.status(), 200);
    assert.equal((await data.json()).length, 1);
    console.log("Approved action available");
    await page.getByLabel("Status tugas").selectOption("in_progress");
    await page.getByLabel("Penanggung jawab").fill("Tim uji");
    await btn("Simpan tugas").click();
    await page.getByText("Tugas tersimpan.").waitFor();
    await btn("Lihat bukti").click();
    await page.locator(".task-fields p").first().waitFor();
    await go("Tugas");
    await page.getByText("Tindak lanjut rapat").click();
    await go("Insight");
    await page.locator("#recurring > summary").click();
    assert.ok(await page.locator("#recurring").evaluate((el) => el.open));
    await btn("Analisis lintas rapat").click();
    await page
      .getByText(
        /2 dari 3 rapat|Analisis gagal|Permintaan gagal|Belum ada kandidat/,
      )
      .first()
      .waitFor({ timeout: 400000 });
    assert.equal(
      await page.getByText("2 dari 3 rapat", { exact: true }).count(),
      2,
    );
    const status = page.getByLabel("Status masalah").first();
    assert.equal(await status.inputValue(), "unknown");
    await page.getByText(/Lihat kemiripan dari/).click();
    await page
      .getByText(/Kemiripan 100/)
      .first()
      .waitFor();
    await status.selectOption("open");
    await page.waitForFunction(
      () => document.querySelector("details article select")?.value === "open",
    );
    await page.reload();
    await signIn();
    await go("Insight");
    await page.getByText("Masalah berulang lintas rapat").click();
    await page.getByText("2 dari 3 rapat", { exact: true }).first().waitFor();
    assert.equal(await status.inputValue(), "open");
    await page.getByLabel("Pilih kandidat 1").check();
    await page.getByLabel("Pilih kandidat 2").check();
    await btn("Gabungkan 2 kandidat").click();
    await page.getByText("3 dari 3 rapat", { exact: true }).waitFor();
    assert.equal(await status.inputValue(), "unknown");
    await page.reload();
    await signIn();
    await go("Insight");
    await page.getByText("Masalah berulang lintas rapat").click();
    page.once("dialog", (d) => d.accept());
    await btn("Pisahkan gabungan").click();
    await page.getByLabel("Pilih kandidat 1").waitFor();
    assert.equal(await status.inputValue(), "open");
    console.log("Merge, unique count, re-login and unmerge passed");
    if (process.argv.includes("--merge-only")) {
      assert.deepEqual(errors, []);
      assert.deepEqual(
        (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
        [],
      );
    } else {
      await go("Tugas");
      await page.getByText("Tindak lanjut rapat").click();
      await page.getByLabel("Status tugas").waitFor();
      assert.equal(
        await page.getByLabel("Status tugas").inputValue(),
        "in_progress",
      );
      await page.getByLabel("Status tugas").selectOption("done");
      await btn("Simpan tugas").click();
      await page.getByText("Tugas tersimpan.").waitFor();
      console.log("Manual action creation, evidence and review update passed");
      await go("Topik");
      await page.getByText("Perkembangan topik", { exact: true }).click();
      await btn("Analisis tren topik").click();
      await page
        .getByText(
          /Total kutipan termasuk|Analisis tren gagal|Tersedia .*potongan/,
        )
        .first()
        .waitFor({ timeout: 500000 });
      assert.equal(await page.locator(".trend").count(), 4);
      await page.getByText(/Tidak ada data hingga sebelum 2026-03/).waitFor();
      assert.equal((await page.locator(".trend meter").count()) > 0, true);
      console.log("Pooled topic evolution and null gap passed");
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      }
      assert.deepEqual(
        (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
        [],
      );
      await go("Rapat");
      await page.locator("article button[aria-expanded]").last().click();
      page.once("dialog", (d) => d.accept());
      await btn("Hapus dari server").click();
      await page.getByText("Rapat dihapus dari server lokal.").waitFor();
      await go("Insight");
      await page.getByText("Masalah berulang lintas rapat").click();
      await btn("Analisis lintas rapat").click();
      await page.getByText(/Baru 2 dari 3 rapat/).waitFor();
      assert.equal(await status.count(), 0);
      assert.deepEqual(errors, []);
      console.log(
        "Recurring evidence, distinct meetings, review, re-login and accessibility passed",
      );
    }
  } else if (process.argv.includes("--topics")) {
    await go("Rapat");
    await page.locator("article:visible").first().getByRole("button").click();
    await page.getByText(/Synthetic fixture/).waitFor();
    page.once("dialog", (d) => d.accept());
    await page
      .locator(".live-review")
      .getByRole("button", { name: "Topik", exact: true })
      .click();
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
      if (!process.argv.includes("--no-screens"))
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
    await go("Rapat");
    await page.locator("article:visible").first().getByRole("button").click();
    await page
      .locator(".live-review")
      .getByRole("button", { name: "Topik", exact: true })
      .click();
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
    await page.setViewportSize({ width: 320, height: 820 });
    for (const name of ["Beranda", "Rapat", "Rekam", "Insight", "Akun"]) {
      const option = nav.getByRole("button", { name, exact: true });
      await option.press("Enter");
      assert.ok(
        await option.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.getAttribute("aria-current") === "page",
        ),
      );
    }
    await btn("Keluar").waitFor();
    await page.setViewportSize({ width: 1440, height: 820 });
    await go("Insight");
    await page.locator("#recurring > summary").click();
    await btn("Analisis lintas rapat").waitFor();
    await page.locator("#recurring > summary").click();
    const consent = async (name) => {
      assert(await btn(name).isDisabled());
      await page.getByRole("checkbox").press("Space");
      await btn(name).click();
    };
    await go("Rekam");
    await btn("Rekam rapat").click();
    await axe();
    await page.keyboard.press("Escape");

    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Denied", "NotAllowedError");
      };
    });
    await go("Rekam");
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await page.getByText(/Tidak dapat merekam/).waitFor();
    await page.evaluate(() => {
      delete navigator.mediaDevices.getUserMedia;
    });
    await ctx.setOffline(true);
    await go("Rekam");
    await btn("Rekam rapat").click();
    const retention = page.getByRole("dialog").getByRole("combobox");
    assert.equal(await retention.inputValue(), "90");
    await retention.selectOption("30");
    await consent("Izinkan mikrofon");
    await btn("Jeda").waitFor();
    await page.waitForTimeout(3400);
    await btn("Jeda").click();
    await btn("Lanjutkan").click();
    await page.waitForTimeout(500);
    await btn("Berhenti").click();
    await page.getByText(/Audio tersimpan di perangkat/).waitFor();
    assert.equal(await btn("Transkrip").count(), 0);
    await btn("Putar").click();
    await page.waitForFunction(
      () => document.querySelector("audio")?.currentTime > 0,
    );
    await page.getByText("Opsi lainnya").click();
    const download = page.waitForEvent("download");
    await btn("Ekspor").click();
    assert((await download).suggestedFilename().endsWith(".webm"));
    let starts = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/analysis")) starts++;
    });
    await ctx.setOffline(false);
    await btn("Transkrip").waitFor();
    await page.reload();
    await signIn();
    await latest();
    await btn("Transkrip").waitFor();
    assert.equal(starts, 0);
    await page.getByText("Opsi lainnya").click();
    await page
      .getByText(/Rekaman tersimpan di perangkat dan server lokal/)
      .waitFor();
    await page.getByText(/Jadwal hapus di server/).waitFor();
    console.log(
      "Offline playback, export, automatic sync and manual-only ASR passed",
    );
    await go("Rekam");
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await btn("Jeda").waitFor();
    await page.waitForTimeout(3200);
    await btn("Berhenti").click();
    await btn("Transkrip").waitFor();
    await go("Rapat");
    assert.equal(await page.locator(".meeting-line:visible").count(), 2);
    await page.locator(".meeting-line:visible").first().click();
    assert.equal(starts, 0);
    const recording = page.locator("article").first();
    const language = recording.getByLabel("Bahasa");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 820 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await language.focus();
      await page.keyboard.press("Tab");
      assert.ok(
        await btn("Transkrip")
          .first()
          .evaluate((el) => el === document.activeElement),
      );
    }
    await page.setViewportSize({ width: 1440, height: 820 });
    await language.selectOption("id");
    await btn("Transkrip").first().click();
    await page.evaluate(() => {
      const original = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        URL.createObjectURL = original;
        return original(new Blob(["broken"], { type: "audio/webm" }));
      };
    });
    const preview = page.waitForResponse((r) => r.url().endsWith("/playback"));
    await recording.getByRole("button", { name: "Putar", exact: true }).click();
    const wavPreview = await preview;
    assert.equal(wavPreview.status(), 200);
    assert.equal(wavPreview.headers()["cache-control"], "no-store");
    assert.equal((await wavPreview.body()).toString("ascii", 0, 4), "RIFF");
    await recording.getByRole("button", { name: "Putar ulang" }).click();
    await page.waitForFunction(
      () =>
        document.querySelector("article audio")?.currentTime > 0 &&
        !document.querySelector("article audio")?.ended,
    );
    console.log("WAV fallback during transcription and replay passed");
    await page
      .getByText("Transkripsi selesai")
      .first()
      .waitFor({ timeout: 120000 });
    assert.equal(starts, 1);
    console.log(
      "Online capture, server verification and one-click transcription passed",
    );
    await go("Rekam");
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
      .getByText(/Rekaman tersimpan di perangkat dan server lokal/)
      .first()
      .waitFor();
    await page
      .locator("article")
      .first()
      .getByRole("button", { name: "Transkrip", exact: true })
      .click();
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
    await go("Rekam");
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
    await first.getByRole("button", { name: "Transkrip", exact: true }).click();
    await first
      .locator("p[id]")
      .filter({ hasText: /Monday/i })
      .waitFor({ timeout: 120000 });
    await first
      .locator("p[id]")
      .filter({ hasText: /Friday/i })
      .waitFor();
    await first.locator(".live-wave rect").nth(95).waitFor();
    await first.getByRole("searchbox").fill("zzzzzz");
    await first.getByText("Tidak ada kutipan yang cocok.").waitFor();
    console.log(
      "PostgreSQL + Faster Whisper synthetic speech and silence passed",
    );
    await first.getByRole("button", { name: "Topik", exact: true }).click();
    await first.getByText(/Belum cukup data untuk menemukan topik/).waitFor();
    await first.getByRole("button", { name: "Ringkasan" }).click();
    const panel = first.locator(".live-summary");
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
    await panel.getByRole("button", { name: "Setujui catatan" }).click();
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
    await first.getByRole("button", { name: "Transkrip", exact: true }).click();
    await first.getByRole("searchbox").waitFor();
    await first.getByRole("button", { name: "Ringkasan", exact: true }).click();
    await first.locator(".sourceTime").first().click();
    await first.locator(".highlight:focus").waitFor();
    await first.getByRole("button", { name: "Ringkasan", exact: true }).click();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      if (process.argv.includes("--review"))
        await page.screenshot({ path: ".next-pilot/live-" + width + ".png" });
    }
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

    await go("Rekam");
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await btn("Jeda").waitFor();
    await page.waitForTimeout(3600);
    page.once("dialog", (d) => d.accept());
    await page.reload();
    await signIn();
    await latest();
    await page.getByText(/Terputus/).waitFor();
    await page.getByText("Opsi lainnya").first().click();
    assert(await btn("Ekspor").first().isEnabled());
    console.log("Permission denial and interrupted chunk recovery passed");
    page.once("dialog", (d) => d.accept());
    await go("Akun");
    await btn("Keluar").click();
    await signIn();
    await go("Rapat");
    await page.getByText(/Belum ada rekaman di perangkat/).waitFor();
    await page.getByText("Arsip server lokal").waitFor();
    await go("Rapat");
    await page.locator("article:visible").first().getByRole("button").click();
    await page.getByText(/Disetujui.*v3/).waitFor();
    await btn("Putar").click();
    await page.waitForFunction(
      () => document.querySelector("article audio")?.currentTime > 0,
    );
    const meetings = path + me.workspace_id + "/meetings";
    const archive = await (await fetch(meetings, { headers })).json();
    const days = archive.items.map((row) =>
      Math.round((Date.parse(row.expires_at) - Date.now()) / 86400000),
    );
    assert(days.includes(30) && days.includes(90));
    const target = archive.items[0].id;
    const url = meetings + "/" + target;
    assert.equal((await fetch(url + "/transcript", { headers })).status, 200);
    assert.equal(
      (
        await fetch(path + randomUUID() + "/meetings/" + target, {
          method: "DELETE",
          headers,
        })
      ).status,
      404,
    );
    page.once("dialog", (d) => d.dismiss());
    await btn("Hapus dari server").click();
    await page.getByText(/Disetujui.*v3/).waitFor();
    page.once("dialog", (d) => d.accept());
    await btn("Hapus dari server").click();
    await page.getByText("Rapat dihapus dari server lokal.").waitFor();
    assert.equal(await page.getByText(/Disetujui.*v3/).count(), 0);
    assert.equal((await fetch(url + "/transcript", { headers })).status, 404);
    const after = await (await fetch(meetings, { headers })).json();
    assert.deepEqual(after.items, archive.items.slice(1));
    console.log(
      "Deletion, cancellation, isolation and transcript revocation passed",
    );
    await page.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === "chunks")
          throw new DOMException("Quota", "QuotaExceededError");
        return add.apply(this, args);
      };
    });
    await go("Rekam");
    await btn("Rekam rapat").click();
    await consent("Izinkan mikrofon");
    await page.getByText(/Rekaman terputus atau ruang habis/).waitFor();
    await page.getByText("Opsi lainnya").first().click();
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
