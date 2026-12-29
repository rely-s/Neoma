import type { Meeting, Repository } from "../contracts";
const rows = [
  [
    "Perencanaan sprint produk",
    24,
    42,
    "Peluncuran",
    "Uji beta dimulai hari Senin dengan 20 pengguna.",
    "Riset pengguna",
    "Kirim panduan wawancara ke tim riset sebelum Jumat.",
  ],
  [
    "Evaluasi uji kegunaan",
    21,
    36,
    "Riset pengguna",
    "Sesi kedua akan berfokus pada navigasi seluler.",
    "Desain",
    "Sederhanakan menu utama menjadi lima pilihan.",
  ],
  [
    "Sinkronisasi tim desain",
    18,
    28,
    "Desain",
    "Gunakan satu kolom untuk formulir pendaftaran.",
    "Peluncuran",
    "Siapkan aset peluncuran versi seluler.",
  ],
  [
    "Strategi rilis beta",
    15,
    51,
    "Peluncuran",
    "Batasi akses beta pada peserta undangan.",
    "Riset pengguna",
    "Susun survei setelah sesi pertama.",
  ],
  [
    "Catatan singkat tim",
    10,
    4,
    "Lainnya",
    "Jadwal pertemuan berikutnya belum ditentukan.",
    "",
    "",
  ],
] as const;
const uuid = (i: number) =>
  "aea040ce-7b30-4000-8000-" + String(i).padStart(12, "0");
export const workspace = uuid(0);
const items: Meeting[] = rows.map(([title, d, m, a, x, b, y], i) => ({
  id: uuid(i + 1),
  title,
  meeting_at: new Date(Date.UTC(2026, 11, d, 3)).toISOString(),
  duration_ms: m * 60000,
  status: b ? "ready" : "partial",
  segments: [
    { segment_id: uuid(10 + i * 3), start_ms: 42000, text: x, topic: a },
    ...(b
      ? [
          { segment_id: uuid(11 + i * 3), start_ms: 312000, text: y, topic: b },
          {
            segment_id: uuid(12 + i * 3),
            start_ms: 604000,
            text: [
              "Ruang diskusi masih tersedia sampai siang.",
              "Suara dari koridor terdengar di ruangan.",
              "Kita istirahat sepuluh menit lagi.",
              "Tautan kalender sudah diperbarui.",
            ][i],
            topic: "Noise",
          },
        ]
      : []),
  ],
}));
export const repo: Repository = {
  async list(id, { query = "", status, from, to }) {
    if (id !== workspace) throw Error();
    return {
      items: items.filter(
        (m) =>
          m.title.toLowerCase().includes(query.toLowerCase()) &&
          (!status || status === m.status) &&
          (!from || m.meeting_at >= from) &&
          (!to || m.meeting_at <= to),
      ),
      next_cursor: null,
    };
  },
};
