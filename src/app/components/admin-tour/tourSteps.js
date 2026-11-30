// The admin menu tour. `target` is the data-tour attribute of the element to spotlight: the menu's
// path for sidebar items (AdminLayout sets data-tour={path}), "tutorial-button" for the top-bar
// button, or null for a centred card. tests/admin-tour.test.js checks every sidebar menu has a step.

export const TOUR_STEPS = [
  {
    target: null,
    title: "Selamat datang di halaman admin",
    body: "Tur singkat ini menunjukkan isi setiap menu, sekitar 2 menit. Anda bisa melewatinya dan membukanya lagi kapan saja dari tombol Tutorial di kanan atas.",
  },
  { target: "/admin", title: "Dashboard", body: "Ringkasan hari ini: omset, jumlah sesi, kertas terpakai, dan daftar transaksi. Rekap shift bisa disalin ke WhatsApp atau dicetak di sini." },
  { target: "/admin/booths", title: "Status Booth", body: "Kondisi semua booth dalam satu layar: online atau tidak, kamera, sisa disk, dan antrean upload. Laporan otomatis ke owner juga diatur di sini." },
  { target: "/admin/cashier", title: "Kasir & E-Receipt", body: "Catat pembayaran customer di kasir, lalu terbitkan struk digital dan kirim lewat WhatsApp." },
  { target: "/admin/print-history", title: "Riwayat Cetak", body: "Semua cetakan beserta statusnya. Cetakan yang gagal bisa dicetak ulang dari sini." },
  { target: "/admin/reports", title: "Laporan & Ekspor", body: "Rekap penjualan per periode. Unduh data transaksi atau rekap harian untuk dibuka di Excel." },
  { target: "/admin/pricing", title: "Harga & Paket", body: "Atur harga sesi, paket, dan add-on. Harga di layar kiosk mengikuti pengaturan ini." },
  { target: "/admin/templates", title: "Templates", body: "Kelola bingkai dan tata letak foto yang bisa dipilih customer, termasuk posisi slot fotonya." },
  { target: "/admin/branding", title: "Identitas Studio", body: "Nama studio, alamat, kontak, logo, isi struk, watermark, dan PIN admin." },
  { target: "/admin/branches", title: "Cabang", body: "Daftar cabang studio beserta alamat dan WhatsApp-nya, dan cabang tempat komputer ini berada." },
  { target: "/admin/license", title: "Lisensi Sewa", body: "Masa aktif lisensi dan tempat memasukkan kode lisensi baru dari vendor." },
  { target: "/admin/kiosk-theme", title: "Tema & Alur Kiosk", body: "Tampilan layar customer: tema, warna, teks sapaan, dan alur sesi foto." },
  { target: "/admin/printers", title: "Printer & Kertas", body: "Hubungkan printer ke setiap profil cetak (4R, strip, struk), pantau kertas dan tinta, dan atur pusat print untuk beberapa booth." },
  { target: "/admin/message", title: "Pesan Softcopy", body: "Sambungkan Google Drive dan susun pesan WhatsApp untuk mengirim link softcopy foto ke customer." },
  { target: "/admin/storage", title: "Penyimpanan & Disk", body: "Sisa ruang disk dan arsip foto. Bersihkan file lama sebelum disk penuh." },
  {
    target: "tutorial-button",
    title: "Buka tur ini lagi kapan saja",
    body: "Klik tombol ini untuk mengulang tur. Daftar \"Langkah awal\" di Dashboard membantu menyiapkan studio sampai kiosk siap dipakai.",
  },
];

/** sessionStorage key: the step the tour is on, so it continues after "Buka halaman ini". */
export const TOUR_STEP_KEY = "pocip_admin_tour_step";

/** Window events between the tour, the layout and the checklist. */
export const TOUR_EVENTS = {
  start: "pocip-start-tour",
  openChangePin: "pocip-open-change-pin",
  onboardingChanged: "pocip-onboarding-changed",
};
