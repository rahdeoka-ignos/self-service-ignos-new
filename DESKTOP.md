# Pocip Kiosk — aplikasi desktop (Electron)

Kiosk dibungkus menjadi satu aplikasi: server (`server.js`) berjalan dengan Node bawaan Electron,
lalu kiosk dibuka layar penuh dari `http://localhost:5000`. Komputer studio tidak perlu Node,
npm, atau git.

## Isi dan letak data

| Bagian | Letak | Diganti saat update? |
|---|---|---|
| Aplikasi (Electron + isi bawaan installer) | folder instalasi | tidak (hanya lewat installer baru) |
| Isi aplikasi hasil update (server + tampilan) | `<userData>/versions/<versi>/` | ya |
| Data studio: `data/*.json`, `storage/`, foto, template, logo, login Google Drive | `<userData>/data/` | **tidak pernah** |
| Log | `<userData>/logs/server.log` | – |

`<userData>`: Windows `%APPDATA%\Pocip Kiosk`, Mac `~/Library/Application Support/Pocip Kiosk`.

Kode server membaca folder data dari `POCIP_DATA_DIR` (lihat `backend/paths.js`). Tanpa variabel
itu (menjalankan dari folder kode dengan `node server.js`) semuanya tetap di folder kode seperti
dulu.

## Pertama kali dibuka

Aplikasi menawarkan **Impor dari folder lama…**: pilih folder kiosk lama (misalnya
`self-service-ignos-new`). Harga, branding, template, sesi, foto, arsip, lisensi, pengaturan
printer/pusat print, dan login Google Drive disalin. Folder lama tidak diubah. Tutup kiosk lama
(`run.bat` / `node server.js`) sebelum membuka aplikasi: keduanya memakai port 5000.

Layar menampilkan jumlah file dan ukuran yang sudah tersalin. Arsip foto bisa membuat impor lama;
kalau aplikasi tertutup di tengah jalan, impor dilanjutkan otomatis saat dibuka lagi (server kiosk
baru dijalankan setelah impor selesai). File yang sudah ada di folder data tidak pernah ditimpa.
**Ctrl+Shift+D** menjalankan impor lagi kapan saja untuk melengkapi file yang belum tersalin.

Start pertama setelah dipasang atau diperbarui lebih lambat: Windows Defender memindai setiap file
JavaScript yang baru saat pertama kali dibuka. Karena itu server hanya memuat ±200 file saat start
(pustaka Google Drive dimuat saat pertama dipakai). Aplikasi menunggu selama server masih berjalan,
sampai 5 menit; lama start tercatat di log ("server … siap dalam … detik").

## Jendela Admin/Kasir

Layar kiosk untuk customer tetap layar penuh. Staf membuka **Ctrl+Shift+A**: jendela kedua berisi
halaman admin (Kasir, Pesan Softcopy, Dashboard, dst.), pengganti tab browser kedua di versi web.
Jendela ini meminta PIN admin sekali, bisa dipindah ke monitor kasir, dan posisinya diingat per
komputer. Menutup jendela admin tidak menutup kiosk; menutup kiosk menutup keduanya.

- Kirim softcopy: pesan disalin ke clipboard, lalu WhatsApp (wa.me) terbuka di browser/aplikasi
  WhatsApp; tempel dengan Ctrl+V.
- E-receipt PDF dan link ke halaman kiosk sendiri terbuka di jendela aplikasi baru.
- Link luar (Drive, WhatsApp, kontak vendor) dari jendela Admin/Kasir terbuka di browser biasa.
  Dari layar kiosk customer, link luar **diblokir** (tercatat di log), supaya customer tidak bisa
  keluar dari kiosk lewat browser. Karena itu di layar kiosk tombol "Buka Link Folder Drive"
  disembunyikan (QR code tetap ada) dan tombol WA vendor di layar kunci diganti nomor WhatsApp-nya.
- Untuk memindah kiosk ke monitor lain: Ctrl+Shift+K (jadi jendela biasa), geser ke monitor itu,
  Ctrl+Shift+K lagi. Monitor terakhir diingat.
- Alternatif tanpa jendela admin: buka `http://localhost:5000/admin` di Chrome di komputer yang sama.

## Pintasan untuk staf

| Tombol | Fungsi |
|---|---|
| Ctrl+Shift+A | buka jendela Admin/Kasir |
| Ctrl+Shift+S | buka jendela admin langsung di Pesan Softcopy (Dashboard tidak terlihat) |
| Ctrl+Shift+Q | keluar |
| Ctrl+Shift+K | layar penuh ↔ jendela biasa (disimpan per komputer) |
| Ctrl+Shift+R | muat ulang |
| Ctrl+Shift+U | cek update sekarang dan langsung pakai |
| Ctrl+Shift+D | impor lagi dari folder kiosk lama (hanya file yang belum ada) |
| Ctrl+Shift+I | alat debug |

Di Mac, Cmd menggantikan Ctrl (Cmd+Shift+A, Cmd+Shift+K, …).

Mode kiosk (layar penuh) di Mac sengaja mengunci Cmd+Tab, Dock, dan menu bar supaya customer tidak
bisa keluar dari aplikasi. Selama itu, jendela Admin (Cmd+Shift+A) menempel di atas layar kiosk.
Komputer kasir yang perlu pindah ke aplikasi lain (Lightroom, Finder) sebaiknya memakai jendela
biasa: Cmd+Shift+K sekali, pilihan ini diingat. Di Windows, Alt+Tab tetap bisa di mode kiosk.

## Membuat installer

Taruh dulu client Google Pocip di `config/google-oauth-client.json` (lihat GOOGLE_DRIVE.md);
tanpa file itu studio baru tidak bisa menyambungkan Google Drive.

Harus di sistem operasi tujuan (file `sharp` berbeda per OS dan CPU):

```
npm ci
npm run dist:win     # di Windows → release/Pocip-Kiosk-Setup-<versi>.exe
npm run dist:mac     # di Mac     → release/Pocip-Kiosk-<versi>-<arch>.dmg
```

Installer belum ditandatangani: Windows menampilkan SmartScreen ("More info → Run anyway"); di Mac,
buka pertama kali lewat klik kanan → **Open**.

## Menerbitkan update

Update hanya mengganti isi aplikasi (server + tampilan). Setiap paket ditandatangani dengan kunci
rahasia penjual; aplikasi menolak paket yang tanda tangannya tidak cocok.

1. Naikkan `version` di `package.json` (misalnya `1.0.0` → `1.0.1`).
2. Build dan kemas di Windows (sisihkan dulu `public/kiosk-theme.json`, data tema komputer ini):
   ```
   npm run dist:dir
   npm run release:update
   npm run release:mac
   ```
   `release:mac` membuat paket Mac (Apple Silicon, `darwin-arm64`) dari build Windows yang sama:
   isi aplikasi hanya JavaScript, kecuali file `sharp` yang beda per OS/CPU. Skrip
   `scripts/cross-platform-app.mjs` membuang `@img/sharp-win32-x64` (dan SumatraPDF, yang hanya untuk
   Windows), lalu mengambil `@img/sharp-darwin-arm64` + `@img/sharp-libvips-darwin-arm64` dari npm
   persis versi di `package-lock.json` (sha512 dicek). Hasilnya sama dengan build di Mac (dicek
   2026-12-05 terhadap build Mac 1.0.16). Kalau perlu build di Mac sendiri: `npm run dist:mac` di Mac,
   bawa folder `Pocip Kiosk.app/Contents/Resources/app` ke Windows, lalu
   `node scripts/release-payload.mjs --from <folder app> --platform darwin-arm64` (kunci rahasia
   tetap di Windows).
   Hasilnya di `release/updates/<platform>/`: `latest.json` dan `pocip-kiosk-<versi>-<platform>.tar.gz`.
   Ada dua paket: yang **lengkap** (~160 MB, untuk kiosk yang aplikasinya dipasang sebelum 1.0.8)
   dan yang **ramping** (~23 MB) plus `assets/templates-<hash>.tar.gz` dan `assets/addons-<hash>.tar.gz`.
   Kiosk dengan installer 1.0.8 ke atas hanya mengunduh paket ramping; aset diunduh hanya bila isinya
   berubah (nama file mengikuti hash isi), selain itu disalin dari versi yang sudah ada di kiosk.
   Paket lengkap tetap dibuat (nama, hash, dan ukurannya ada di manifest yang ditandatangani), tetapi
   sejak 2026-12-09 **tidak diunggah**: semua komputer studio memakai installer 1.0.8 ke atas. Kiosk
   yang dipasang dengan installer lebih lama tidak bisa update; pasang ulang dengan installer terbaru
   (data tetap), atau unggah paket lengkap rilis itu dengan `npm run publish:update -- --with-full`.
3. Unggah ke hosting (buka kunci SSH dulu: `ssh-add ~/.ssh/ignos_deploy`):
   ```
   npm run publish:update
   npm run publish:mac
   ```
   Skrip mengunggah paket ramping dan aset dulu (aset yang sudah ada di hosting dilewati) lalu `latest.json`, masing-masing dengan nama sementara yang
   baru diganti setelah lengkap, menyimpan arsip versi sebelumnya, lalu mengecek bahwa
   `https://pocip.ignosstudio.com/updates/<platform>/latest.json` sudah menyajikan versi baru.
   `--dry-run` hanya menampilkan perintahnya.

   > `pocip.ignosstudio.com` adalah project photobooth klien. Yang boleh disentuh **hanya folder
   > `updates/`**; jangan ubah apa pun di luar itu.

Kiosk mengecek 1 menit setelah dibuka lalu setiap 6 jam, mengunduh di latar belakang, dan
memakai versi baru **antara pukul 02.00–05.00**, saat aplikasi dibuka lagi, dengan
Ctrl+Shift+U, atau lewat **Admin → Lisensi → Versi Aplikasi** (Cek sekarang / Pasang sekarang).
Kartu itu butuh installer versi ini atau lebih baru (shell lama tetap update otomatis, hanya tidak
bisa menampilkan statusnya). Kalau versi baru tidak menyala atau terus berhenti, kiosk kembali ke versi
sebelumnya dan versi itu tidak dicoba lagi di komputer tersebut (`versions/bad-versions.json`);
perbaiki lalu terbitkan dengan nomor versi baru.

Perlu installer baru (bukan update) bila Electron atau isi folder `electron/` berubah. Bila isi
aplikasi butuh shell yang lebih baru, naikkan `pocip.minShell` di `package.json` dan `SHELL_API`
di `electron/updater.cjs`; kiosk dengan shell lama tidak memasang paket itu.

### Kunci tanda tangan

- Kunci rahasia: `~/.pocip/update-private.pem` (dibuat sekali dengan `npm run update:keygen`).
  **Simpan cadangannya** di tempat aman. Tanpa kunci ini, kiosk yang sudah terpasang tidak bisa
  di-update dan harus dipasang ulang dengan installer baru.
- Kunci publik ada di `electron/updateKey.cjs` dan ikut di installer.
- Jangan masukkan file `.pem` ke git (sudah ada di `.gitignore`).

### Alamat update lain

Untuk uji atau hosting lain: jalankan aplikasi dengan `POCIP_UPDATE_URL=<alamat>/updates`.
