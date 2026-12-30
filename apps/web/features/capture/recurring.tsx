import { useEffect, useState } from "react";
import { origin, type Session } from "./api";
import { time } from "../review";

type Result = {
  state:
    | "idle"
    | "running"
    | "ready"
    | "empty"
    | "limit"
    | "failed"
    | "insufficient";
  count?: number;
  cue_count?: number;
  cue_meetings?: number;
  pairs?: {
    score: number;
    evidence: {
      text: string;
      meeting_at: string;
      start_ms: number;
      segment_id: string;
    }[];
  }[];
  run_id?: string;
  manifest?: { model: string; revision: string; threshold: number };
  issues?: {
    id: string;
    status: string;
    combined_ids?: string[];
    meeting_ids: string[];
    evidence: {
      segment_id: string;
      meeting_id: string;
      meeting_at: string;
      start_ms: number;
      end_ms: number;
      text: string;
    }[];
  }[];
};

async function request(
  session: Session,
  path: string,
  method = "GET",
  body?: object,
  signal?: AbortSignal,
): Promise<Result> {
  const response = await fetch(
    origin + "/workspaces/" + session.workspace_id + path,
    {
      method,
      headers: {
        Authorization: "Bearer " + session.access_token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      cache: "no-store",
      signal,
    },
  );
  if (!response.ok) throw Error();
  return response.json();
}

export default function Recurring({ session }: { session: Session }) {
  const [result, show] = useState<Result>({ state: "idle" });
  const [selection, select] = useState<string[]>([]);
  const [saving, save] = useState(false);
  const [error, fail] = useState(false);
  const running = result.state === "running";
  useEffect(() => {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await request(
          session,
          "/insights/recurring-issues",
          "GET",
          undefined,
          ctl.signal,
        );
        if (!ctl.signal.aborted) {
          show(data);
          fail(false);
        }
      } catch {
        if (!ctl.signal.aborted) fail(true);
      }
      if (!ctl.signal.aborted)
        timer = setTimeout(refresh, running ? 2000 : 30000);
    }
    if (!saving) void refresh();
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [session, running, saving]);
  async function update(path: string, body?: object) {
    save(true);
    fail(false);
    try {
      show(
        await request(
          session,
          path,
          path === "/issues/combine" || !body ? "POST" : "PATCH",
          body,
        ),
      );
      select([]);
    } catch {
      fail(true);
    } finally {
      save(false);
    }
  }
  return (
    <details id="recurring">
      <summary>Masalah berulang lintas rapat</summary>
      <p>
        Bandingkan kutipan dari catatan yang sudah disetujui di minimal tiga
        rapat. Model lokal mencari ungkapan masalah yang mirip. Periksa apakah
        konteksnya sama sebelum menentukan status.
      </p>
      <button
        className="btn"
        disabled={saving || running}
        onClick={() => update("/topic-runs")}
      >
        Analisis lintas rapat
      </button>
      <div role="status">
        {error && <p>Permintaan gagal. Periksa koneksi dan sesi Anda.</p>}
        {running && <p>Membandingkan kutipan di komputer ini…</p>}
        {result.state === "insufficient" && (
          <p>Baru {result.count} dari 3 rapat dengan catatan disetujui.</p>
        )}
        {result.state === "failed" && (
          <p>Analisis gagal. Periksa instalasi model lokal lalu coba lagi.</p>
        )}
        {result.state === "limit" && (
          <p>Lebih dari 500 kutipan masalah. Batas pilot terlampaui.</p>
        )}
        {(result.state === "empty" || result.issues?.length === 0) && (
          <p>
            Belum ada kandidat yang cocok di dua rapat berbeda dari{" "}
            {result.count} rapat.
          </p>
        )}
      </div>
      {result.state === "empty" && (
        <p>
          Kata penanda masalah ditemukan di {result.cue_meetings} rapat. Periksa
          apakah ucapan seperti ?gagal? atau ?terlambat? masuk dalam kutipan
          catatan yang disetujui.
        </p>
      )}
      {result.pairs?.length && result.manifest ? (
        <details>
          <summary>Lihat kemiripan dari {result.cue_count} kutipan</summary>
          <p>
            Maksimal tiga pasangan terdekat dari rapat berbeda. Skor menunjukkan
            kemiripan teks, bukan peluang masalah yang sama.
          </p>
          {!result.issues?.length && (
            <p>
              {result.pairs[0].score <= result.manifest.threshold
                ? "Skor tertinggi belum melewati ambang."
                : "Pasangan terdekat tidak membentuk kelompok lintas rapat. Semua pasangan dalam satu kelompok harus melewati ambang."}
            </p>
          )}
          {result.pairs.map(({ score, evidence }) => (
            <div key={evidence.map((e) => e.segment_id).join("/")}>
              <strong>Kemiripan {(100 * score).toFixed(1)}%</strong>
              {evidence.map((e) => (
                <p key={e.segment_id}>
                  <small>
                    {new Date(e.meeting_at).toLocaleString("id-ID")} |{" "}
                    {time(e.start_ms)}
                  </small>
                  <br />
                  {e.text}
                </p>
              ))}
            </div>
          ))}
        </details>
      ) : null}
      {(result.issues?.filter((issue) => !issue.combined_ids).length ?? 0) >
        1 && (
        <p>
          Pilih kandidat yang membahas masalah yang sama. Penggabungan
          menghitung tiap rapat satu kali dan memulai status baru.
        </p>
      )}
      {result.issues?.map((issue, index) => (
        <article key={issue.id}>
          <h2>
            {issue.meeting_ids.length} dari {result.count} rapat
          </h2>
          {issue.combined_ids ? (
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => {
                if (
                  confirm(
                    "Pisahkan kandidat dan pulihkan status masing-masing? Status gabungan akan dihapus.",
                  )
                )
                  void update("/issues/combine", {
                    run_id: result.run_id,
                    ids: [issue.id],
                  });
              }}
            >
              Pisahkan gabungan
            </button>
          ) : (
            (result.issues?.filter((x) => !x.combined_ids).length ?? 0) > 1 && (
              <label className="row">
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={selection.includes(issue.id)}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...selection, issue.id]
                        : selection.filter((id) => id !== issue.id),
                    )
                  }
                />
                Pilih kandidat {index + 1}
              </label>
            )
          )}
          {issue.evidence.map((e) => (
            <p key={e.segment_id}>
              <small>
                Rapat {issue.meeting_ids.indexOf(e.meeting_id) + 1} ·{" "}
                {new Date(e.meeting_at).toLocaleString("id-ID")} ·{" "}
                {time(e.start_ms)} – {time(e.end_ms)}
              </small>
              <br />
              {e.text}
            </p>
          ))}
          <label>
            Status masalah{" "}
            <select
              disabled={saving}
              value={issue.status}
              onChange={(e) =>
                update("/issues/" + issue.id, {
                  run_id: result.run_id,
                  status: e.target.value,
                })
              }
            >
              <option value="unknown">Belum ditentukan</option>
              <option value="open">Terbuka</option>
              <option value="resolved">Selesai</option>
              <option value="dismissed">Masalah berbeda</option>
            </select>
          </label>
        </article>
      ))}
      {selection.length > 0 &&
        result.issues &&
        selection.every((id) => result.issues?.some((x) => x.id === id)) && (
          <button
            type="button"
            disabled={saving || selection.length < 2}
            className="btn primary"
            onClick={() =>
              update("/issues/combine", {
                run_id: result.run_id,
                ids: selection,
              })
            }
          >
            Gabungkan {selection.length} kandidat
          </button>
        )}
      {result.manifest && (
        <p style={{ overflowWrap: "anywhere" }}>
          <small>
            {result.manifest.model} · {result.manifest.revision.slice(0, 8)} ·
            ambang kemiripan kosinus {result.manifest.threshold}
          </small>
        </p>
      )}
    </details>
  );
}
