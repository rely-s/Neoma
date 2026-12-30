import { useState, useEffect, useRef } from "react";
import { FileText, SquarePen, Download, Check } from "lucide-react";
import { time } from "../review";

type Segment = {
  segment_id: string;
  text: string;
  start_ms: number;
  end_ms: number;
};
const labels = {
  overview: "Ringkasan",
  decision: "Keputusan",
  action: "Tugas",
  question: "Pertanyaan terbuka",
};
type Item = {
  kind: keyof typeof labels;
  text: string;
  evidence_segment_ids: string[];
  status: "proposed" | "confirmed" | null;
  owner: string | null;
  due_date: string | null;
};
type Summary = {
  id: string;
  version: number;
  job_id: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  provider: "gemini" | "local";
  provider_model: string;
  review_status: "draft" | "approved";
  items: Item[];
  rejected: number;
};
type View = { gemini_model: string | null; summary: Summary | null };
type Props = {
  url: string;
  auth: string;
  revision: string;
  segments: Segment[];
  jump: (id: string) => void;
};
export default function Notes({ url, auth, revision, segments, jump }: Props) {
  const [view, set] = useState<View>(),
    [error, say] = useState(""),
    [busy, work] = useState(false),
    [tick, reload] = useState(0),
    [editing, edit] = useState<Item[] | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, pick] = useState<string[]>([]),
    [opt, agree] = useState(false);
  const summary = view?.summary;
  const lookup = new Map(segments.map((s) => [s.segment_id, s]));
  const again = () => reload((x) => x + 1);
  useEffect(() => {
    let done = false,
      timer: number | undefined;
    const controller = new AbortController();
    async function load() {
      if (document.hidden || done) return;
      clearTimeout(timer);
      try {
        const r = await fetch(url + "/summary", {
          headers: { Authorization: auth },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(12000),
          ]),
        });
        if (!r.ok) throw Error(String(r.status));
        const data: View = await r.json();
        if (done) return;
        set(data);
        say("");
        if (data.summary?.status === "running")
          timer = window.setTimeout(load, 2200);
      } catch (e) {
        if (!done)
          say(
            e instanceof Error && e.message === "404"
              ? "Mulai ulang API Fase 3 untuk membuka catatan."
              : "Catatan belum dapat dimuat. Transkrip tetap tersedia.",
          );
      }
    }
    if (!editing) void load();
    function resume() {
      if (!document.hidden && !editing) void load();
    }
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      done = true;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [auth, url, tick, editing]);
  async function send(path: string, method: string, body?: unknown) {
    work(true);
    say("");
    try {
      const r = await fetch(url + path, {
        method,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) throw Error(String(r.status));
      if (method === "GET") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await r.blob());
        a.download = "neoma-" + revision + "." + path.split("=")[1];
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } else {
        if (method === "PATCH" && view)
          set({ ...view, summary: await r.json() });
        edit(null);
        again();
      }
    } catch (e) {
      say(
        e instanceof Error && e.message === "409"
          ? "Versi berubah. Salin suntingan Anda sebelum memuat ulang."
          : "Permintaan gagal. Periksa sumber dan koneksi, lalu coba lagi.",
      );
    } finally {
      work(false);
    }
  }
  function generate(external: boolean) {
    if (external && (!opt || !selected.length || !view?.gemini_model)) return;
    dialog.current?.close();
    void send("/analysis", "POST", {
      stages: ["summary"],
      provider: external ? "gemini" : "local",
      notice_version: "notes-1",
      provider_opt_in: external,
      selected: external ? selected : [],
      revision_id: revision,
      idempotency_key: crypto.randomUUID(),
    });
  }
  function update(i: number, changes: Partial<Item>) {
    edit(
      (old) =>
        old?.map((it, j) => (j === i ? { ...it, ...changes } : it)) ?? null,
    );
  }
  return (
    <section className="notes" id={"notes-" + revision} tabIndex={-1}>
      <h2>
        <FileText aria-hidden /> Catatan rapat
      </h2>
      {error && (
        <div role="alert">
          {error}{" "}
          <button
            className="btn"
            onClick={() => {
              if (!editing || confirm("Buang suntingan yang belum disimpan?")) {
                edit(null);
                again();
              }
            }}
          >
            Muat ulang
          </button>
        </div>
      )}
      {!view && !error && <p role="status">Memuat catatan…</p>}
      {view &&
        (!summary ||
          summary.status === "failed" ||
          summary.status === "cancelled") && (
          <>
            {summary && (
              <p role="status">
                {summary.status === "failed"
                  ? "Catatan gagal dibuat. Coba lagi atau gunakan sorotan lokal."
                  : "Pembuatan catatan dibatalkan."}
              </p>
            )}
            <p>
              Sorotan lokal menampilkan hingga lima kutipan asli untuk ditinjau.
              Anda bisa menambahkan keputusan dan tugas sendiri.
            </p>
            <div className="row flex-wrap">
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => generate(false)}
              >
                Buat sorotan lokal
              </button>
              {view.gemini_model ? (
                <button
                  disabled={busy}
                  className="btn"
                  onClick={() => {
                    pick([]);
                    agree(false);
                    dialog.current?.showModal();
                  }}
                >
                  Ringkas dengan Gemini
                </button>
              ) : (
                <small>Gemini nonaktif · Teks tetap lokal</small>
              )}
            </div>
            {view.gemini_model && (
              <dialog ref={dialog} aria-label="Izin pemrosesan Gemini">
                <h2>Pilih kutipan untuk Gemini</h2>
                <p>
                  Hanya teks yang dicentang akan dikirim ke Google (
                  {view.gemini_model}). Hapus pilihan yang memuat data pribadi
                  atau rahasia. Pengolahan dan retensi mengikuti ketentuan akun
                  penyedia. Ringkasan disimpan di server lokal.
                </p>
                {segments.map((s, i) => (
                  <label className="row" key={s.segment_id}>
                    <input
                      type="checkbox"
                      disabled={
                        selected.length >= 200 &&
                        !selected.includes(s.segment_id)
                      }
                      checked={selected.includes(s.segment_id)}
                      onChange={(e) => {
                        agree(false);
                        pick(
                          e.target.checked
                            ? [...selected, s.segment_id]
                            : selected.filter((x) => x !== s.segment_id),
                        );
                      }}
                    />
                    {i + 1}. {s.text}
                  </label>
                ))}
                <label className="row">
                  <input
                    type="checkbox"
                    checked={opt}
                    onChange={(e) => agree(e.target.checked)}
                  />
                  Saya sudah memeriksa kutipan dan semua peserta mengizinkan
                  pengiriman ini.
                </label>
                <div className="row flex-wrap">
                  <button
                    className="btn"
                    onClick={() => dialog.current?.close()}
                  >
                    Batal
                  </button>
                  <button
                    className="btn primary"
                    disabled={!opt || !selected.length || busy}
                    onClick={() => generate(true)}
                  >
                    Kirim {selected.length} kutipan
                  </button>
                </div>
              </dialog>
            )}
          </>
        )}
      {summary?.status === "running" && (
        <>
          <p role="status">Menyiapkan catatan…</p>
          <button
            className="btn"
            disabled={busy}
            onClick={() => send("/jobs/" + summary.job_id + "/cancel", "POST")}
          >
            Batalkan catatan
          </button>
          <p>Pembatalan tidak menarik kembali teks yang sudah dikirim.</p>
        </>
      )}
      {summary?.status === "succeeded" && (
        <>
          <small role="status">
            {summary.review_status === "approved"
              ? "Disetujui"
              : summary.provider === "gemini"
                ? "Draf AI"
                : "Draf lokal"}{" "}
            ·{" "}
            {summary.provider === "gemini"
              ? summary.provider_model
              : "Sorotan dan suntingan lokal"}{" "}
            · v{summary.version}
          </small>
          {summary.rejected > 0 && (
            <p>{summary.rejected} butir tanpa bukti valid disisihkan.</p>
          )}
          {summary.review_status !== "approved" && !editing && (
            <p>Periksa catatan, lalu pilih Setujui catatan.</p>
          )}
          {(editing ?? summary.items).map((it, i) => (
            <div className="note" key={i}>
              {editing ? (
                <fieldset disabled={busy}>
                  <legend>Butir {i + 1}</legend>
                  <label>
                    Jenis
                    <select
                      value={it.kind}
                      onChange={(e) =>
                        update(i, {
                          kind: e.target.value as Item["kind"],
                          owner: null,
                          due_date: null,
                          status:
                            e.target.value === "decision" ? "proposed" : null,
                        })
                      }
                    >
                      {Object.entries(labels).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Isi catatan
                    <textarea
                      rows={3}
                      maxLength={1200}
                      value={it.text}
                      onChange={(e) => update(i, { text: e.target.value })}
                    />
                  </label>
                  {it.kind === "decision" && (
                    <label>
                      Status keputusan
                      <select
                        value={it.status ?? "proposed"}
                        onChange={(e) =>
                          update(i, {
                            status: e.target.value as Item["status"],
                          })
                        }
                      >
                        <option value="proposed">Usulan</option>
                        <option value="confirmed">Disepakati</option>
                      </select>
                    </label>
                  )}
                  {it.kind === "action" && (
                    <>
                      <label>
                        Penanggung jawab jika disebutkan
                        <input
                          maxLength={100}
                          value={it.owner ?? ""}
                          onChange={(e) =>
                            update(i, { owner: e.target.value || null })
                          }
                        />
                      </label>
                      <label>
                        Tenggat jika disebutkan
                        <input
                          type="date"
                          value={it.due_date ?? ""}
                          onChange={(e) =>
                            update(i, { due_date: e.target.value || null })
                          }
                        />
                      </label>
                    </>
                  )}
                  <details>
                    <summary>
                      Pilih sumber ({it.evidence_segment_ids.length})
                    </summary>
                    {segments.map((s) => (
                      <label className="row" key={s.segment_id}>
                        <input
                          type="checkbox"
                          checked={it.evidence_segment_ids.includes(
                            s.segment_id,
                          )}
                          onChange={(e) =>
                            update(i, {
                              evidence_segment_ids: e.target.checked
                                ? [...it.evidence_segment_ids, s.segment_id]
                                : it.evidence_segment_ids.filter(
                                    (x) => x !== s.segment_id,
                                  ),
                            })
                          }
                        />
                        {time(s.start_ms)} {s.text}
                      </label>
                    ))}
                  </details>
                  <button
                    type="button"
                    disabled={editing.length === 1}
                    onClick={() => edit(editing.filter((_, n) => i !== n))}
                  >
                    Hapus butir
                  </button>
                </fieldset>
              ) : (
                <>
                  <strong>
                    {labels[it.kind]}
                    {it.status
                      ? it.status === "proposed"
                        ? " · Usulan"
                        : " · Disepakati"
                      : ""}
                  </strong>
                  <p>{it.text}</p>
                  {it.kind === "action" && (
                    <p>
                      Penanggung jawab {it.owner || "belum disebutkan"} ·
                      Tenggat {it.due_date || "belum disebutkan"}
                    </p>
                  )}
                </>
              )}
              <div className="row flex-wrap">
                {it.evidence_segment_ids.map((id) => (
                  <button
                    key={id}
                    onClick={() => jump(id)}
                    className="sourceTime"
                  >
                    Sumber {time(lookup.get(id)?.start_ms ?? 0)}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {editing ? (
            <>
              <p>
                Setiap butir perlu teks dan 1–20 sumber. Menyimpan perubahan
                mengembalikan status ke draf dan menghapus pelacakan tugas dari
                catatan ini.
              </p>
              <div className="row flex-wrap">
                <button
                  className="btn"
                  disabled={busy || editing.length >= 100}
                  onClick={() =>
                    edit([
                      ...editing,
                      {
                        kind: "overview",
                        status: null,
                        owner: null,
                        due_date: null,
                        text: "",
                        evidence_segment_ids: [],
                      },
                    ])
                  }
                >
                  Tambah butir
                </button>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => edit(null)}
                >
                  Batal
                </button>
                <button
                  className="btn primary"
                  disabled={
                    busy ||
                    editing.some(
                      (i) =>
                        !i.text.trim() ||
                        !i.evidence_segment_ids.length ||
                        i.evidence_segment_ids.length > 20,
                    )
                  }
                  onClick={() =>
                    send("/summary/" + summary.id, "PATCH", {
                      base_version: summary.version,
                      edits: editing,
                      approve: false,
                    })
                  }
                >
                  Simpan draf
                </button>
              </div>
            </>
          ) : (
            <div className="row flex-wrap">
              <button
                className="btn"
                disabled={busy}
                onClick={() => edit(summary.items)}
              >
                <SquarePen />
                Sunting
              </button>
              {summary.review_status === "draft" && (
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Sudah memeriksa semua butir dengan kutipan sumber?",
                      )
                    )
                      void send("/summary/" + summary.id, "PATCH", {
                        base_version: summary.version,
                        approve: true,
                      });
                  }}
                >
                  <Check />
                  Setujui catatan
                </button>
              )}
              {["md", "txt"].map((ext) => (
                <button
                  disabled={busy}
                  key={ext}
                  className="btn"
                  onClick={() => send("/export?format=" + ext, "GET")}
                >
                  <Download />
                  Ekspor {ext.toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
