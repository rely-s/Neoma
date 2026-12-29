"use client";
import Link from "next/link";
import { useState, useEffect } from "react";
import {
  House,
  Library,
  Mic,
  Orbit,
  ChartColumn,
  Settings,
  ListChecks,
  PanelLeft,
  Upload,
  ArrowUpRight,
  AudioLines,
} from "lucide-react";
import { Brand } from "./brand";
import { RecordDemo } from "./record";
import { Review, date, time } from "./review";
import type { Meeting } from "./contracts";
export function Preview({ meeting }: { meeting: Meeting }) {
  return <Review meeting={meeting} compact />;
}
const links = [
  ["home", "Beranda", House],
  ["meetings", "Rapat", Library],
  ["record", "Rekam", Mic],
  ["topics", "Topik", Orbit],
  ["insights", "Insight", ChartColumn],
  ["actions", "Tugas", ListChecks],
  ["settings", "Akun", Settings],
] as const;
const url = (m: Meeting) => "/app/meetings/" + m.id;
type Props = { items: Meeting[] };
export function Workspace({
  items,
  page,
  id,
}: Props & { page: string; id?: string }) {
  const [small, toggle] = useState(false);
  const m = items.find((x) => x.id === id);
  return (
    <div className={"shell " + (small ? "mini" : "")}>
      <aside>
        <Brand />
        <small>Demo</small>
        <button
          className="collapse"
          aria-label="Ubah lebar menu"
          aria-expanded={!small}
          onClick={() => toggle(!small)}
        >
          <PanelLeft />
        </button>
        <nav>
          {links.map(([k, l, I]) => (
            <Link
              key={k}
              aria-label={l}
              aria-current={k === page ? "page" : undefined}
              href={k === "home" ? "/app" : "/app/" + k}
            >
              <I />
              <span>{l}</span>
            </Link>
          ))}
        </nav>
      </aside>
      <main id="main">
        {m ? (
          <Review key={m.id} meeting={m} />
        ) : page === "record" ? (
          <RecordDemo />
        ) : page === "settings" ? (
          <Preferences />
        ) : page === "actions" ? (
          <Actions items={items} />
        ) : page === "topics" || page === "insights" ? (
          <Topics items={items} insights={page === "insights"} />
        ) : (
          <LibraryView items={items} home={page === "home"} />
        )}
      </main>
    </div>
  );
}
function LibraryView({ items, home }: Props & { home: boolean }) {
  const [q, search] = useState(""),
    [state, status] = useState(""),
    [day, filter] = useState("");
  const rows = home
    ? items.slice(0, 4)
    : items.filter(
        (m) =>
          m.title.toLowerCase().includes(q.trim().toLowerCase()) &&
          (!state || m.status === state) &&
          (!day ||
            date(m) ===
              new Date(day + "T12:00").toLocaleDateString("id-ID", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })),
      );
  return (
    <>
      <div className="row between flex-wrap">
        <h1>{home ? "Ruang rapat" : "Semua rapat"}</h1>
        <div className="row flex-wrap">
          <Link className="btn primary" href="/app/record">
            <Mic /> Rekam rapat
          </Link>
          <Link className="btn" href="/app/record#upload">
            <Upload /> Unggah audio
          </Link>
        </div>
      </div>
      {home ? (
        <>
          <div className="metrics">
            {[
              items.length,
              items.reduce((n, m) => n + m.duration_ms / 60000, 0),
              items.filter((m) => m.status === "ready").length,
            ].map((v, i) => (
              <div key={i}>
                <b>{v}</b>
                {["Rapat", "Menit", "Siap"][i]}
              </div>
            ))}
          </div>
          <div className="row between">
            <h2>Rapat terbaru</h2>
            <Link href="/app/meetings">
              Lihat semua <ArrowUpRight />
            </Link>
          </div>
        </>
      ) : (
        <div className="filters">
          <label>
            Cari judul
            <input
              type="search"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <label>
            Status
            <select value={state} onChange={(e) => status(e.target.value)}>
              <option value="">Semua</option>
              <option value="ready">Siap</option>
              <option value="partial">Sebagian</option>
            </select>
          </label>
          <label>
            Tanggal
            <input
              type="date"
              value={day}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
        </div>
      )}
      {rows.map((m) => (
        <Link key={m.id} className="meeting" href={url(m)}>
          <AudioLines />
          <strong>{m.title}</strong>
          <span>{date(m)}</span>
          <small>{time(m.duration_ms)}</small>
          <span>{m.status === "ready" ? "Siap" : "Sebagian"}</span>
          <ArrowUpRight />
        </Link>
      ))}
      {!rows.length && (
        <p role="status">Tidak ada rapat yang cocok. Ubah filter pencarian.</p>
      )}
      {home && (
        <Link className="feature" href="/app/topics">
          <Orbit /> Topik terbaru · {items[0].segments[0].topic}{" "}
          <ArrowUpRight />
        </Link>
      )}
    </>
  );
}
function Topics({ items, insights }: Props & { insights: boolean }) {
  const [since, filter] = useState(""),
    [topic, pick] = useState(""),
    [id, select] = useState(items[0].id);
  const rows = items.filter((m) =>
    insights ? m.status === "ready" && m.meeting_at >= since : m.id === id,
  );
  const names = Array.from(
    new Set(rows.flatMap((m) => m.segments.map((s) => s.topic))),
  ).filter((t) => !insights || t !== "Noise");
  const active = topic || names[0];
  return (
    <>
      <h1>{insights ? "Insight · Pratinjau P1" : "Peta topik"}</h1>
      {insights ? (
        <label>
          Rapat sejak (UTC)
          <input
            type="date"
            value={since}
            onChange={(e) => {
              filter(e.target.value);
              pick("");
            }}
          />
        </label>
      ) : (
        <label>
          Rapat
          <select
            value={id}
            onChange={(e) => {
              select(e.target.value);
              pick("");
            }}
          >
            {items.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {insights && rows.length < 3 ? (
        <p>
          {rows.length ? "Perlu minimal tiga rapat siap." : "Tidak ada rapat."}
        </p>
      ) : !insights && rows[0].status === "partial" ? (
        <p>Belum cukup data untuk menemukan topik.</p>
      ) : (
        <>
          {insights ? (
            <table>
              <caption>Frekuensi dari {rows.length} rapat unik · Demo</caption>
              <thead>
                <tr>
                  <th>Topik</th>
                  <th>Jumlah rapat</th>
                </tr>
              </thead>
              <tbody>
                {names.map((n) => {
                  const count = rows.filter((m) =>
                    m.segments.some((s) => s.topic === n),
                  ).length;
                  return (
                    <tr key={n}>
                      <td>
                        <button
                          aria-pressed={active === n}
                          onClick={() => pick(n)}
                        >
                          {n}
                        </button>
                      </td>
                      <td>
                        <span
                          className="bar"
                          style={{ width: (count / rows.length) * 75 + "%" }}
                        />
                        {count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <>
              <p>
                Diagram sintetis Demo · Posisi hanya ilustrasi, tanpa model.
                Noise berarti di luar kelompok.
              </p>
              <div className="row flex-wrap">
                {names.map((n) => (
                  <button
                    className="btn"
                    key={n}
                    aria-pressed={active === n}
                    onClick={() => pick(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <svg className="map" viewBox="0 0 340 145" aria-hidden>
                {names.map((n, i) => (
                  <g
                    key={n}
                    transform={
                      [
                        "translate(70 54)",
                        "translate(215 84)",
                        "translate(301 35)",
                      ][i]
                    }
                    opacity={active === n ? 1 : 0.5}
                  >
                    {(i === 2
                      ? [
                          [0, 0],
                          [16, 10],
                        ]
                      : [
                          [0, 0],
                          [18, -7],
                          [-15, 9],
                          [7, 14],
                          [-9, -14],
                          [25, 9],
                        ]
                    ).map(([x, y]) => (
                      <circle
                        key={x}
                        cx={x}
                        cy={y}
                        r={5}
                        fill={["#53654B", "#9A6416", "#68706A"][i]}
                      />
                    ))}
                    <text textAnchor="middle" y="38" fontSize="11">
                      {n}
                    </text>
                  </g>
                ))}
              </svg>
            </>
          )}
          <h2>Sumber · {active}</h2>
          {rows.map((m) =>
            m.segments
              .filter((s) => s.topic === active)
              .map((s) => (
                <Link
                  className="source"
                  href={url(m) + "#desk" + s.segment_id}
                  key={s.segment_id}
                >
                  {m.title} · {time(s.start_ms)}
                  <br />
                  {s.text}
                </Link>
              )),
          )}
        </>
      )}
    </>
  );
}
function Actions({ items }: Props) {
  return (
    <>
      <h1>Tugas · Pratinjau P1</h1>
      <p>
        Status sementara, diatur ulang saat keluar halaman. Penanggung jawab dan
        tenggat belum ditetapkan.
      </p>
      {items
        .filter((m) => m.segments[1])
        .map((m) => (
          <div className="row between flex-wrap source" key={m.id}>
            <Link href={url(m) + "#desk" + m.segments[1].segment_id}>
              {m.segments[1].text}
            </Link>
            <select aria-label={"Status " + m.title}>
              {["Baru", "Dikerjakan", "Selesai", "Diabaikan"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        ))}
    </>
  );
}
function Preferences() {
  const [prompt, offer] = useState<
    (Event & { prompt: () => Promise<void> }) | null
  >(null);
  useEffect(() => {
    const capture = (e: Event) => {
      e.preventDefault();
      offer(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", capture);
    return () => window.removeEventListener("beforeinstallprompt", capture);
  }, []);
  return (
    <>
      <h1>Pengaturan</h1>
      <h2>Tampilan</h2>
      <p>Bahasa Indonesia · Tema terang. Pilihan tema lain belum tersedia.</p>
      <h2>Privasi dan penyimpanan</h2>
      <p>
        Pratinjau retensi server 90 hari. Demo tanpa penyimpanan server atau
        penyedia AI eksternal.
      </p>
      <Link href="/privacy">Baca draf privasi</Link>
      <h2>Pasang Neoma</h2>
      <p>
        Jika tersedia, pilih Pasang aplikasi di menu browser atau Bagikan →
        Tambah ke Layar Utama di Safari iOS. Anda juga bisa tetap memakai
        browser.
      </p>
      {prompt && (
        <button
          className="btn"
          onClick={() => {
            prompt.prompt();
            offer(null);
          }}
        >
          Pasang
        </button>
      )}
      <div className="row">
        <Link href="/app/topics">Topik</Link>
        <Link href="/app/actions">Tugas</Link>
      </div>
    </>
  );
}
