"use client";
import { Brand } from "../brand";
import Link from "next/link";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import Evolution from "./evolution";
import Actions from "./actions";
import Playback from "./playback";
import Recurring from "./recurring";
import Transcript from "./transcript";
import {
  Mic,
  Upload,
  LockKeyhole,
  House,
  Library,
  Orbit,
  ChartColumn,
  Settings,
  ListChecks,
} from "lucide-react";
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
  uploaded: "Rekaman tersimpan di perangkat dan server lokal.",
  uploading: "Menyimpan ke server lokal...",
  waiting_network:
    "Audio tersimpan di perangkat. Menunggu koneksi ke server lokal.",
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
    <>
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
        <main id="main" className="pilot">
          <Brand />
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
        </main>
      )}
    </>
  );
}
function sessionExpired(expiresAt: number) {
  return Date.now() >= expiresAt;
}

const menu = [
  ["home", "Beranda", House],
  ["history", "Rapat", Library],
  ["capture", "Rekam", Mic],
  ["trends", "Topik", Orbit],
  ["insight", "Insight", ChartColumn],
  ["tasks", "Tugas", ListChecks],
  ["account", "Akun", Settings],
] as const;
type Screen = (typeof menu)[number][0];

function Studio({
  account: { session, db },
  close,
}: {
  account: Account;
  close: (msg: string) => void;
}) {
  const [library, showLibrary] = useState<
    {
      id: string;
      meeting_at: string;
      duration_ms: number;
      expires_at?: string | null;
    }[]
  >([]);
  const [checkedAt, setCheckedAt] = useState(0);
  const [retention, setRetention] = useState<30 | 90>(90);
  const [problem, report] = useState("");
  const [reload, check] = useState(0);
  const [selected, open] = useState("");
  const [screen, show] = useState<Screen>("capture");
  function visit(next: Screen, id = "") {
    document
      .querySelectorAll<HTMLAudioElement>(".pilot audio")
      .forEach((audio) => audio.pause());
    open(id);
    show(next);
    requestAnimationFrame(() => {
      document.getElementById("main")?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }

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
          setCheckedAt(Date.now());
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
  useEffect(() => {
    if (!uploaded && !library.length) return;
    const timer = setInterval(() => check((n) => n + 1), 300000);
    return () => clearInterval(timer);
  }, [uploaded, library.length]);
  const active = mode === "record" || mode === "pause";
  async function deleteMeeting(mid: string, draft?: Draft) {
    if (
      !confirm(
        "Hapus permanen audio, transkrip, catatan, dan topik rapat ini dari server lokal? Rekaman saya dan file ekspor tetap tersimpan.",
      )
    )
      return;
    work(true);
    try {
      const response = await fetch(
        origin + "/workspaces/" + session.workspace_id + "/meetings/" + mid,
        {
          method: "DELETE",
          headers: { Authorization: "Bearer " + session.access_token },
          cache: "no-store",
          redirect: "error",
        },
      );
      if (response.status !== 202) throw Error();
      showLibrary((rows) => rows.filter((row) => row.id !== mid));
      open("");
      if (draft) {
        await db.drafts.update(draft.local_id, { server_deleted: true });
        await refresh();
      }
      check((n) => n + 1);
      say("Rapat dihapus dari server lokal.");
    } catch {
      say(
        "Penghapusan belum dapat dikonfirmasi. Periksa koneksi dan coba lagi.",
      );
    } finally {
      work(false);
    }
  }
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
      if (sessionExpired(session.expires_at) && machine.current)
        machine.current.stop();
      if (sessionExpired(session.expires_at) && !busy)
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
    if (!ok || busy || sessionExpired(session.expires_at)) return;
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
        retention,
        canvas.current!,
        tick,
        (id, msg) => {
          machine.current = null;
          work(false);
          set("idle");
          say(msg);
          void refresh().then(() => visit("history", id));
        },
      );
      if (!current.current || sessionExpired(session.expires_at)) {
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
      const d = await db.create(
        types[ext],
        ext,
        "upload",
        at.current,
        retention,
      );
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
      visit("history", d.local_id);
    } catch {
      say("Tidak bisa membaca atau menyimpan audio. Periksa format dan ruang.");
    } finally {
      URL.revokeObjectURL(url);
      work(false);
      await refresh();
    }
  }
  const sending = useRef(false);
  async function transfer(d: Draft) {
    if (busy || sending.current || sessionExpired(session.expires_at)) return;
    sending.current = true;
    work(true);
    say("");
    try {
      if (!navigator.onLine) throw Error("offline");
      await send(d, db, session, refresh);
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
      sending.current = false;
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
      !sessionExpired(session.expires_at)
    )
      void transfer(next);
  });
  useEffect(() => {
    const resume = () => resumeWaiting();
    const timer = window.setTimeout(resume, 0);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [items, busy]);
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
    <div className="shell live">
      <aside>
        <Brand />
        <small>Pilot lokal</small>
        <nav aria-label="Menu rapat">
          {menu.map(([id, label, Icon]) => (
            <button
              key={id}
              disabled={active || (busy && screen === "capture")}
              aria-current={screen === id ? "page" : undefined}
              onClick={() => visit(id)}
            >
              <Icon aria-hidden size={18} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </aside>
      <main id="main" tabIndex={-1} className="pilot">
        {screen === "home" && (
          <section>
            <small>Pilot lokal</small>
            <h1>Beranda</h1>
            <div className="row flex-wrap">
              <button className="btn primary" onClick={() => visit("capture")}>
                <Mic />
                Rekam rapat
              </button>
              <button className="btn" onClick={() => visit("history")}>
                Semua rapat
              </button>
            </div>
            <h2>Terbaru di perangkat</h2>
            {!items.length && <p>Belum ada rekaman di perangkat ini.</p>}
            {items.slice(0, 5).map((d) => (
              <button
                className="meeting-line"
                key={d.local_id}
                onClick={() => visit("history", d.local_id)}
              >
                {new Date(d.created_at).toLocaleString("id-ID")}
                <small>{time(d.duration_ms)}</small>
              </button>
            ))}
          </section>
        )}
        <div hidden={screen !== "account"}>
          <h1>Akun</h1>
          <div className="row between session-line">
            <small>Sesi 15 menit. Rekaman berhenti saat sesi berakhir.</small>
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
        </div>
        {problem && (
          <div role="status">
            {problem}{" "}
            <button className="btn" onClick={() => check((n) => n + 1)}>
              Muat ulang
            </button>
          </div>
        )}
        <div hidden={screen !== "capture"}>
          <small>Sesi 15 menit. Rekaman berhenti saat sesi berakhir.</small>
          <h1>Rekam rapat</h1>
          <p>
            {active
              ? "Tetap di halaman ini agar rekaman tidak terputus."
              : "Tekan Berhenti untuk menyimpan otomatis, lalu pilih Transkrip."}
          </p>
          <section className="panel">
            <div className="timer">{time(active ? elapsed : 0)}</div>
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
          </section>
        </div>
        {status && (screen === "capture" || screen === "history") && (
          <div role="status">{status}</div>
        )}
        <div hidden={screen !== "history"}>
          {selected ? (
            <button className="back-link" onClick={() => visit("history")}>
              &larr; Semua rapat
            </button>
          ) : (
            <h1>Rapat</h1>
          )}
          {!selected && !items.length && (
            <p>Belum ada rekaman di perangkat ini.</p>
          )}
          {items.map((d) => {
            if (selected && selected !== d.local_id) return null;
            const missing =
              d.expires_at &&
              Date.parse(d.expires_at) <= checkedAt &&
              !library.some((m) => m.id === d.server_meeting_id);
            return (
              <article key={d.local_id}>
                {!selected ? (
                  <button
                    className="meeting-line"
                    onClick={() => visit("history", d.local_id)}
                  >
                    <span>
                      {new Date(d.created_at).toLocaleString("id-ID")}
                    </span>
                    <small>{time(d.duration_ms)}</small>
                  </button>
                ) : (
                  <>
                    <small>
                      Rapat &middot;{" "}
                      {new Date(d.created_at).toLocaleDateString("id-ID", {
                        dateStyle: "long",
                      })}
                    </small>
                    <h1>
                      Rapat pukul{" "}
                      {new Date(d.created_at).toLocaleTimeString("id-ID")}
                    </h1>
                    <p role="status">
                      {d.server_deleted
                        ? "Salinan server dihapus"
                        : missing
                          ? "Salinan server tidak tersedia"
                          : states[d.state]}
                    </p>
                    <div className="row flex-wrap recording-actions">
                      {!["recording", "paused", "interrupted"].includes(
                        d.state,
                      ) && (
                        <Playback
                          duration={d.duration_ms}
                          local={{ db, draft: d }}
                          session={session}
                          mid={
                            d.state === "uploaded" &&
                            !missing &&
                            !d.server_deleted
                              ? d.server_meeting_id
                              : undefined
                          }
                        />
                      )}
                      {["local_ready", "retryable_error"].includes(d.state) && (
                        <button
                          className="btn primary"
                          disabled={busy || !d.bytes}
                          onClick={() => transfer(d)}
                        >
                          {d.upload_id
                            ? "Lanjut unggahan"
                            : d.source === "record"
                              ? "Coba simpan lagi"
                              : "Unggah ke server lokal"}
                        </button>
                      )}
                      {d.state === "uploaded" &&
                        !missing &&
                        !d.server_deleted &&
                        d.server_meeting_id && (
                          <Transcript
                            session={session}
                            mid={d.server_meeting_id}
                          />
                        )}
                    </div>
                    <details>
                      <summary>Opsi lainnya</summary>
                      <p>
                        {d.ext.toUpperCase()} &middot;{" "}
                        {d.committed_bytes.toLocaleString("id-ID")} /{" "}
                        {d.bytes.toLocaleString("id-ID")} byte terkirim
                      </p>
                      {!missing && !d.server_deleted && d.expires_at && (
                        <p>
                          Jadwal hapus di server:{" "}
                          {new Date(d.expires_at).toLocaleString("id-ID")}
                        </p>
                      )}
                      <div className="row flex-wrap">
                        <button
                          disabled={busy || !d.bytes}
                          className="btn"
                          onClick={() => download(d)}
                        >
                          Ekspor
                        </button>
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
                              open("");
                              await refresh();
                            }
                          }}
                        >
                          Hapus lokal
                        </button>
                        {d.state === "uploaded" &&
                          !missing &&
                          !d.server_deleted &&
                          d.server_meeting_id && (
                            <button
                              className="btn"
                              disabled={busy || active}
                              onClick={() =>
                                deleteMeeting(d.server_meeting_id!, d)
                              }
                            >
                              Hapus dari server
                            </button>
                          )}
                      </div>
                    </details>
                  </>
                )}
              </article>
            );
          })}
          {!selected &&
            library.some(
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
            .filter((m) => !selected || selected === m.id)
            .map((m) => (
              <article key={m.id}>
                <button
                  className="btn"
                  hidden={!!selected}
                  aria-expanded={selected === m.id}
                  onClick={() => visit("history", m.id)}
                >
                  {new Date(m.meeting_at).toLocaleString("id-ID")} ·{" "}
                  {time(m.duration_ms)}
                </button>
                {selected && (
                  <h1>
                    Rapat {new Date(m.meeting_at).toLocaleString("id-ID")}
                  </h1>
                )}
                {m.expires_at && (
                  <p>
                    Jadwal hapus di server:{" "}
                    {new Date(m.expires_at).toLocaleString("id-ID")}
                  </p>
                )}
                {selected === m.id && (
                  <button
                    className="btn"
                    disabled={busy || active}
                    onClick={() => deleteMeeting(m.id)}
                  >
                    Hapus dari server
                  </button>
                )}
                {selected === m.id && (
                  <Playback
                    duration={m.duration_ms}
                    session={session}
                    mid={m.id}
                  />
                )}
                {selected === m.id && (
                  <Transcript session={session} mid={m.id} />
                )}
              </article>
            ))}
        </div>
        {["trends", "tasks", "insight"].includes(screen) && (
          <div>
            <h1>
              {screen === "trends"
                ? "Topik"
                : screen === "tasks"
                  ? "Tugas"
                  : "Insight"}
            </h1>
            <div className="row flex-wrap sub-menu">
              {menu
                .filter(([id]) => ["trends", "tasks", "insight"].includes(id))
                .map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={screen === id}
                    onClick={() => visit(id)}
                  >
                    {label}
                  </button>
                ))}
            </div>
            {!checkedAt && <p>Memuat rapat...</p>}
          </div>
        )}
        {checkedAt > 0 && (
          <>
            <div hidden={screen !== "trends"}>
              <Evolution
                session={session}
                key={"trend" + library.map((m) => m.id).join(",")}
              />
            </div>
            <div hidden={screen !== "tasks"}>
              <Actions
                session={session}
                key={"tasks" + library.map((m) => m.id).join(",")}
              />
            </div>
            <div hidden={screen !== "insight"}>
              <Recurring
                session={session}
                key={library.map((row) => row.id).join(",")}
              />
            </div>
          </>
        )}
        <details hidden={screen !== "account"}>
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
            {source === "record"
              ? "Setelah berhenti, audio disimpan di perangkat dan otomatis dikirim ke server lokal saat terhubung."
              : "Berkas disimpan di perangkat. Pilih unggah untuk menyimpan di server lokal."}{" "}
            Server menghapus audio dan hasil analisis setelah masa simpan
            berakhir saat aktif. Faster Whisper hanya memproses audio saat Anda
            memilih Transkrip. Audio tetap lokal. Pengiriman kutipan teks ke
            Gemini memerlukan persetujuan terpisah. Hubungi pemilik perangkat
            untuk menarik izin dan menghapus salinan.
          </p>
          <label>
            Masa simpan sejak unggahan terverifikasi{" "}
            <select
              value={retention}
              onChange={(e) => {
                setRetention(e.target.value === "30" ? 30 : 90);
                agree(false);
              }}
            >
              <option value="90">90 hari</option>
              <option value="30">30 hari</option>
            </select>
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={ok}
              onChange={(e) => agree(e.target.checked)}
            />
            Semua peserta menyetujui penyimpanan audio dan transkripsi lokal
            bila diminta.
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
      </main>
    </div>
  );
}
