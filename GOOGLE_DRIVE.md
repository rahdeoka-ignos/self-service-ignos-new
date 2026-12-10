# Google Drive untuk softcopy

Setiap studio memakai **Google Drive miliknya sendiri**. Owner studio menyambungkan akun Google
studionya dari **Admin → Pesan Softcopy → Sambungkan Google Drive**; aplikasi lalu membuat folder
**"Pocip Softcopy"** di Drive itu dan mengunggah foto sesi ke sana (per cabang → bulan → tanggal →
sesi).

- Izin yang diminta hanya `drive.file`: aplikasi hanya bisa melihat dan mengubah file yang dibuatnya
  sendiri, tidak bisa membaca isi Drive studio yang lain.
- Login dijalankan oleh server kiosk sendiri. Google mengarahkan browser kembali ke
  `http://localhost:5000/api/gdrive/oauth2callback`, jadi **login harus dilakukan di komputer kiosk itu**
  (jendela Admin/Kasir aplikasi, atau browser di komputer yang sama).
- Login tersimpan di folder data komputer itu (`oauth-token.json`, `data/google-drive.json`).

## Setup sekali oleh vendor Pocip (Google Cloud Console)

Semua studio memakai satu "aplikasi" Google milik Pocip. Studio hanya login dengan akunnya; mereka
tidak bisa mengakses Drive vendor, dan vendor tidak bisa mengakses Drive mereka.

1. Buka <https://console.cloud.google.com>, buat project baru, misalnya **Pocip**.
2. **APIs & Services → Library**: aktifkan **Google Drive API**.
3. **Google Auth Platform** (atau *OAuth consent screen*):
   - **Branding**: nama aplikasi **Pocip**, email dukungan, email kontak developer.
   - **Audience**: user type **External**, lalu **Publish app** sehingga statusnya **In production**.
     Selama masih *Testing*, Google memutus login setiap **7 hari** dan hanya 100 akun uji yang boleh
     login.
   - **Data access**: tambahkan hanya scope `https://www.googleapis.com/auth/drive.file`.
     Scope ini termasuk non-sensitif, sehingga biasanya tidak perlu proses verifikasi Google.
4. **Clients → Create client**: application type **Desktop app**, nama misalnya *Pocip Kiosk*.
   Unduh file JSON-nya.
5. Simpan file itu sebagai `config/google-oauth-client.json` di repo kiosk. File ini **tidak** masuk
   git (`.gitignore`); build installer (`npm run dist:win` / `dist:mac`) membawanya ke aplikasi.

Selama file itu belum ada, aplikasi memakai client lama yang ada di folder data
(`client_secret_….json` dari setup IGNOS), jadi IGNOS tetap berjalan.

## Sekali dari panel owner (disarankan, semua booth sekaligus)

Owner membuka panel owner → **Pengaturan kiosk → Google Drive** → **Sambungkan Google Drive** dan login
dengan akun Google studio. Dalam sekitar 1 menit, semua booth yang tersambung ke server owner (Admin →
Status Booth → Laporan ke Owner) mengunggah softcopy ke folder "Pocip Softcopy" di akun itu, tanpa login
di tiap komputer.

- Izin jangka panjang Google disimpan terenkripsi di server owner. Booth hanya menerima akses sementara
  (sekitar 1 jam, `POST /api/v1/drive/token`) dan mengunggah langsung ke Google; foto tidak lewat server.
- Di halaman yang sama owner mengatur **susunan folder**, **awalan nama folder sesi**, **akses folder**
  (pelihat / bisa komentar / hanya akun studio), **isi upload** (semua, hasil cetak saja, atau foto mentah
  saja) dan **hapus otomatis** setelah N hari (dijalankan server, folder sesi masuk Sampah Drive).
  Pilihan ini juga berlaku untuk booth yang memakai login di komputernya sendiri.
- Data di booth: `data/drive-cloud.json` (status sambungan dan pilihan owner, tanpa token), diisi oleh
  sinkron pengaturan (`backend/configSync.js` → `backend/driveCloud.js`).
- **File tambahan** (misalnya surat izin posting foto): owner mengunggahnya di halaman yang sama; kiosk
  mengunduhnya sekali lalu menaruh salinannya di setiap folder sesi. Kalau gagal, foto customer tetap
  terunggah dan file itu dicoba lagi tiap 5 menit sampai 24 jam (`backend/driveExtras.js`).
- Kalau Drive tersambung di panel, login di komputer kiosk (cara di bawah) tidak dipakai. Kalau Google menolak
  login panel (izin dicabut), booth kembali ke login komputernya sendiri bila ada, dan Admin → Pesan Softcopy
  meminta owner menyambungkan ulang di panel.

## Login di komputer kiosk (cadangan)

1. Admin → **Pesan Softcopy** → **Sambungkan Google Drive**.
2. Browser terbuka ke Google: login dengan **akun Google studio**, lalu izinkan akses.
   Kalau browser tidak terbuka, salin link yang muncul di halaman itu ke browser di komputer kiosk.
3. Muncul "Google Drive tersambung"; tab boleh ditutup. Halaman Pesan Softcopy menampilkan akun dan
   folder "Pocip Softcopy".

Ganti akun: **Putuskan** di kartu Koneksi Google Drive, lalu sambungkan lagi. File yang sudah ada
di Drive tidak dihapus. Kalau folder "Pocip Softcopy" terhapus dari Drive, aplikasi membuatnya lagi.

Foto sesi tetap aman di antrean lokal selama Drive belum tersambung atau login perlu diulang;
setelah tersambung, unggah antrean dari halaman Pesan Softcopy.

## IGNOS Studio (pindah dari setup lama)

Login IGNOS yang lama (akses penuh Drive, folder IGNOS yang dipilih manual) tetap dipakai sampai
IGNOS login ulang. Login ulang memakai cara baru: foto berikutnya masuk ke folder baru
"Pocip Softcopy" di akun Google yang dipakai login; folder IGNOS yang lama tetap utuh sebagai arsip.
Kalau file `client_secret_….json` lama tidak ada di folder data (misalnya impor data terputus),
login lama tidak bisa diperpanjang dan halaman Pesan Softcopy meminta login ulang.
