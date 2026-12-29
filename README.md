# Neoma — Project Blueprint
**Version:** 1.0 | **Status:** pilot lokal Fase 4 | **Tanggal:** 29 Desember 2026

Neoma adalah AI Meeting Intelligence Platform independen (tidak terkait Terai). PWA responsif satu codebase; bukan aplikasi mobile native. Tagline: *Intelligence within conversations.*

![Halaman utama Neoma versi desktop](apps/web/screens/landing-1440.png)

## Fase 4 · pilot lokal

Pilot satu akun berjalan terpisah dari Demo. Gunakan perangkat pribadi dan audio sintetis. Ini pengujian pengembangan di loopback Windows, belum untuk rapat sensitif atau akses jaringan. Gunakan Python 3.13, uv, Node 24 dan npm 11. Jalankan dua terminal PowerShell dari root proyek.

### Topik rapat

Siapkan model lokal sekali sesuai [panduan ML](ml/README.md) sebelum menganalisis. Pada komputer pengembangan saat ini bobot telah diunduh. Mulai ulang API lama untuk menjalankan migrasi 003_topics jika diperlukan. Masuk ke [pilot](http://127.0.0.1:3011/app/record), buka transkrip yang sudah selesai lalu pilih **Lihat topik rapat**. Untuk 15 potongan bermakna atau lebih, pilih **Temukan topik** dan konfirmasikan izin. Gunakan pilihan kelompok untuk menyaring sumber dan memperbesar proyeksi. Klik kutipan untuk kembali ke transkrip. Rekaman singkat menampilkan jumlah potongan yang tersedia. Analisis topik tidak memerlukan Gemini.

Perintah verifikasi tambahan dari apps/web adalah `node pilot-check.mjs --topics`. Jalankan terpisah dari `node pilot-check.mjs` karena keduanya menggunakan infrastruktur sementara yang sama. Dari services/pilot gunakan `uv run --locked python -m unittest test_topics test_notes`. [Laporan sintetis](ml/synthetic_metrics.json) mencatat hasil deskriptif E00 sampai E03 dan data reproduksi. Hasil ini tidak mengukur performa pada rapat pengguna.

### Catatan rapat dan peninjauan

Setelah masuk, buka rekaman dengan transkrip berisi ucapan. Di bawah transkrip pilih **Buat sorotan lokal**. Mode ini mengambil hingga lima kutipan yang tersebar sepanjang rapat dan tidak menyimpulkan keputusan atau tugas. Tekan **Sunting** untuk mengubah jenis, teks, status keputusan, penanggung jawab, tenggat dan sumber. Setiap butir membutuhkan satu sampai dua puluh sumber dari revisi yang sama. Klik waktu untuk melihat transkrip asli. Simpan draf sebelum menyetujui. Perubahan setelah persetujuan membuka kembali draf. Ekspor MD atau TXT memuat label tinjauan, kutipan dan waktu. Lindungi hasil ekspor seperti transkrip.

**Gemini opsional.** Tanpa konfigurasi tidak ada permintaan keluar. Untuk uji sintetis yang diizinkan, sediakan GEMINI_MODEL dan GEMINI_API_KEY hanya di lingkungan proses API. GEMINI_REAL_DATA_ALLOWED secara bawaan false. Hanya pengelola yang sudah memeriksa region, paket, biaya, retensi, penggunaan data, izin dan kontrak penyedia boleh mengaktifkan gerbang ini dengan nilai true. Ulangi peninjauan saat pengaturan berubah. Jangan masukkan kunci ke chat, kode, argumen perintah atau variabel NEXT_PUBLIC. Restart API setelah perubahan. Di halaman pilih **Ringkas dengan Gemini**, pilih kutipan yang aman dan konfirmasikan izin peserta secara terpisah. Hanya teks terpilih dan nomor sementara masuk ke penyedia. Maksimal 200 kutipan dan empat permintaan per pembuatan. Jangan pilih data sensitif. Pembatalan mencegah penyimpanan hasil berikutnya dan tidak menarik kembali materi yang telah terkirim. Verifikasi sumber tetap perlu dilakukan manusia.

Satu set catatan per revisi. Pilih mode sejak awal karena catatan yang berhasil dibuat hanya dapat disunting, tidak ditimpa otomatis. Jika permintaan gagal, pilih ulang kutipan atau buat sorotan lokal. Ringkasan terputus ditandai gagal saat API dimulai ulang dan tidak dikirim ulang tanpa tindakan pengguna. Skema pilot memakai migrasi 002_notes. Lihat [adapter](services/pilot/notes.py), [layanan](services/pilot/summary_service.py) dan [UI](apps/web/features/capture/notes.tsx). Jalankan `uv run --locked python -m unittest test_notes -v` dari services/pilot untuk tes tanpa API eksternal.

### Transkripsi lokal

Pasang PostgreSQL 18 dengan `initdb` dan `pg_ctl` di PATH. Server membuat cluster privat terpisah pada 127.0.0.1 port 55434 di `~/.neoma-local-pilot/postgres`. Jangan bagikan direktori pilot, termasuk pg.password. Hentikan API lama dengan Ctrl+C setelah pekerjaan aktif selesai sebelum menjalankan versi baru. Sandi pilot lama tetap berlaku. Muat ulang halaman dan masuk kembali.

- Jalankan model.py sekali untuk mengunduh model publik Systran/faster-whisper-base pada revisi yang dipatok di [model.py](services/pilot/model.py). Worker hanya membaca model lokal. Tidak ada unggahan audio ke luar komputer.
- Setelah persetujuan versi pilot-2 dan unggahan terverifikasi, [antrean PostgreSQL](services/pilot/jobs.py) menjalankan satu proses Faster Whisper CPU int8. Audio diubah menjadi mono 16 kHz. Pengenalan bahasa otomatis dan VAD aktif. Proses dibatasi 30 menit per pekerjaan. Pembatalan mencegah publikasi hasil, komputasi yang sudah berjalan bisa tetap berlangsung.
- Untuk rekaman versi sebelumnya, pilih **Transkripsikan dengan izin** hanya setelah peserta menyetujui pemrosesan baru. Audio lama tidak diantrekan saat migrasi. Transkrip tampil pada draf atau Arsip server lokal. Hasil berupa draf dengan rentang waktu dan pencarian. Periksa ulang terhadap audio asli.
- Gunakan Ctrl+C untuk menutup API dengan benar. Bila API terhenti paksa dan PostgreSQL pilot masih berjalan, pastikan tidak ada API aktif, lalu periksa `pg_ctl -D "$HOME/.neoma-local-pilot/postgres" status`. Hanya untuk cluster pilot yang tertinggal, jalankan `pg_ctl -D "$HOME/.neoma-local-pilot/postgres" -m fast -w stop` sebelum memulai ulang.

### Terminal API

```powershell
Set-Location services/pilot
uv sync --locked
uv run --locked python model.py
uv run --locked python main.py
```

Pada penggunaan pertama, buat sandi unik minimal 14 karakter ASCII langsung di terminal interaktif. Input disembunyikan. Jangan simpan sandi di repo atau chat. API memakai 127.0.0.1 port 8011. Jangan bagikan port ini.

### Terminal web

```powershell
Set-Location apps/web
npm.cmd ci
$env:APP_MODE = 'pilot'
npm.cmd run pilot
```

Buka [perekam](http://127.0.0.1:3011/app/record). Gunakan alamat tersebut persis karena origin dibatasi. Masuk dengan sandi yang dibuat di terminal. Jalankan satu tab. Sebelum menggunakan mikrofon, pastikan semua peserta diberi tahu dan setuju. Chrome atau Edge dengan Web Locks diperlukan untuk alur yang sudah diuji.

- **Sesi.** Satu akun per direktori pengguna OS. GET /api/v1/me menggunakan HTTP Basic hanya sebagai bootstrap loopback, lalu token EdDSA 15 menit di memori untuk operasi ruang kerja. Maksimal lima percobaan masuk per menit. Restart API membatalkan token. Tidak ada pemulihan sandi atau refresh token otomatis. Keluar menghapus draf browser setelah konfirmasi, token lama kedaluwarsa di server.
- **Rekaman.** Tetap di halaman aktif. Rekaman berakhir saat sesi habis. Setelah gangguan, masuk kembali untuk mengekspor bagian yang sempat tersimpan. Fragmen belum tentu dapat diputar. Draf Dexie tidak terenkripsi di perangkat. Ekspor cadangan sebelum keluar. Cache Storage hanya berisi halaman offline generik. Masuk dan pemulihan setelah reload membutuhkan koneksi kembali.
- **Unggah.** MP3, M4A, WAV, WebM, OGG hingga 100 MiB dan 120 menit, jika metadata terbaca oleh browser. Pilihan berkas masuk ke IndexedDB dahulu. Hanya tombol unggah yang memulai transfer. Setelah permintaan pengguna, saat terputus, tetap di halaman untuk mencoba kembali saat online atau tekan lanjut unggahan. Server mencocokkan offset dan ukuran lalu mendekode satu aliran audio via PyAV/FFmpeg dengan batas waktu 45 detik. Berkas panjang dapat ditolak saat batas waktu tercapai. Salinan lokal tetap tersedia.
- **Penyimpanan.** Folder pengguna `~/.neoma-local-pilot` menyimpan verifier sandi dan direktori ruang kerja. Persetujuan, metadata, audio lengkap maupun sebagian dan hasil verifikasi disimpan sampai dihapus pemilik. Transkrip, metadata model dan pekerjaan tersimpan di PostgreSQL lokal. Tidak ada pembersihan otomatis, penghapusan server dari UI, atau bucket cloud. Catatan serta sumbernya disimpan di PostgreSQL. Gemini nonaktif secara bawaan. Hapus lokal hanya memengaruhi browser. Untuk penarikan izin, hentikan pilot dan minta pemilik perangkat menghapus salinan terkait termasuk ekspor. Jangan gunakan di perangkat bersama.
- **Kontrak sementara.** [FastAPI](services/pilot/main.py) memberikan sesi TUS langsung pada POST uploads dengan URL lokal terbatas dan HEAD/PATCH 1 MiB. Ini subset TUS untuk pilot. Complete menghasilkan tanda terima lokal dan menjadwalkan transkripsi sesuai versi izin. ID draf dipakai untuk idempotensi. JWT dan penyimpanan file satu akun hanya untuk pilot. Kontrak produksi tetap mengikuti API_SPECIFICATION. [Perekam](apps/web/features/capture) dan Demo terpisah. Build produksi menutup keduanya.

### Verifikasi pilot

Jalankan web pilot di 3011 dengan port uji 8012 dan 55435 kosong. Dari apps/web, jalankan `node pilot-check.mjs` dengan Edge terpasang. Skrip membuat akun dan direktori sementara sendiri, perangkat mikrofon sintetis serta WAV hening dan suara sintetis Windows. Tidak ada data uji dari pengguna. Jalankan `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`, `node production-check.mjs pilot` dan `node production-check.mjs demo`. Dari services/pilot jalankan `uv lock --check` dan `uvx ruff check .` dan `uv run --locked python queue_check.py` (port uji 55436). Uji regresi Demo dijelaskan di bawah.

## Menjalankan frontend Fase 0

Dari root, gunakan PowerShell dengan Node 24 dan npm 11. Tidak perlu layanan eksternal untuk menjalankan demo setelah instalasi.

```powershell
Set-Location apps/web
npm.cmd ci
$env:APP_MODE = 'demo'
npm.cmd run dev -- --hostname 127.0.0.1
```

Buka http://127.0.0.1:3000 lalu pilih Lihat demo. Alternatif konfigurasi ada di [apps/web/.env.example](apps/web/.env.example). Hanya server pengembangan dengan APP_MODE=demo memuat fixture. Tanpa flag, akses ruang kerja dinonaktifkan. Build produksi tidak menawarkan sesi demo. Jangan gunakan data nyata.

Di terminal kedua jalankan perintah berikut. Uji browser membutuhkan Microsoft Edge lokal dan server demo di port 3000.

```powershell
Set-Location apps/web
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
node production-check.mjs
```

- [App Router dan token](apps/web/app), [fitur UI dan kontrak sementara](apps/web/features), [repo sintetis](apps/web/features/demo/data.ts), [manifest dan ikon](apps/web/public), [Serwist](apps/web/worker.js). Skrip predev dan prebuild menghasilkan public/sw.js. Hanya offline.html masuk Cache Storage. Lisensi font tersedia di public.
- [Playwright dan axe](apps/web/check.mjs) menjalankan R02/T02 simulasi, R03/T04 kontrol waktu, R06–07/T15 fokus kutipan, R09 filter, R10 fallback offline dan batas cache, T22–23 reflow dan keyboard. Lihat [tangkapan layar](apps/web/screens). Uji ini tidak memverifikasi pipeline, akurasi, ketahanan penyimpanan atau isolasi tenant.
- Draf simulasi hanya menyimpan durasi terakhir di sessionStorage. Pemilih berkas memeriksa ekstensi dan ukuran lokal. Tinjauan dan tugas diatur ulang ketika komponen dilepas. Peta topik menggunakan tata letak ilustratif. Tidak ada audio, akun, pengiriman, sinkronisasi, atau inferensi nyata.
- Pilot lokal Fase 4 tersedia di atas. Validasi perangkat fisik masih diperlukan. Ganti antarmuka sementara dengan tipe OpenAPI saat tersedia. Rencana infrastruktur di bawah adalah acuan masa depan.

## Tujuan
Merekam/mengunggah audio, mentranskripsi, menghasilkan ringkasan berbukti, menemukan kelompok topik dan pola lintas rapat dengan ML unsupervised yang benar-benar berjalan. Hasil AI merupakan draf pendukung keputusan, bukan keputusan otomatis.

## Mulai di sini
1. Baca [AGENTS](AGENTS.md), [PRD](PRD.md), [ROADMAP](ROADMAP.md).
2. Untuk UI, baca [DESIGN](DESIGN.md), [DESIGN_SYSTEM](DESIGN_SYSTEM.md), [USER_FLOW](USER_FLOW.md), jalankan [INITIAL_PROMPT](INITIAL_PROMPT.md).
3. Untuk backend, baca [ARCHITECTURE](ARCHITECTURE.md), [DATABASE_SCHEMA](DATABASE_SCHEMA.md), [API_SPECIFICATION](API_SPECIFICATION.md), [PRIVACY_SECURITY](PRIVACY_SECURITY.md).
4. Untuk capture: [PWA_SPECIFICATION](PWA_SPECIFICATION.md), [OFFLINE_STRATEGY](OFFLINE_STRATEGY.md).
5. Untuk ML: [AI_PIPELINE](AI_PIPELINE.md), [UNSUPERVISED_LEARNING](UNSUPERVISED_LEARNING.md), [DATASET_STRATEGY](DATASET_STRATEGY.md), [ML_EXPERIMENTS](ML_EXPERIMENTS.md), [EVALUATION](EVALUATION.md).
6. Validasi: [TESTING](TESTING.md), [BUSINESS_MODEL](BUSINESS_MODEL.md), [REFERENCES](REFERENCES.md).

## Prinsip scope
P0 = instalasi PWA, foreground capture/offline draft + upload, library, ASR, evidence-linked summary dan topic clustering aktual, consent, autentikasi, delete. P1 = recurring issues lintas rapat, topic evolution, action tracking, diarization opt-in. P2 = graph, RAG, agenda planner, tim lanjutan, billing. P1 menjadi pembeda pilot setelah P0 stabil. Tidak ada live meeting bot, native app, identifikasi biometrik, atau analisis emosi/kinerja personal.

## Rencana struktur repo
```
neoma/
  apps/web/                 # Next.js App Router, TypeScript
  services/api/             # FastAPI, SQLAlchemy, Alembic
  services/worker/          # Celery + pipeline Python
  ml/                       # notebooks, scripts, configs, experiments
  packages/contracts/       # generated types dari OpenAPI
  infra/                    # Docker Compose, redis, reverse proxy
  tests/                    # e2e, integration, ML fixtures
  docs/                     # dokumen blueprint (pindahkan dari kit)
  AGENTS.md
  README.md
  .env.example
```
Simpan AGENTS.md di root repository. Dokumen kit dapat ditempatkan di docs/; path dalam AGENTS dan prompt menerima kedua lokasi. Jangan commit audio, transcript, model artefak besar, token atau file .env.

## Target setup setelah fase implementasi
Node LTS yang kompatibel dengan Next.js, Python 3.11 (verifikasi dukungan paket), FFmpeg, Docker Compose/Postgres+pgvector, Redis. Gunakan lockfile JS dan Python; pin model revision. Perintah target (agent harus membuat skrip, bukan menganggap telah tersedia):
- `docker compose up -d db redis`
- `pnpm install && pnpm --filter web dev`
- `uv sync --locked` pada workspace Python, `alembic upgrade head`
- `uv run uvicorn neoma_api.main:app --reload`
- `uv run celery -A neoma_worker.app worker --concurrency=1`
- `pnpm test`, `pnpm test:e2e`, `uv run pytest`
Gunakan fixture sintetis yang dilabeli Demo dan provider adapter palsu di mode UI. Gunakan managed Supabase opsional untuk Auth, DB, storage; jangan mengirim rapat riil ke Gemini sebelum privacy gate.

## Status dan batasan
Frontend Demo dan pilot lokal tersedia di apps/web. Adapter pilot ada di services/pilot. Model pralatih tersedia setelah instalasi terpisah. Hanya eksperimen sintetis terbatas yang sudah dijalankan untuk topik. Angka parameter, target biaya, dan metrik adalah hipotesis awal. Nama/domain/merek belum diverifikasi. Bahasa produk MVP: Indonesia, dukungan konten campuran ID/EN; UI Inggris opsional via i18n. Zona waktu UI mengikuti pengguna; database UTC. Semua klaim performa harus dibuktikan.
