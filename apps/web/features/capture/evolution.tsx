import { useEffect, useState } from "react";
import { type Session, origin } from "./api";
import { time } from "../review";

type Trend = {
  state: string;
  run_id?: string;
  count?: number;
  cue_count?: number;
  reliable?: boolean;
  manifest?: { model: string; revision: string };
  groups?: { label: number; terms: string[] }[];
  buckets?: {
    month: string;
    until?: string;
    total: number | null;
    ms: Record<number, number> | null;
  }[];
  evidence?: {
    month: string;
    text: string;
    start_ms: number;
    label: number;
    segment_ids: string[];
    meeting_id: string;
  }[];
};
export default function Evolution({ session }: { session: Session }) {
  const [run, set] = useState<Trend>({ state: "idle" });
  const [busy, work] = useState(false);
  const [error, fail] = useState(false);
  const base = origin + "/workspaces/" + session.workspace_id;
  const running = run.state === "running";
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const r = await fetch(base + "/insights/topic-evolution", {
          headers: { Authorization: "Bearer " + session.access_token },
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!r.ok) throw Error();
        const next = await r.json();
        if (!controller.signal.aborted) {
          set(next);
          fail(false);
        }
      } catch {
        if (!controller.signal.aborted) fail(true);
      }
      if (!controller.signal.aborted)
        timer = setTimeout(poll, running ? 3000 : 30000);
    }
    if (!busy) void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [session, base, busy, running]);
  async function start() {
    work(true);
    fail(false);
    try {
      const response = await fetch(base + "/topic-runs/evolution", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.access_token },
        redirect: "error",
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      set(await response.json());
    } catch {
      fail(true);
    } finally {
      work(false);
    }
  }
  return (
    <details id="trends">
      <summary>Perkembangan topik</summary>
      <p>
        Bandingkan durasi kutipan dari catatan disetujui per bulan (UTC). Setiap
        analisis mengelompokkan ulang seluruh kutipan. Bandingkan bulan dalam
        satu hasil saja.
      </p>
      <button className="btn" disabled={busy || running} onClick={start}>
        Analisis tren topik
      </button>
      <div role="status">
        {error && <p>Periksa koneksi dan sesi Anda.</p>}
        {running && <p>Mengolah kutipan dengan model lokal…</p>}
        {run.state === "insufficient" && (
          <p>
            Tersedia {run.count} rapat dan {run.cue_count} potongan. Perlu
            minimal 3 rapat dan 15 potongan.
          </p>
        )}
        {run.state === "limit" && <p>Batas 500 potongan terlampaui.</p>}
        {run.state === "failed" && (
          <p>Analisis tren gagal. Periksa model lokal dan coba lagi.</p>
        )}
        {run.state === "ready" && !run.reliable && (
          <p>
            Pengelompokan belum andal. Tidak ada kelompok atau cakupannya di
            bawah 60%.
          </p>
        )}
      </div>
      {run.buckets?.map((b) => (
        <section key={b.month} className="trend">
          <h2>{b.month}</h2>
          {!b.total ? (
            <p>Tidak ada data hingga sebelum {b.until}.</p>
          ) : (
            <>
              <p>
                Total kutipan termasuk derau:{" "}
                {(b.total / 1000).toLocaleString("id-ID")} detik
              </p>
              {[
                ...(run.groups ?? []),
                { label: -1, terms: ["Derau (tidak terkelompok)"] },
              ].map((g) => {
                const ms = b.ms?.[g.label] ?? 0;
                const percent = (100 * ms) / b.total!;
                return (
                  <div key={g.label}>
                    <strong>{g.terms.slice(0, 3).join(" · ")}</strong>
                    <p>
                      {(ms / 1000).toLocaleString("id-ID")} detik ·{" "}
                      {percent.toFixed(1)}%
                    </p>
                    <meter
                      min={0}
                      max={100}
                      value={percent}
                      aria-label={g.terms[0]}
                    />
                    {ms > 0 && (
                      <details>
                        <summary>Lihat kutipan</summary>
                        {run.evidence
                          ?.filter(
                            (e) => e.month === b.month && e.label === g.label,
                          )
                          .map((e) => (
                            <p key={e.segment_ids[0]}>
                              <small>
                                Rapat {e.meeting_id.slice(0, 8)} ·{" "}
                                {time(e.start_ms)}
                              </small>
                              <br />
                              {e.text}
                            </p>
                          ))}
                      </details>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </section>
      ))}
      {run.manifest && (
        <p style={{ overflowWrap: "anywhere" }}>
          <small>
            {run.manifest.model} · {run.manifest.revision.slice(0, 8)} ·
            Analisis {run.run_id?.slice(0, 8)}
          </small>
        </p>
      )}
    </details>
  );
}
