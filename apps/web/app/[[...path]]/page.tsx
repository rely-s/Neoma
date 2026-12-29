import { notFound } from "next/navigation";
import Link from "next/link";
import {
  ArrowUpRight,
  ArrowRight,
  AudioLines,
  NotebookPen,
  Orbit,
  ShieldCheck,
  Play,
} from "lucide-react";
import { Brand } from "../../features/brand";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const parts = (await params).path || [],
    path = parts.join("/");
  const demo =
    process.env.NODE_ENV === "development" && process.env.APP_MODE === "demo";
  const nav = (
    <header className="wrap row between">
      <Brand />
      {!path && (
        <nav className="row">
          <a href="#cara">Cara kerja</a>
          <Link href="/privacy">Privasi</Link>
        </nav>
      )}
      <Link className="btn dark" href={path ? "/" : "/login"}>
        {path ? "Beranda" : "Masuk"} <ArrowUpRight />
      </Link>
    </header>
  );
  if (
    process.env.APP_MODE === "pilot" &&
    process.env.NODE_ENV === "development" &&
    ["login", "app", "app/record"].includes(path)
  ) {
    const { default: Pilot } = await import("../../features/capture/pilot");
    return (
      <>
        <header className="wrap row between">
          <Brand />
          <small>Pilot lokal</small>
        </header>
        <Pilot />
      </>
    );
  }
  if (
    path === "privacy" ||
    path === "login" ||
    (path.startsWith("app") && !demo)
  )
    return (
      <>
        {nav}
        <main id="main" className="prose">
          {path === "privacy" ? (
            <>
              <small>Draf pemberitahuan privasi</small>
              <h1>Privasi percakapan</h1>
              <p>
                Mintalah izin semua peserta sebelum merekam atau mengunggah.
                Jelaskan tujuan transkripsi, ringkasan, dan pengelompokan topik.
                Jika ada yang menolak, jangan mulai.
              </p>
              <p>
                Demo hanya memakai contoh sintetis. Mikrofon tidak aktif dan
                berkas tidak dikirim. Draf simulasi hanya menyimpan durasi di
                tab ini. Tutup tab untuk menghapusnya.
              </p>
              <p>
                Pada pilot lokal, draf tersimpan di browser. Salinan yang
                diunggah secara manual tetap berada pada komputer ini hingga
                dihapus pemilik. Transkripsi dilakukan di komputer ini. Sorotan
                lokal mengambil kutipan asli. Ringkasan Gemini hanya memproses
                teks yang dipilih dengan persetujuan terpisah. Dalam rancangan
                layanan, draf audio lokal dapat diakses di perangkat yang tidak
                terkunci. Pemrosesan server memerlukan unggahan. Pengiriman teks
                ke penyedia eksternal seperti Gemini memerlukan persetujuan
                terpisah dan secara bawaan dinonaktifkan. Hubungi pemilik ruang
                untuk penarikan izin dan penghapusan.
              </p>
            </>
          ) : (
            <>
              <h1>Masuk ke neoma.</h1>
              <p>Autentikasi belum tersedia. Jangan masukkan data pribadi.</p>
              {demo ? (
                <Link className="btn primary" href="/app">
                  Masuk ke Demo <ArrowRight />
                </Link>
              ) : (
                <p>Demo hanya tersedia dalam mode pengembangan lokal.</p>
              )}
              <Link href="/privacy">Baca pemberitahuan privasi</Link>
            </>
          )}
        </main>
      </>
    );
  if (
    path &&
    !/^app(\/(record|meetings(\/[^/]+)?|topics|insights|actions|settings))?$/.test(
      path,
    )
  )
    notFound();
  let content;
  if (demo) {
    const { repo, workspace } = await import("../../features/demo/data");
    const { items } = await repo.list(workspace, {});
    const { Workspace, Preview } = await import("../../features/workspace");
    if (parts[2] && !items.some((m) => m.id === parts[2])) notFound();
    if (path)
      return (
        <Workspace items={items} page={parts[1] || "home"} id={parts[2]} />
      );
    content = <Preview meeting={items[0]} />;
  }
  return (
    <>
      {nav}
      <main id="main" className="wrap">
        <div className="hero">
          <div>
            <div className="eyebrow">
              <AudioLines /> Inteligensi rapat
            </div>
            <h1>
              Percakapan
              <br />
              menjadi
              <br />
              <em>pengetahuan.</em>
            </h1>
            <p>
              Dari audio rapat ke transkrip, keputusan, dan topik yang bisa
              ditelusuri hingga ke sumbernya.
            </p>
            <div className="row">
              <Link className="btn primary" href="/login">
                Mulai <ArrowRight />
              </Link>
              {demo && (
                <Link className="btn" href="/app">
                  <Play /> Lihat demo
                </Link>
              )}
            </div>
          </div>
          <div className="scene">
            <svg aria-hidden viewBox="0 0 600 560" preserveAspectRatio="none">
              <circle cx="485" cy="115" r="104" fill="#FFC176" />
              {Array.from({ length: 38 }, (_, i) => (
                <path
                  key={i}
                  fill="none"
                  stroke="#55594F"
                  strokeWidth=".85"
                  d={`M-20 ${115 + i * 8} C140 ${-210 + i * 13} 325 ${850 - i * 6} 620 ${346 + i * 6}`}
                />
              ))}
            </svg>
            {content || <Brand />}
          </div>
        </div>
        <section id="cara">
          <h2>Cara kerja</h2>
          <div className="steps">
            {[AudioLines, NotebookPen, Orbit].map((Icon, i) => (
              <article key={i}>
                <div className="row">
                  <Icon />
                  <small>0{i + 1}</small>
                </div>
                <h3>
                  {["Rekam percakapan", "Tinjau keputusan", "Temukan topik"][i]}
                </h3>
                <p>
                  {
                    [
                      "Minta izin peserta, lalu rekam atau unggah audio rapat.",
                      "Cocokkan ringkasan dan tugas dengan kutipan bertanda waktu.",
                      "Telusuri ide yang berkaitan lewat kelompok topik.",
                    ][i]
                  }
                </p>
              </article>
            ))}
          </div>
        </section>
        <footer>
          <Link href="/privacy">
            <ShieldCheck /> Persetujuan peserta dan privasi <ArrowUpRight />
          </Link>
        </footer>
      </main>
    </>
  );
}
