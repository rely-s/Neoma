import MeetingTopics from "./topics";
import Notes from "./notes";
import { useEffect, useState } from "react";
import { origin, type Session } from "./api";
import { time } from "../review";

type Stage = {
  job_id: string;
  status: "pending" | "running" | "succeeded" | "failed" | "cancelled";
};
type Result = {
  revision_id: string;
  model: string;
  model_revision: string;
  language: string | null;
  segments: {
    segment_id: string;
    start_ms: number;
    end_ms: number;
    text: string;
  }[];
};
const labels = {
  pending: "Menunggu giliran",
  running: "Sedang mentranskripsi",
  succeeded: "Transkripsi selesai",
  failed: "Transkripsi gagal",
  cancelled: "Transkripsi dibatalkan",
};
export default function Transcript({
  session,
  mid,
}: {
  session: Session;
  mid: string;
}) {
  const [language, chooseLanguage] = useState("auto");
  const [manual, setManual] = useState(false);
  const [stage, update] = useState<Stage | null>(),
    [result, show] = useState<Result>(),
    [error, say] = useState(""),
    [query, filter] = useState(""),
    [attempt, reload] = useState(0),
    [busy, work] = useState(false);
  const url =
    origin + "/workspaces/" + session.workspace_id + "/meetings/" + mid;
  const auth = "Bearer " + session.access_token;
  useEffect(() => {
    let disposed = false,
      timer: number | undefined,
      reading = false;
    const controller = new AbortController();
    async function read(path: string) {
      const r = await fetch(url + path, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(10000),
        ]),
        headers: { Authorization: auth },
      });
      if (!r.ok) throw Error(String(r.status));
      return r.json();
    }
    async function poll() {
      if (document.hidden || reading || disposed) return;
      reading = true;
      clearTimeout(timer);
      try {
        const jobs = await read("/jobs");
        const job: Stage | undefined = jobs.stages[0];
        const text: Result | undefined =
          job?.status === "succeeded" ? await read("/transcript") : undefined;
        if (disposed) return;
        say("");
        setManual(jobs.manual === true);
        update(job ?? null);
        show(text);
        if (job?.status === "pending" || job?.status === "running")
          timer = window.setTimeout(poll, 2500);
      } catch (err) {
        if (!disposed)
          say(
            err instanceof Error && err.message === "404"
              ? "Aktifkan ulang API Fase 2 untuk transkripsi."
              : "Status tidak tersedia. Periksa layanan lokal dan sesi Anda.",
          );
      } finally {
        reading = false;
      }
    }
    void poll();
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("online", poll);
    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("online", poll);
    };
  }, [url, auth, attempt]);
  async function change(action: "analysis" | "cancel" | "retry") {
    if (
      action === "analysis" &&
      !manual &&
      !confirm(
        "Apakah semua peserta menyetujui transkripsi lokal dengan Faster Whisper dan penyimpanan teks di komputer ini? Lanjutkan hanya jika semua setuju.",
      )
    )
      return;
    work(true);
    try {
      const response = await fetch(
        url +
          (action === "analysis"
            ? "/analysis"
            : "/jobs/" + stage?.job_id + "/" + action),
        {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
          headers: { Authorization: auth, "Content-Type": "application/json" },
          body:
            action === "analysis"
              ? JSON.stringify({
                  stages: ["transcribe"],
                  language,
                  notice_version: manual ? "pilot-3" : "pilot-2",
                  attested: true,
                  attested_at: new Date().toISOString(),
                })
              : undefined,
        },
      );
      if (!response.ok) throw Error();
      reload((n) => n + 1);
    } catch {
      say("Perubahan gagal. Periksa kembali status transkripsi.");
    } finally {
      work(false);
    }
  }
  const [focus, highlight] = useState("");
  const [tab, selectTab] = useState("Ringkasan");
  function jump(id: string) {
    if (window.matchMedia("(max-width: 1099px)").matches)
      selectTab("Transkrip");
    filter("");
    highlight(id);
    requestAnimationFrame(() =>
      document.getElementById("source-" + id)?.focus(),
    );
  }
  const rows =
    result?.segments.filter((s) =>
      s.text.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  if (stage === null && !error)
    return (
      <>
        <label className="asr-language">
          Bahasa
          <select
            aria-describedby={`language-help-${mid}`}
            disabled={busy}
            value={language}
            onChange={(e) => chooseLanguage(e.target.value)}
          >
            <option value="auto">Otomatis</option>
            <option value="id">Indonesia</option>
            <option value="en">Inggris</option>
          </select>
        </label>
        <button
          className="btn primary"
          disabled={busy}
          onClick={() => change("analysis")}
        >
          {busy
            ? "Memulai..."
            : manual
              ? "Transkrip"
              : "Transkripsikan dengan izin"}
        </button>
        <small id={`language-help-${mid}`}>
          Audio sudah tersimpan. Pilih bahasa utama atau biarkan Otomatis.
          {manual && " Tekan Transkrip untuk mulai."}
        </small>
      </>
    );
  return (
    <section className="asr">
      {!result && <h2>Transkrip lokal</h2>}
      <p role="status">
        {error ||
          (stage
            ? labels[stage.status]
            : stage === null
              ? "Belum ditranskripsi."
              : "Memeriksa antrean…")}
      </p>
      {error ? (
        <button className="btn" onClick={() => reload((n) => n + 1)}>
          Periksa lagi
        </button>
      ) : (
        stage &&
        stage.status !== "succeeded" &&
        (stage.status === "pending" || stage.status === "running" ? (
          <button
            disabled={busy}
            className="btn"
            onClick={() => change("cancel")}
          >
            Batalkan transkripsi
          </button>
        ) : (
          <button
            disabled={busy}
            className="btn"
            onClick={() => change("retry")}
          >
            Coba transkripsi lagi
          </button>
        ))
      )}
      {result && (
        <>
          {result.segments.length ? (
            <>
              <div className="live-review" data-view={tab}>
                <div
                  className="sub-menu"
                  role="group"
                  aria-label="Tampilan rapat"
                >
                  {["Ringkasan", "Transkrip", "Topik"].map((label) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={label === tab}
                      onClick={() => selectTab(label)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <section className="live-text">
                  <h2>Transkrip</h2>
                  <label>
                    <input
                      aria-label="Cari dalam transkrip"
                      placeholder="Cari dalam transkrip"
                      type="search"
                      value={query}
                      onChange={(e) => filter(e.target.value)}
                    />
                  </label>
                  {rows.length ? (
                    rows.map((s) => (
                      <p
                        key={s.segment_id}
                        tabIndex={-1}
                        className={focus === s.segment_id ? "highlight" : ""}
                        id={"source-" + s.segment_id}
                      >
                        <small>
                          {time(s.start_ms)} – {time(s.end_ms)}
                        </small>{" "}
                        {s.text}
                      </p>
                    ))
                  ) : (
                    <p>Tidak ada kutipan yang cocok.</p>
                  )}
                  <small>Draf otomatis. Periksa dengan audio asli.</small>
                </section>
                <div className="live-summary">
                  <Notes
                    key={result.revision_id}
                    revision={result.revision_id}
                    auth={auth}
                    url={url}
                    segments={result.segments}
                    jump={jump}
                  />
                </div>
                <div className="live-topics">
                  <MeetingTopics
                    key={"topics" + result.revision_id}
                    revision={result.revision_id}
                    auth={auth}
                    url={url}
                    segments={result.segments}
                    jump={jump}
                  />
                </div>
              </div>
            </>
          ) : (
            <p>Tidak ada ucapan yang terdeteksi.</p>
          )}
          <details>
            <summary>Detail transkripsi</summary>{" "}
            <small>
              {result.model} · {result.model_revision.slice(0, 8)} ·{" "}
              {result.language ?? "Bahasa tidak diketahui"}
            </small>
          </details>
        </>
      )}
    </section>
  );
}
