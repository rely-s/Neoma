import { useState, useRef, useEffect } from "react";
import { Wave, time } from "./review";
import Link from "next/link";
const faults = [
  "Normal",
  "Offline",
  "Izin mikrofon ditolak",
  "Rekaman terputus",
  "Penyimpanan penuh",
];
export function RecordDemo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [upload, choose] = useState(false),
    [mode, set] = useState("idle"),
    [fault, test] = useState(0),
    [ok, agree] = useState(false),
    [ms, tick] = useState(0),
    [draft, save] = useState(""),
    [message, say] = useState("");
  const running = mode === "run",
    busy = running || mode === "pause";
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const d = sessionStorage.getItem("demoDuration");
        if (d) save(d);
      } catch {
        say("Penyimpanan lokal tidak tersedia.");
      }
      if (location.hash === "#upload") begin(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const start = useRef(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick(performance.now() - start.current), 250);
    return () => clearInterval(t);
  }, [running]);
  function begin(file: boolean) {
    choose(file);
    agree(false);
    say("");
    dialog.current?.showModal();
  }
  function resume(value: number) {
    start.current = performance.now() - value;
    set("run");
  }
  function stop() {
    const duration = time(running ? performance.now() - start.current : ms);
    set("idle");
    try {
      sessionStorage.setItem("demoDuration", duration);
      save(duration);
      say("Draf simulasi disimpan.");
    } catch {
      say("Gagal menyimpan. Periksa kapasitas perangkat.");
    }
  }
  return (
    <>
      <h1>Rekam rapat</h1>
      <p>
        Simulasi tanpa mikrofon atau transfer berkas. Biarkan layar terbuka.
        Jika keluar, simulasi aktif berakhir.
      </p>
      <div className="panel">
        <label>
          Skenario demo
          <select
            disabled={busy}
            value={fault}
            onChange={(e) => {
              test(+e.target.value);
              say("");
              set("idle");
            }}
          >
            {faults.map((f, i) => (
              <option key={f} value={i}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <div className="timer">{time(ms)}</div>
        <Wave />
        <small>Gelombang contoh · Mikrofon nonaktif</small>
        <div role="status">
          {fault === 1 ? "Offline · Draf lokal saja. " : ""}
          {running
            ? "Simulasi berlangsung"
            : mode === "pause"
              ? "Dijeda"
              : message}
        </div>
        <div className="row flex-wrap">
          {busy ? (
            <>
              <button
                className="btn primary"
                onClick={() => {
                  if (running) {
                    tick(performance.now() - start.current);
                    set("pause");
                  } else resume(ms);
                }}
              >
                {running ? "Jeda" : "Lanjutkan"}
              </button>
              <button className="btn" onClick={stop}>
                Berhenti
              </button>
            </>
          ) : (
            <>
              <button className="btn primary" onClick={() => begin(false)}>
                Mulai simulasi
              </button>
              <button
                className={"btn " + (upload ? "selected" : "")}
                onClick={() => begin(true)}
              >
                Unggah audio
              </button>
            </>
          )}
        </div>
        {mode === "file" && (
          <label>
            Pilih contoh sintetis (MP3, M4A, WAV, WebM, OGG · maks. 100 MB)
            <input
              type="file"
              accept=".mp3,.m4a,.wav,.webm,.ogg"
              onChange={(e) => {
                const f = e.target.files?.[0];
                say(
                  !f
                    ? ""
                    : f.size > 104857600 ||
                        !f.size ||
                        !/[.](mp3|m4a|wav|webm|ogg)$/i.test(f.name)
                      ? "Ukuran atau format tidak sesuai. Coba lagi."
                      : "Nama dan ukuran sesuai. Isi dan durasi belum diperiksa. Tidak dikirim.",
                );
              }}
            />
          </label>
        )}
        {draft && (
          <p>
            Draf lokal terakhir · {draft} · Hanya durasi, hilang saat tab
            ditutup.
          </p>
        )}
      </div>
      <dialog ref={dialog} aria-labelledby="consent">
        <h2 id="consent">Persetujuan peserta</h2>
        <p>
          {upload ? "Unggah" : "Rekam"} untuk transkripsi dan tinjauan rapat.
          Demo ini tidak mengirim audio ke server atau penyedia AI.
        </p>
        <Link href="/privacy">Privasi dan retensi</Link>
        <label className="row">
          <input
            type="checkbox"
            checked={ok}
            onChange={(e) => agree(e.target.checked)}
          />
          Semua peserta sudah diberi tahu dan setuju.
        </label>
        <div className="row">
          <button className="btn" onClick={() => dialog.current?.close()}>
            Batal
          </button>
          <button
            className="btn primary"
            disabled={!ok}
            onClick={() => {
              dialog.current?.close();
              tick(0);
              if (upload) {
                set("file");
                return;
              }
              if (fault > 1) {
                say(
                  faults[fault] +
                    ". " +
                    [
                      "",
                      "",
                      "Gunakan unggah audio atau coba lagi.",
                      "Mulai sesi baru.",
                      "Kosongkan ruang lalu coba lagi.",
                    ][fault],
                );
                set("idle");
                return;
              }
              resume(0);
            }}
          >
            {upload ? "Pilih berkas" : "Mulai rekam"}
          </button>
        </div>
      </dialog>
    </>
  );
}
