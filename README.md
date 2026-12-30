# Neoma — Project Blueprint
**Version:** 1.0 | **Status:** evaluasi lokal Fase 7 | **Tanggal:** 30 Desember 2026

Neoma adalah AI Meeting Intelligence Platform independen (tidak terkait Terai). PWA responsif satu codebase; bukan aplikasi mobile native. Tagline: *Intelligence within conversations.*

![Halaman utama Neoma versi desktop](apps/web/screens/landing-1440.png)

## Fase 7 — Evaluasi lokal

**Analisis lintas rapat.** [Hasil MiniLM](ml/pilot_issue_metrics.json) mencakup 20 kutipan sintetis dalam empat rapat. Dari 150 pasangan lintas rapat, 11 pasangan diberi label masalah yang sama dalam [naskah uji](services/pilot/evaluate_issues.py). Pada ambang 0,75 dengan complete linkage, sistem menemukan 7 pasangan benar, tanpa pasangan keliru, dan melewatkan 4 pasangan. Presisi 100%, recall 63,6% dan F1 77,8% hanya berlaku untuk contoh ini. Tiga pasangan terlewat karena filter awal melewatkan ungkapan seperti “tidak berfungsi”. Satu pasangan tentang reservasi ruang lolos filter tetapi tidak tergabung. Penilaian dilakukan sebelum penggabungan manual.

**Transkripsi.** [Empat naskah](services/pilot/evaluate_pilot.py) menggunakan satu suara sintetis eSpeak Indonesia. Dua naskah memuat istilah Inggris. Setiap audio diuji dalam kondisi jernih dan dengan derau putih 15 dB. Otomatis dan Indonesia mendapat audio yang sama. WER menghitung sisipan, penghapusan dan penggantian per kata referensi. CER memakai karakter tanpa spasi. Keduanya mengabaikan kapitalisasi dan tanda baca. Laporan juga memuat median WER per klip, versi model dan waktu proses termasuk pemuatan model. Waktu dipengaruhi beban komputer. Tidak ada panggilan API berbayar.

[Hasil Whisper Small](ml/pilot_asr_metrics.json) untuk dua klip per kondisi. WER lebih rendah berarti lebih sedikit kesalahan. Sisipan kata dapat membuat WER melebihi 100%.

| Kondisi | WER Otomatis | WER Indonesia |
|---|---:|---:|
| Indonesia jernih | 92,86% | 25,00% |
| Indonesia berderau | 75,00% | 35,71% |
| Campuran jernih | 88,46% | 38,46% |
| Campuran berderau | 119,23% | 50,00% |

Untuk 60,128 detik audio, Otomatis membutuhkan 520,319 detik dan Indonesia 99,892 detik pada CPU satu utas dengan int8. Pengujian lain berjalan bersamaan. Gunakan hasil ini sebagai acuan lokal saja.

Jalankan dari root di PowerShell setelah lingkungan pilot, lingkungan ML, model Small, MiniLM dan cache uv untuk espeakng-loader tersedia. Pengujian menulis ulang laporan di ml dan menghapus audio sementara setelah selesai.

```powershell
Push-Location services/pilot
$env:UV_CACHE_DIR=(Resolve-Path ../../ml/.cache).Path
uv run --offline --locked --with espeakng-loader==0.2.4 python evaluate_pilot.py
.venv/Scripts/python.exe evaluate_issues.py
Pop-Location
```

**Sebelum rilis.** Uji dengan penutur yang memberikan izin, termasuk percakapan alami dan campuran bahasa. Bandingkan transkrip dengan referensi yang diperiksa manusia dan tinjau pasangan masalah secara independen. Uji di Android dan iOS fisik dengan alur rekam, berhenti, simpan, putar ulang, transkrip, lalu periksa kutipan. Ulangi saat koneksi terputus dan kembali. Hasil sintetis dan emulasi layar belum cukup untuk menyatakan pilot siap dirilis.

## Bahasa transkrip dan penggabungan masalah

Pilih **Rekam** lalu **Rekam rapat**. Setelah menekan **Berhenti**, detail rapat terbuka. Tunggu konfirmasi penyimpanan, pilih bahasa lalu tekan **Transkrip**. Buka rekaman sebelumnya dari **Rapat**. Judul berdasarkan waktu rekaman.

Di desktop, transkrip tampil di sebelah ringkasan atau topik. Di layar sempit, pilih **Ringkasan**, **Transkrip** atau **Topik**. Tekan waktu sumber untuk membuka kutipan. Pemutar menampilkan gelombang saat audio berhasil didekode. Pratinjau memakai audio perangkat saat membuka rapat. Audio khusus server dimuat saat menekan Putar. Untuk membatasi memori, klip di atas 10 menit atau 20 MB dan format yang gagal didekode memakai garis progres.

Menu samping desktop berubah menjadi navigasi bawah di ponsel. **Insight** memuat perbandingan masalah lintas rapat serta akses ke **Topik** dan **Tugas**. Setelah menyetujui catatan dari minimal tiga rapat, pilih **Insight**, buka **Masalah berulang lintas rapat** lalu tekan **Analisis lintas rapat**. **Akun** memuat pengaturan penyimpanan dan tombol keluar. Perpindahan tampilan dalam pilot berlangsung di halaman yang sama. Setelah memuat ulang, masuk kembali lalu buka **Rapat**.

Dari services/pilot, mulai ulang API setelah pembaruan untuk menerapkan migrasi 007 dan 008. Di **Rapat**, pilih **Bahasa** sebelum **Transkrip**. Pilih **Indonesia** untuk rapat berbahasa Indonesia, **Inggris** untuk bahasa Inggris atau biarkan **Otomatis** untuk deteksi Whisper. Pilihan tersimpan dalam antrean dan tetap dipakai saat mencoba ulang. Transkrip lama tidak ditimpa.

Untuk memasang model tambahan di komputer baru, jalankan `uv run --locked python small_model.py` dari services/pilot. Unduhan sekitar 486 MB disimpan di ml/.cache dan diperiksa terhadap revisi dan checksum tetap. Whisper Small dipakai untuk transkripsi baru jika tersedia. Tanpa instalasi tambahan, pilot tetap menggunakan Base. Small memerlukan lebih banyak sumber daya. Audio tidak dikirim ke penyedia model.

Pada **Masalah berulang lintas rapat**, baca kutipan dan centang dua atau lebih kandidat yang memang membahas masalah yang sama. Klik **Gabungkan**. Pengelompokan manual mempertahankan semua kutipan dan menghitung rapat unik. Status gabungan dimulai dari **Belum ditentukan**. Pilih **Pisahkan gabungan** untuk mengembalikan status masing-masing. Analisis ulang hanya memulihkan gabungan jika semua kelompok bukti asal tetap sama. Penghapusan salah satu rapat sumber membatalkan gabungan terkait.

### Pemeriksaan sintetis

Dari services/pilot jalankan `uv run --locked --with espeakng-loader==0.2.4 python benchmark_id.py` dengan kedua model tersedia. Satu sampel eSpeak berbahasa Indonesia (32 kata) menghasilkan WER 100% untuk Base otomatis (tidak ada teks), 59,4% untuk Small otomatis dan 25% untuk Small dengan bahasa Indonesia dipilih. Uji ini membandingkan konfigurasi, termasuk beam 3 pada Base dan beam 5 pada Small. Angka ini tidak mengukur kinerja di rapat sungguhan. Gunakan `node pilot-check.mjs --issues --merge-only` dari apps/web untuk menguji penggabungan dan pemisahan dengan akun sementara.

## Rekam, simpan, lalu pilih Transkrip

Mulai ulang API dengan `uv run --locked python main.py` dari services/pilot untuk menerapkan migrasi 004 sampai 006, lalu muat ulang halaman rekaman di port 3011. Jangan menutup halaman saat merekam.

1. Pilih **Rekam rapat**, atur masa simpan dan pastikan peserta menyetujui penyimpanan dan transkripsi lokal bila diminta.
2. Pilih **Berhenti**. Audio disimpan di browser lalu dikirim otomatis ke server lokal. Jika offline, tetap di halaman atau masuk kembali saat tersambung. Jika gagal, pilih **Coba simpan lagi** atau **Lanjut unggahan**. Berkas impor tetap memerlukan unggahan manual.
3. Di **Rapat**, pilih **Putar** untuk mendengarkan salinan perangkat. Jika pemutar browser gagal, Neoma mencoba salinan WAV sementara dari server lokal setelah memeriksa akses. Rekaman asli tidak berubah. Di arsip server, buka rapat lalu pilih **Putar**. Setelah selesai, klik **Putar ulang**. **Opsi lainnya** berisi detail penyimpanan, ekspor dan penghapusan. Tunggu konfirmasi penyimpanan kedua salinan.
4. Pilih **Transkrip** untuk memulai Faster Whisper. Rekaman lama tanpa izin versi baru meminta konfirmasi. Hasil yang sudah ada tetap dapat dibuka. Catatan dan analisis topik muncul di bawah transkrip jika ada ucapan.

## Fase 6 - Tugas dan tren

- Tandai butir sebagai **Tugas** saat menyunting catatan. Setelah catatan disetujui, buka **Tindak lanjut rapat** untuk meninjau bukti, mengisi penanggung jawab dan tenggat opsional, serta menetapkan status secara manual. Menyunting ulang catatan mengembalikannya ke draf dan menghapus pelacakan tugas terkait.
- Di **Perkembangan topik**, pilih **Analisis tren topik**. Satu proses BERTopic dan HDBSCAN memakai kutipan yang disetujui dari minimal tiga rapat, 15 sampai 500 potongan. Persentase bulanan memakai durasi kutipan yang masuk analisis termasuk derau, dengan jeda antarsegmen dan waktu tumpang tindih dikeluarkan. Bulan tanpa data ditandai kosong. Label kelompok hanya berlaku dalam satu analisis. Durasi ini tidak mewakili seluruh isi rapat atau tingkat kepentingan.
- Bagian kemiripan menampilkan hingga tiga pasangan kutipan dari rapat berbeda. Jalankan `.venv/Scripts/python.exe calibrate_issues.py` dari ml untuk mengulang uji sintetis 10 pasangan. Ambang 0,75 memberi 5 positif benar, 1 positif keliru dan 0 negatif keliru. Ambang 0,70 memberi 3 positif keliru. Contoh pembayaran menghasilkan 0,8713. Hasil ini hanya untuk uji kalimat sintetis, tanpa validasi independen atau transkripsi audio.

## Fase 6 - Masalah berulang lintas rapat

Mulai ulang API pilot untuk menerapkan migrasi `004_issues`. Gunakan lingkungan ML yang sama dengan Fase 4. Di [halaman rekaman](http://127.0.0.1:3011/app/record), periksa kutipan dan setujui catatan pada sedikitnya tiga rapat. Buka **Masalah berulang lintas rapat** dan pilih **Analisis lintas rapat**. Hanya kutipan yang menjadi bukti catatan disetujui dalam ruang kerja ini yang diproses. Draf dan rapat tanpa catatan disetujui tidak dihitung.

Server mencari kata penanda masalah dalam bahasa Indonesia atau Inggris. Model MiniLM lokal mengubah kutipan menjadi vektor. Pengelompokan hierarkis memakai complete linkage dan ambang jarak kosinus 0,25. Usulan harus didukung sedikitnya dua rapat berbeda. Pembahasan berulang dalam satu rapat hanya menambah bukti. Kemiripan teks tidak membuktikan bahwa masalahnya sama atau masih berlangsung. Kata yang ambigu dan masalah tanpa kata penanda dapat menghasilkan kesalahan. Ambang ini belum dikalibrasi pada rapat nyata.

Periksa tanggal, waktu, dan isi kutipan sebelum memilih **Terbuka**, **Selesai**, atau **Masalah berbeda**. Status awal selalu **Belum ditentukan**. Keputusan manual tersimpan di PostgreSQL untuk kumpulan bukti yang sama. Hasil analisis terakhir hanya ada di memori API. Jalankan ulang setelah memulai ulang server atau menyunting catatan. Penghapusan rapat membatalkan hasil terkait dan menghapus keputusan yang merujuk rapat tersebut.

Batas pilot adalah 500 kutipan masalah per analisis. Pemrosesan menggunakan komputer lokal tanpa Gemini. Untuk pengujian, jalankan `node pilot-check.mjs --issues` dari apps/web dengan web pilot aktif. Pengujian memakai tiga rapat sintetis di akun sementara. Dari services/pilot gunakan `uv run --locked python -m unittest`, `uv run --locked python recovery_check.py` dan `uv run --locked python queue_check.py`.

## Fase 5 - Masa simpan dan penghapusan rapat di pilot lokal

Mulai ulang API dan muat ulang halaman rekaman setelah pembaruan. Pilih **90 hari** (bawaan) atau **30 hari** sebelum memberi izin. Masa simpan dimulai saat server memverifikasi unggahan. Jadwal hapus muncul di draf dan arsip. Server memeriksa jadwal saat dinyalakan dan setiap jam selama aktif. Jika server mati, pembersihan menunggu hingga server dinyalakan kembali. Rekaman dan draf lama tanpa jadwal, unggahan parsial, draf browser dan ekspor tidak dihapus otomatis.

Di halaman rekaman, pilih **Hapus dari server** pada unggahan selesai atau buka rapat di **Arsip server lokal**. Periksa rapat yang dipilih sebelum menyetujui penghapusan permanen. Tombol **Hapus lokal** hanya membersihkan draf perangkat. File ekspor tetap perlu dihapus terpisah.

API menghapus audio, metadata, persetujuan, pekerjaan dan hasil analisis dari penyimpanan aktif. Penanda ID penghapusan tetap ada untuk mencegah pengiriman ulang. Jika konfirmasi gagal, coba lagi. Saat API dimulai ulang, server mengulangi pembersihan berdasarkan penanda. Server menghentikan proses transkripsi dan analisis topik lokal untuk rapat itu. Penghapusan tidak mencakup cadangan atau data yang telah dikirim ke penyedia eksternal. Simulasi pemulihan mengharuskan penanda penghapusan terbaru tetap tersedia.

### Uji pemulihan dan isolasi akun

Dari `services/pilot`, jalankan `uv run --locked python recovery_check.py` dengan PostgreSQL 18, `pg_dump` dan `pg_restore` di PATH. Kosongkan port lokal 55437 dan 55438 sebelum pengujian. Skrip memakai dua profil sintetis dan server API sementara di port acak. Kedua profil berbagi satu database uji dan memiliki rapat dengan ID yang sama.

Uji T01 memeriksa pembatasan token, akses arsip, detail, unggahan, transkrip, analisis, ekspor dan perubahan lintas ruang kerja. Uji T26 memulihkan data SQL dan file sintetis terenkripsi ke cluster baru dengan skema hasil migrasi. Penanda penghapusan yang lebih baru disimpan terpisah dan diterapkan sebelum API menerima permintaan. Kunci hanya ada di memori selama pengujian.

Skrip ini hanya untuk pengujian. Pilot tetap satu akun per instalasi. Simulasi tidak mencadangkan rapat pribadi, tidak mengatur rotasi kunci atau jadwal cadangan, dan tidak menjamin pemulihan jika penanda terbaru hilang.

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
- Setelah pengguna memulai transkripsi secara manual, [antrean PostgreSQL](services/pilot/jobs.py) menjalankan satu proses Faster Whisper CPU int8. Audio diubah menjadi mono 16 kHz. Pengenalan bahasa otomatis dan VAD aktif. Proses dibatasi 30 menit per pekerjaan. Pembatalan mencegah publikasi hasil, komputasi yang sudah berjalan bisa tetap berlangsung.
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
- **Unggah.** MP3, M4A, WAV, WebM, OGG hingga 100 MiB dan 120 menit, jika metadata terbaca oleh browser. Pilihan berkas masuk ke IndexedDB dahulu. Untuk impor berkas, pilih tombol unggah. Rekaman mikrofon baru tersinkron otomatis. Setelah permintaan pengguna, saat terputus, tetap di halaman untuk mencoba kembali saat online atau tekan lanjut unggahan. Server mencocokkan offset dan ukuran lalu mendekode satu aliran audio via PyAV/FFmpeg dengan batas waktu 45 detik. Berkas panjang dapat ditolak saat batas waktu tercapai. Salinan lokal tetap tersedia.
- **Penyimpanan.** Folder pengguna `~/.neoma-local-pilot` menyimpan verifier sandi dan direktori ruang kerja. Retensi server mengikuti pilihan saat persetujuan untuk unggahan terverifikasi. Transkrip, metadata model dan pekerjaan tersimpan di PostgreSQL lokal. Tidak ada bucket cloud. Catatan serta sumbernya disimpan di PostgreSQL. Gemini nonaktif secara bawaan. Hapus lokal hanya memengaruhi browser. Untuk penarikan izin, hentikan pemrosesan, hapus rapat di server, lalu bersihkan draf perangkat dan ekspor. Jangan gunakan di perangkat bersama.
- **Kontrak sementara.** [FastAPI](services/pilot/main.py) memberikan sesi TUS langsung pada POST uploads dengan URL lokal terbatas dan HEAD/PATCH 1 MiB. Ini subset TUS untuk pilot. Complete menghasilkan tanda terima lokal dan menjadwalkan transkripsi sesuai versi izin. ID draf dipakai untuk idempotensi. JWT dan penyimpanan file satu akun hanya untuk pilot. Kontrak produksi tetap mengikuti API_SPECIFICATION. [Perekam](apps/web/features/capture) dan Demo terpisah. Build produksi menutup keduanya.

### Verifikasi pilot

Jalankan web pilot di 3011 dengan port uji 8012 dan 55435 kosong. Dari apps/web, jalankan `node pwa-check.mjs` untuk memeriksa manifest dan pemulihan offline, lalu `node pilot-check.mjs` dengan Edge terpasang. Skrip membuat akun dan direktori sementara sendiri, perangkat mikrofon sintetis serta WAV hening dan suara sintetis Windows. Tidak ada data uji dari pengguna. Jalankan `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`, `node production-check.mjs pilot` dan `node production-check.mjs demo`. Dari services/pilot jalankan `uv lock --check` dan `uvx ruff check .` dan `uv run --locked python queue_check.py` (port uji 55436). Uji regresi Demo dijelaskan di bawah.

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
