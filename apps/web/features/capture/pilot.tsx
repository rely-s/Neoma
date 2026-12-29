"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import Transcript from "./transcript";
import { Mic, Upload, LockKeyhole } from "lucide-react";
import { origin, login, send, type Session } from "./api";
import { LocalStore, limit, maxMs, type Draft } from "./store";
import { capture, supported } from "./recorder";
import { time } from "../review";
const types: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  webm: "audio/webm",
  wav: "audio/wav",
  ogg: "audio/ogg",
};
const states = {
  local_ready: "Tersimpan di perangkat",
  recording: "Belum selesai",
  paused: "Dijeda",
  interrupted: "Terputus · ekspor sebagian",
  uploaded: "Diterima server lokal",
  uploading: "Mengunggah",
  waiting_network: "Menunggu jaringan, dilanjutkan saat terhubung",
  retryable_error: "Unggahan belum selesai",
};
type Account = { session: Session; db: LocalStore; release: () => void };
export default function Pilot() {
  const [account, set] = useState<Account>(),
    [error, say] = useState(""),
    [waiting, wait] = useState(false);
  const lease = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => lease.current?.(), []);
  async function signIn(form: FormData) {
    wait(true);
    say("");
    try {
      if (location.origin !== "http://127.0.0.1:3011" || !navigator.locks)
        throw Error("origin");
      const session = await login(String(form.get("password")));
      const db = new LocalStore(session.user_id, session.workspace_id);
      void navigator.locks
        .request(db.name, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            say("Ruang ini aktif di tab lain. Tutup tab itu dahulu.");
            return;
          }
          try {
            await db.recover();
            await new Promise<void>((release) => {
              lease.current = release;
              set({ db, session, release });
            });
          } finally {
            db.close();
          }
        })
        .catch(() => say("Penyimpanan lokal tidak tersedia."));
    } catch (e) {
      say(
        e instanceof Error && e.message === "origin"
          ? "Buka 127.0.0.1:3011 dengan browser yang mendukung Web Locks."
          : e instanceof Error && e.message === "429"
            ? "Terlalu banyak percobaan. Tunggu satu menit."
            : "Gagal masuk. Periksa sandi dan layanan pilot lokal.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <main id="main" className="pilot">
      {account ? (
        <Studio
          account={account}
          close={(message) => {
            account.release();
            set(undefined);
            say(message);
          }}
        />
      ) : (
        <div className="prose">
          <small>Pilot lokal · Satu akun</small>
          <h1>Masuk ke neoma.</h1>
          <form action={signIn}>
            <label>
              Sandi pilot
              <input
                required
                name="password"
                type="password"
                autoComplete="current-password"
              />
            </label>
            <button disabled={waiting} className="btn primary">
              <LockKeyhole /> Buka ruang rapat
            </button>
          </form>
          <p role="status">{error}</p>
          <Link href="/privacy">Privasi dan persetujuan</Link>
        </div>
      )}
    </main>
  );
}
function Studio({
  account: { session, db },
  close,
}: {
  account: Account;
  close: (msg: string) => void;
}) {
  const [library, showLibrary] = useState<
    { id: string; meeting_at: string; duration_ms: number }[]
  >([]);
  const [problem, report] = useState("");
  const [reload, check] = useState(0);
  const [selected, open] = useState("");

  const [items, list] = useState<Draft[]>([]),
    [status, say] = useState(""),
    [busy, work] = useState(false),
    [mode, set] = useState<"idle" | "record" | "pause" | "file">("idle"),
    [elapsed, tick] = useState(0),
    [ok, agree] = useState(false),
    [source, choose] = useState<"record" | "upload">("record"),
    [can, enable] = useState(false),
    [space, warn] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    at = useRef(""),
    machine = useRef<Awaited<ReturnType<typeof capture>> | null>(null);
  const uploaded = items.filter((d) => d.state === "uploaded").length;
  useEffect(() => {
    const controller = new AbortController();
    fetch(origin + "/workspaces/" + session.workspace_id + "/meetings", {
      headers: { Authorization: "Bearer " + session.access_token },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error(String(r.status));
        const data = await r.json();
        if (!controller.signal.aborted) {
          showLibrary(data.items);
          report("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          report(
            e.message === "404"
              ? "Server masih menjalankan Fase 1. Mulai ulang API sebelum mengunggah."
              : "Arsip server tidak tersedia.",
          );
      });
    return () => controller.abort();
  }, [session, reload, uploaded]);
  const active = mode === "record" || mode === "pause";
  async function refresh() {
    list(await db.drafts.orderBy("created_at").reverse().toArray());
  }
  useEffect(() => {
    db.drafts.orderBy("created_at").reverse().toArray().then(list);
    navigator.storage
      ?.estimate?.()
      .then(({ usage, quota }) => {
        if (usage && quota && usage / quota > 0.8)
          warn("Ruang hampir penuh. Ekspor draf penting sebelum melanjutkan.");
      })
      .catch(() => {});
    const frame = requestAnimationFrame(() => enable(Boolean(supported())));
    const timer = setInterval(() => {
      if (Date.now() >= session.expires_at && machine.current)
        machine.current.stop();
      if (Date.now() >= session.expires_at && !busy)
        close("Sesi berakhir. Masuk kembali untuk memulihkan draf.");
    }, 1000);
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
    };
  }, [db, session, busy, close]);
  const current = useRef(false);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
      machine.current?.stop(true);
    };
  }, []);
  function ask(which: "record" | "upload") {
    set("idle");
    choose(which);
    agree(false);
    dialog.current?.showModal();
  }
  async function start() {
    if (!ok || busy || Date.now() >= session.expires_at) return;
    void navigator.storage?.persist?.().catch(() => {});
    dialog.current?.close();
    at.current = new Date().toISOString();
    say("");
    if (source === "upload") {
      set("file");
      return;
    }
    work(true);
    tick(0);
    try {
      say("Menunggu izin mikrofon…");
      const ctl = await capture(
        db,
        at.current,
        canvas.current!,
        tick,
        (msg) => {
          machine.current = null;
          work(false);
          set("idle");
          say(msg);
          void refresh();
        },
      );
      if (!current.current || Date.now() >= session.expires_at) {
        ctl.stop(true);
        return;
      }
      machine.current = ctl;
      set("record");
      say("Merekam di perangkat.");
    } catch {
      work(false);
      say(
        "Tidak dapat merekam. Periksa izin mikrofon dan ruang perangkat atau unggah audio.",
      );
    }
  }
  async function add(file: File) {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    if (!Object.hasOwn(types, ext) || !file.size || file.size > limit) {
      say("Pilih audio yang didukung hingga 100 MB.");
      return;
    }
    work(true);
    const audio = new Audio(),
      url = URL.createObjectURL(file);
    try {
      const ms = await new Promise<number>((resolve, reject) => {
        const t = setTimeout(reject, 12000);
        audio.onloadedmetadata = () => {
          clearTimeout(t);
          resolve(Math.round(audio.duration * 1000));
        };
        audio.onerror = () => {
          clearTimeout(t);
          reject();
        };
        audio.preload = "metadata";
        audio.src = url;
      });
      if (!Number.isFinite(ms) || ms <= 0 || ms > maxMs) {
        say("Durasi tidak terbaca atau melebihi 120 menit.");
        return;
      }
      const d = await db.create(types[ext], ext, "upload", at.current);
      await db
        .transaction("rw", db.drafts, db.chunks, async () => {
          await db.append(d.local_id, file, ms);
          await db.drafts.update(d.local_id, { state: "local_ready" });
        })
        .catch(async (err) => {
          await db.remove(d.local_id);
          throw err;
        });
      set("idle");
      say("Berkas tersimpan lokal. Belum dikirim.");
    } catch {
      say("Tidak bisa membaca atau menyimpan audio. Periksa format dan ruang.");
    } finally {
      URL.revokeObjectURL(url);
      work(false);
      await refresh();
    }
  }
  async function transfer(d: Draft) {
    if (busy) return;
    work(true);
    say("");
    try {
      if (!navigator.onLine) throw Error("offline");
      await send(d, db, session, refresh);
      say(
        "Ukuran dan audio dikonfirmasi server lokal. Salinan perangkat tetap tersedia.",
      );
    } catch (err) {
      await db.drafts.update(d.local_id, {
        state: navigator.onLine ? "retryable_error" : "waiting_network",
      });
      say(
        err instanceof Error && err.message === "415"
          ? "Audio ditolak. Periksa format dan durasi."
          : "Belum selesai. Periksa koneksi atau masuk kembali, lalu lanjutkan unggahan.",
      );
    } finally {
      work(false);
      await refresh();
    }
  }
  const resumeWaiting = useEffectEvent(() => {
    const next = items.find((d) => d.state === "waiting_network");
    if (
      next &&
      navigator.onLine &&
      !document.hidden &&
      !busy &&
      Date.now() < session.expires_at
    )
      void transfer(next);
  });
  useEffect(() => {
    const resume = () => resumeWaiting();
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  async function download(d: Draft) {
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await db.read(d));
      a.download = "neoma-" + d.local_id + "." + d.ext;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      say("Ekspor gagal. Draf tidak lengkap.");
    }
  }
  return (
    <>
      <div className="row between">
        <small>
          Pilot lokal · Sesi 15 menit. Rekaman berhenti saat sesi berakhir
        </small>
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            if (
              confirm(
                "Keluar dan hapus semua draf di perangkat ini? Ekspor dahulu jika diperlukan. Salinan server tetap ada.",
              )
            ) {
              await db.transaction("rw", db.drafts, db.chunks, async () => {
                await db.chunks.clear();
                await db.drafts.clear();
              });
              close("Draf lokal dihapus.");
            }
          }}
        >
          Keluar
        </button>
      </div>
      <h1>Rekam rapat</h1>
      {problem && (
        <div role="status">
          {problem}{" "}
          <button className="btn" onClick={() => check((n) => n + 1)}>
            Muat ulang
          </button>
        </div>
      )}
      <p>
        Jaga layar tetap terbuka. Jika berpindah tab, rekaman dapat terputus.
        Draf hanya tersimpan di perangkat sampai Anda memilih unggah. Ekspor
        cadangan sebelum menghapus data browser.
      </p>
      <section className="panel">
        <div className="timer">{time(elapsed)}</div>
        <canvas
          ref={canvas}
          width={512}
          height={96}
          hidden={!active}
          aria-label="Gelombang mikrofon"
        />
        {space && <p role="alert">{space}</p>}
        <div className="row flex-wrap">
          {active ? (
            <>
              <button
                className="btn"
                onClick={() => {
                  if (mode === "record") {
                    machine.current?.pause();
                    set("pause");
                    say("Dijeda.");
                  } else {
                    machine.current?.resume();
                    set("record");
                    say("Merekam di perangkat.");
                  }
                }}
              >
                {mode === "record" ? "Jeda" : "Lanjutkan"}
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  machine.current?.stop();
                  say("Menyimpan…");
                }}
              >
                Berhenti
              </button>
            </>
          ) : (
            <>
              <button
                disabled={busy || !can}
                className="btn primary"
                onClick={() => ask("record")}
              >
                <Mic />
                Rekam rapat
              </button>
              <button
                disabled={busy}
                className="btn"
                onClick={() => ask("upload")}
              >
                <Upload />
                Pilih audio
              </button>
            </>
          )}
        </div>
        {!can && <p>Mikrofon tidak didukung. Gunakan berkas audio.</p>}
        {mode === "file" && (
          <label>
            MP3, M4A, WAV, WebM, OGG · 100 MB · 120 menit
            <input
              disabled={busy}
              type="file"
              accept=".wav,.mp3,.m4a,.webm,.ogg"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void add(f);
                e.target.value = "";
              }}
            />
          </label>
        )}
        <div role="status">{status}</div>
      </section>
      <h2>Draf perangkat</h2>
      {!items.length && <p>Belum ada draf di perangkat ini.</p>}
      {items.map((d) => (
        <article key={d.local_id}>
          <div className="row between flex-wrap">
            <strong>{new Date(d.created_at).toLocaleString("id-ID")}</strong>
            <small>
              {time(d.duration_ms)} · {d.ext.toUpperCase()}
            </small>
          </div>
          <p>
            {states[d.state]} · {d.committed_bytes.toLocaleString("id-ID")} /{" "}
            {d.bytes.toLocaleString("id-ID")} byte terkirim
          </p>
          <div className="row flex-wrap">
            <button
              disabled={busy || !d.bytes}
              className="btn"
              onClick={() => download(d)}
            >
              Ekspor
            </button>
            {!["interrupted", "uploaded"].includes(d.state) && (
              <button
                className="btn primary"
                disabled={busy || !d.bytes}
                onClick={() => transfer(d)}
              >
                {d.upload_id ? "Lanjut unggahan" : "Unggah ke server lokal"}
              </button>
            )}
            <button
              disabled={busy}
              className="btn"
              onClick={async () => {
                if (
                  confirm(
                    "Hapus draf dari perangkat? Salinan server tidak dihapus.",
                  )
                ) {
                  await db.remove(d.local_id);
                  await refresh();
                }
              }}
            >
              Hapus lokal
            </button>
          </div>
          {d.state === "uploaded" && d.server_meeting_id && (
            <Transcript session={session} mid={d.server_meeting_id} />
          )}
        </article>
      ))}
      {library.some(
        (m) =>
          !items.some(
            (d) => d.server_meeting_id === m.id && d.state === "uploaded",
          ),
      ) && <h2>Arsip server lokal</h2>}
      {library
        .filter(
          (m) =>
            !items.some(
              (d) => d.server_meeting_id === m.id && d.state === "uploaded",
            ),
        )
        .map((m) => (
          <article key={m.id}>
            <button
              className="btn"
              aria-expanded={selected === m.id}
              onClick={() => open(selected === m.id ? "" : m.id)}
            >
              {new Date(m.meeting_at).toLocaleString("id-ID")} ·{" "}
              {time(m.duration_ms)}
            </button>
            {selected === m.id && <Transcript session={session} mid={m.id} />}
          </article>
        ))}
      <details>
        <summary>Pasang aplikasi dan kelola penyimpanan</summary>
        <p>
          Jika tersedia, pilih Pasang aplikasi di menu browser. Saat offline,
          tetap di halaman ini. Setelah memuat ulang, sambungkan kembali untuk
          masuk. Data perangkat dapat dihapus browser. Ekspor salinan penting.
        </p>
      </details>
      <dialog ref={dialog} aria-labelledby="notice">
        <h2 id="notice">Izin semua peserta</h2>
        <p>
          Audio disimpan di browser untuk dokumentasi rapat. Unggahan manual
          disimpan di server komputer ini sampai pemilik menghapusnya. Setelah
          unggahan, Faster Whisper membuat transkrip otomatis di komputer ini.
          Audio tetap lokal. Pengiriman kutipan teks ke Gemini memerlukan
          persetujuan terpisah. Hubungi pemilik perangkat untuk menarik izin dan
          menghapus salinan.
        </p>
        <label className="row">
          <input
            type="checkbox"
            checked={ok}
            onChange={(e) => agree(e.target.checked)}
          />
          Semua peserta sudah diberi tahu dan setuju.
        </label>
        <div className="row flex-wrap">
          <button className="btn" onClick={() => dialog.current?.close()}>
            Batal
          </button>
          <button disabled={!ok} className="btn primary" onClick={start}>
            {source === "record" ? "Izinkan mikrofon" : "Pilih berkas"}
          </button>
        </div>
      </dialog>
    </>
  );
}
