import { useEffect, useState } from "react";
import { Orbit } from "lucide-react";
import { time } from "../review";

type Group = {
  label: number;
  terms: string[];
  count: number;
  representatives: number[];
};
type Result = {
  metrics: { noise: number; coverage: number; clusters: number };
  groups: Group[];
  assignments: {
    label: number;
    xy: [number, number] | null;
    strength: number | null;
  }[];
  manifest: {
    model: string;
    revision: string;
    dimensions: number;
    versions: Record<string, string>;
  };
};
type Run = {
  run_id?: string;
  job_id?: string;
  window_count: number;
  minimum: number;
  revision_id: string;
  state:
    | "available"
    | "pending"
    | "running"
    | "ok"
    | "insufficient_data"
    | "unreliable"
    | "failed"
    | "cancelled";
  error_code?: string;
  result?: Result;
  windows?: { segment_ids: string[]; start_ms: number; end_ms: number }[];
};
type Props = {
  url: string;
  revision: string;
  auth: string;
  segments: { segment_id: string; text: string; start_ms: number }[];
  jump: (id: string) => void;
};
const colors = ["#53654B", "#9A6416", "#42678B", "#795880"];
const color = (i: number) => (i === -1 ? "#68706A" : colors[i % colors.length]);
function MapPlot({
  result,
  selected,
}: {
  result: Result;
  selected: number | null;
}) {
  const visible = result.assignments.filter(
    (a) => selected === null || selected === a.label,
  );
  const points = visible.map((a) => a.xy!);
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const lo = Math.min(...xs),
    bot = Math.min(...ys);
  const width = Math.max(...xs) - lo,
    height = Math.max(...ys) - bot;
  const scale = Math.min(460 / (width || 1), 220 / (height || 1));
  return (
    <figure>
      <svg
        role="img"
        aria-label="Proyeksi topik dua dimensi. Jumlah dan sumber tersedia pada daftar di bawah."
        viewBox="0 0 500 260"
      >
        {visible.map(({ label }, i) => {
          const [x, y] = points[i];
          return (
            <g
              key={i}
              transform={`translate(${250 + (x - lo - width / 2) * scale} ${130 - (y - bot - height / 2) * scale})`}

              fill={color(label)}
            >
              {label === -1 ? (
                <path
                  stroke={color(label)}
                  strokeWidth="3"
                  d="M-4 -4L4 4M-4 4L4 -4"
                />
              ) : label % 3 === 0 ? (
                <circle r={5} />
              ) : label % 3 === 1 ? (
                <rect x={-5} y={-5} width={10} height={10} />
              ) : (
                <path d="M0 -7L6 5H-6Z" />
              )}
            </g>
          );
        })}
      </svg>
      <figcaption>
        {selected === null
          ? "Pilih kelompok untuk memperbesar. "
          : "Peta diperbesar untuk pilihan ini. "}
        Satu titik mewakili satu potongan transkrip. Jarak pada peta UMAP hanya
        perkiraan. Tanda × menunjukkan noise.
      </figcaption>
    </figure>
  );
}
export default function MeetingTopics({
  url,
  revision,
  auth,
  segments,
  jump,
}: Props) {
  const [run, set] = useState<Run>(),
    [error, say] = useState(""),
    [busy, work] = useState(false),
    [tick, reload] = useState(0),
    [selected, pick] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined,
      reading = false;
    async function load() {
      if (document.hidden || controller.signal.aborted || reading) return;
      clearTimeout(timer);
      reading = true;
      try {
        const r = await fetch(url + "/topics", {
          headers: { Authorization: auth },
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        if (!r.ok) throw Error(String(r.status));
        const data: Run = await r.json();
        if (data.revision_id !== revision) throw Error("revision");
        if (controller.signal.aborted) return;
        set(data);
        say("");
        if (["running", "pending"].includes(data.state))
          timer = window.setTimeout(load, 3500);
      } catch (e) {
        if (!controller.signal.aborted)
          say(
            e instanceof Error && e.message === "404"
              ? "Mulai ulang API Fase 4 untuk membuka topik."
              : "Peta topik belum bisa dimuat. Periksa koneksi dan sesi.",
          );
      } finally {
        reading = false;
      }
    }
    void load();
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [url, auth, revision, tick]);
  async function submit(cancel = false) {
    if (
      !cancel &&
      !confirm(
        "Semua peserta menyetujui analisis topik lokal dan penyimpanan hasil di komputer ini? Tidak ada data yang dikirim ke penyedia eksternal.",
      )
    )
      return;
    work(true);
    try {
      const r = await fetch(
        url + (cancel ? "/jobs/" + run?.job_id + "/cancel" : "/analysis"),
        {
          method: "POST",
          headers: { Authorization: auth, "Content-Type": "application/json" },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          body: cancel
            ? undefined
            : JSON.stringify({
                stages: ["topics"],
                attested: true,
                revision_id: revision,
                idempotency_key: crypto.randomUUID(),
              }),
        },
      );
      if (!r.ok) throw Error();
      pick(null);
      reload((t) => t + 1);
    } catch {
      say("Permintaan tidak berhasil. Periksa kembali status topik.");
    } finally {
      work(false);
    }
  }
  const result = run?.result;
  const groups = result
    ? [
        ...result.groups,
        ...(result.metrics.noise
          ? [
              {
                label: -1,
                count: result.metrics.noise,
                terms: [],
                representatives: [],
              },
            ]
          : []),
      ]
    : [];
  const chosen = groups.find((g) => g.label === selected);
  const source = new Map(segments.map((s) => [s.segment_id, s]));
  return (
    <section className="notes topics" id={"topics-" + revision} tabIndex={-1}>
      <h4>
        <Orbit /> Topik rapat
      </h4>
      {error ? (
        <div role="alert">
          {error}{" "}
          <button className="btn" onClick={() => reload((t) => t + 1)}>
            Periksa topik
          </button>
        </div>
      ) : !run ? (
        <p role="status">Memeriksa potongan transkrip…</p>
      ) : (
        <>
          <small>{run.window_count} potongan · Analisis lokal per rapat</small>
          {run.state === "insufficient_data" && (
            <p>
              Belum cukup data untuk menemukan topik. Diperlukan minimal{" "}
              {run.minimum} potongan bermakna dari rapat yang sama. Transkrip
              dan catatan tetap bisa digunakan.
            </p>
          )}
          {["available", "cancelled", "failed"].includes(run.state) && (
            <>
              <p role="status">
                {run.state === "failed"
                  ? run.error_code === "MODEL_MISSING"
                    ? "Model lokal belum terpasang."
                    : "Analisis gagal. Periksa model dan kapasitas komputer."
                  : run.state === "cancelled"
                    ? "Analisis dibatalkan."
                    : "Temukan kelompok pembahasan dari transkrip dengan BERTopic. Analisis pertama bisa memerlukan beberapa menit."}
              </p>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => submit()}
              >
                {run.state === "failed" ? "Coba topik lagi" : "Temukan topik"}
              </button>
            </>
          )}
          {["pending", "running"].includes(run.state) && (
            <>
              <p role="status">
                {run.state === "pending"
                  ? "Menunggu giliran analisis"
                  : "Menganalisis topik di komputer ini…"}
              </p>
              <button
                className="btn"
                disabled={busy}
                onClick={() => submit(true)}
              >
                Batalkan analisis
              </button>
            </>
          )}
          {result && (
            <>
              <p>
                {result.metrics.clusters} kelompok terdeteksi ·{" "}
                {result.metrics.noise} potongan noise ·{" "}
                {Math.round(result.metrics.coverage * 100)}% potongan masuk
                kelompok.
              </p>
              {run.state === "unreliable" ? (
                <p role="status">
                  Belum ada kelompok yang cukup andal. Peta disembunyikan.
                  Periksa potongan di luar kelompok melalui daftar.
                </p>
              ) : (
                <>
                  {result.metrics.clusters === 1 && (
                    <p>
                      Hanya satu kelompok yang terdeteksi. Belum ada topik
                      pembanding.
                    </p>
                  )}
                  <MapPlot result={result} selected={selected} />
                </>
              )}
              <div
                className="topicList"
                aria-label="Filter potongan topik"
                role="group"
              >
                <button
                  aria-pressed={selected === null}
                  onClick={() => pick(null)}
                >
                  Semua potongan
                </button>
                {groups.map((g) => (
                  <button
                    key={g.label}
                    aria-pressed={selected === g.label}
                    onClick={() => pick(g.label)}
                  >
                    <span aria-hidden style={{ color: color(g.label) }}>
                      {g.label === -1 ? "×" : ["●", "■", "▲"][g.label % 3]}
                    </span>
                    {g.label === -1
                      ? "Noise · di luar kelompok"
                      : g.terms.slice(0, 3).join(" · ")}{" "}
                    ({g.count})
                  </button>
                ))}
              </div>
              {chosen && chosen.label !== -1 && (
                <p>Kata kunci · {chosen.terms.join(", ")}</p>
              )}
              <h5>Sumber transkrip</h5>
              <div
                className="topicSources"
                tabIndex={0}
                role="region"
                aria-label="Potongan transkrip sesuai filter"
              >
                {run.windows
                  ?.map((w, i) => ({ w, i }))
                  .filter(
                    ({ i }) =>
                      selected === null ||
                      result.assignments[i].label === selected,
                  )
                  .sort(
                    (a, b) =>
                      Number(chosen?.representatives.includes(b.i) ?? false) -
                      Number(chosen?.representatives.includes(a.i) ?? false),
                  )
                  .map(({ w, i }) => (
                    <div key={i}>
                      <small>
                        {time(w.start_ms)} – {time(w.end_ms)} ·{" "}
                        {result.assignments[i].label === -1
                          ? "Noise"
                          : groups.find(
                              (g) => g.label === result.assignments[i].label,
                            )?.terms[0]}
                        {chosen?.representatives.includes(i)
                          ? " · Contoh utama"
                          : ""}
                      </small>
                      {w.segment_ids.map((id) => (
                        <button key={id} onClick={() => jump(id)}>
                          {source.get(id)?.text}
                        </button>
                      ))}
                    </div>
                  ))}
              </div>
              <details>
                <summary>Metode dan versi</summary>
                <p>
                  Eksperimental · {result.manifest.model} (
                  {result.manifest.dimensions} dimensi) · revisi{" "}
                  {result.manifest.revision.slice(0, 10)}. BERTopic{" "}
                  {result.manifest.versions.bertopic}, UMAP dan HDBSCAN. Label
                  berasal dari c-TF-IDF. Persentase menunjukkan cakupan, bukan
                  akurasi.
                </p>
                <small>ID analisis {run.run_id}</small>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}
