# 🏪 POS Toko Kelontong (Point of Sale Offline-First)

Aplikasi Kasir (Point of Sale) modern, minimalis, ringan, dan cepat yang dirancang khusus untuk toko kelontong, warung Madura, dan minimarket lokal di Indonesia.

---

## ✨ Fitur Utama

1. **Kasir Berkecepatan Tinggi (Halaman Utama):**
   - Pencarian instan (Barcode, Kode Internal, atau Nama Produk).
   - Dukungan penuh **Barcode Scanner Hardware** (USB / Bluetooth) secara otomatis.
   - Tabel produk yang padat dan mudah dibaca (bukan kartu besar).
   - Keranjang belanja dengan kontrol Qty cepat, penahanan transaksi sementara (*Hold Cart / Pending*), kalkulasi subtotal otomatis.
   - Pembayaran fleksibel (Tunai, QRIS, Transfer Bank).
   - Tombol pecahan uang cepat (*Uang Pas, 10rb, 20rb, 50rb, 100rb, dll.*) serta kalkulator kembalian otomatis.
   - Cetak struk printer thermal (ukuran 58mm & 80mm standar struk kasir).

2. **Manajemen Produk & Aturan Identitas:**
   - Barcode dapat digunakan untuk pemindaian produk kemasan pabrikan (seperti Indomie, Aqua, dan sabun).
   - **Kode Barang Internal** (opsional) untuk produk tanpa barcode (misal: telur curah `TLR-01`, beras literan `BRS-01`, kantong kresek `PLSTK-01`).
   - Barcode dan kode internal bersifat opsional; jika diisi, keduanya harus unik.
   - Nama produk wajib diisi dan harus unik (tidak membedakan kapitalisasi atau spasi berlebih).
   - Pisahkan stok eceran dan grosir, atur jumlah isi per kemasan grosir, batas minimum eceran, serta target isi ulang otomatis.
   - Saat stok eceran mencapai batas minimum, stok grosir dipindahkan otomatis ke eceran sesuai jumlah isi kemasan; stok grosir berkurang dan mutasinya tercatat.
   - Atur harga jual eceran dan harga grosir per kemasan, termasuk jumlah minimum kemasan.
   - Di kasir, harga grosir otomatis berlaku untuk kemasan utuh saat ambang minimum terpenuhi; sisa satuan memakai harga eceran.
   - Input harga beli (modal/HPP) dan margin keuntungan dinamis.

3. **Import & Export Excel (SheetJS / xlsx):**
   - Mendukung import **300 hingga 1.000+ produk sekaligus** dari format `.xlsx` dan `.xls`.
   - **Aturan Import Master:**
     - Produk baru otomatis ditambahkan dengan stok awal.
     - Produk lama dikenali berdasarkan nama; barcode dan kode internal dapat membantu pencocokan jika tersedia.
     - **Pembaruan master TIDAK MENIMPA stok berjalan** (stok kasir yang sedang aktif tetap aman).
   - Fitur **Preview Interaktif** dengan badge status per baris (*Produk Baru*, *Update Master*, atau *Ditolak*).
   - Laporan rekap hasil import lengkap dengan catatan baris yang ditolak.
   - Tombol unduh **Template Excel (.xlsx)** siap pakai.
   - Export seluruh data produk termasuk stok grosir/eceran, nilai stok modal & jual, serta riwayat penjualan ke Excel.

4. **Cetak Thermal (Web Printer Helper / Android Native):**
   - Pada Windows, aplikasi web mengirim halaman struk ke [Web Printer Helper](https://github.com/zerlei/WebpagePrinterHelper) melalui service lokal. Instal dan jalankan Helper, buat konfigurasi berisi printer OS dan ukuran kertas, lalu pilih konfigurasi tersebut di **Pengaturan Toko → Printer Struk Thermal**.
   - Atur lebar kertas dan margin printer di konfigurasi Helper agar sesuai dengan struk 58 mm atau 80 mm. Pemotong kertas dan laci kasir dikontrol oleh driver/printer pada alur Helper.
   - Aplikasi Android di folder `android/` memindai dan menghubungkan printer BLE atau printer klasik SPP melalui jembatan native, tanpa pemilih perangkat Web Bluetooth.
   - Pada menu **Pengaturan Toko → Printer Struk Thermal → Bluetooth**, tekan **Cari Printer Bluetooth**, pilih perangkat, lalu tekan **Hubungkan Printer**.
   - Izin Nearby devices dari Android diperlukan saat pemindaian pertama; izin ini dikelola Android dan tidak dapat dilewati oleh aplikasi.
   - Browser komputer tidak memindai Bluetooth; printer di Windows perlu terpasang sebagai printer sistem dan dipilih melalui konfigurasi Web Printer Helper. Bluetooth langsung tetap menggunakan APK Android POS.
   - Printer BLE harus menyediakan layanan GATT dengan karakteristik tulis ESC/POS. Printer klasik harus mendukung Serial Port Profile (SPP); pasangkan melalui pengaturan Bluetooth Android sebelum dipilih di POS.

5. **Stok Otomatis & Barang Masuk (Restock):**
   - Stok otomatis berkurang setiap transaksi kasir tersimpan.
   - Formulir **Barang Masuk (Restock)** untuk menambah stok eceran atau stok kemasan grosir saat kulakan, lengkap dengan pencatatan harga beli per unit eceran dan supplier.
   - Import Excel dari menu Restock membaca template atau rekap nota belanja dengan header nota berulang, mencocokkan produk melalui barcode/kode/nama, dan menggabungkan item berulang. Satuan nota dicocokkan dengan satuan produk, kategori operasional dilewati, dan stok hanya bertambah setelah daftar diperiksa dan disimpan.
   - Export Excel dari menu Restock mencakup riwayat barang masuk dan daftar kulakan yang sedang disiapkan, termasuk barcode dan kode internal agar daftar dapat diimpor kembali.
   - Riwayat mutasi stok lengkap (*Penjualan*, *Barang Masuk*, *Transfer Grosir ke Eceran*, *Penyesuaian*, *Stok Awal*).

6. **Laporan Keuangan & Analisis Laba:**
   - Laporan ringkasan: **Total Omzet Penjualan**, **Total Modal (HPP)**, **Laba Kotor (Keuntungan Bersih)**, dan **Margin Laba (%)**.
   - Filter tanggal: *Hari Ini*, *7 Hari Terakhir*, *Bulan Ini*, atau *Rentang Tanggal Kustom*.
   - Detail transaksi per nota dan tombol cetak ulang struk.

7. **Login, Role & Sinkronisasi Stok Antarperangkat:**
   - Halaman login hanya meminta username dan password; URL dan publishable/anon key dibaca dari konfigurasi build aplikasi.
   - Supabase Auth menerbitkan dan menyimpan sesi login; akun Owner dapat membuat akun Admin dan kasir.
   - RLS membatasi data ke toko pengguna. Kasir hanya dapat menyinkronkan perubahan stok; Owner/Admin dapat mengelola produk dan stok.
   - **IndexedDB** tetap menjadi penyimpanan lokal. Perubahan offline diantrikan dan otomatis disinkronkan saat internet kembali.
   - PWA Service Worker (`sw.js`) dan Manifest (`manifest.json`) mendukung instalasi ke desktop/ponsel.
   - Bundel SheetJS tetap lokal di `vendor/`; kredensial service role hanya digunakan di Supabase Edge Functions dan tidak dikirim ke browser.

8. **Backup & Restore Database (JSON):**
   - Unduh seluruh database (produk, transaksi, mutasi stok, pengaturan toko) dalam 1 file `.json`.
   - Restore database dengan opsi: *Timpa Bersih* atau *Gabungkan Data*.

---

## ⌨️ Daftar Pintasan Keyboard (Shortcuts)

| Tombol | Fungsi |
| :--- | :--- |
| **F2** | Fokus ke kotak pencarian kasir / scan barcode |
| **F8** | Buka dialog pembayaran / bayar transaksi |
| **F4** | Kosongkan keranjang belanja kasir |
| **F9** | Buka halaman Barang Masuk (Restock) |
| **↑ / ↓** | Navigasi baris tabel produk di kasir |
| **Enter** | Tambah item terpilih / Konfirmasi bayar / Cetak struk |
| **Esc** | Tutup jendela modal / pop-up yang sedang terbuka |
| **?** | Buka panduan pintasan keyboard |

---

## 🚀 Cara Menjalankan Aplikasi

Aplikasi dibuat dengan HTML, CSS, dan Vanilla JavaScript tanpa dependensi build step yang rumit. Anda dapat menjalankannya dengan salah satu cara berikut:

### Cara 1: Menggunakan Local Server (Direkomendasikan untuk PWA & Service Worker)
Jalankan server lokal melalui terminal:
```bash
# Menggunakan Python
python -m http.server 8085

# Atau menggunakan Node.js
npx serve -l 8085
```
Lalu buka browser Anda di: **`http://localhost:8085/`**

### Menyiapkan login dan sinkronisasi Supabase

1. Install [Supabase CLI](https://supabase.com/docs/guides/cli) dan jalankan perintah berikut dari folder project. `PROJECT_REF` bisa disalin dari URL dashboard Supabase. Perintah `db push` mengirim migrasi database yang ada di `supabase/migrations/`; migrasi ini menambahkan tabel akun dan kebijakan RLS tanpa menghapus tabel/baris `stock_products` yang sudah ada.

   ```powershell
   supabase login
   supabase link --project-ref PROJECT_REF
   supabase db push
   ```

   Jika project sudah pernah menerima SQL lewat Dashboard → **SQL Editor**, perintah ini tetap aman dijalankan: migrasinya memakai operasi `if not exists` dan memperbarui kebijakan yang dikelola aplikasi. Alternatif manual tersedia di [`supabase-schema.sql`](./supabase-schema.sql).
2. Deploy empat Edge Functions dari folder `supabase/functions/` menggunakan Supabase CLI. `supabase/config.toml` mengatur verifikasi token gateway; setiap function tetap memvalidasi sesi/role di server:

   ```powershell
   supabase link --project-ref PROJECT_REF
   supabase secrets set OWNER_BOOTSTRAP_SECRET=SECRET_RANDOM_MINIMAL_32_KARAKTER
   supabase functions deploy login
   supabase functions deploy bootstrap-owner
   supabase functions deploy manage-users
   supabase functions deploy sync-products
   ```

   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, dan `SUPABASE_SERVICE_ROLE_KEY` disediakan sebagai environment server oleh Supabase. Jangan menaruh service role key di aplikasi, GitHub, atau browser.
3. Siapkan environment build web `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY` (atau `SUPABASE_ANON_KEY`; key ini memang public), lalu jalankan:

   ```powershell
   node scripts/build-supabase-config.js
   ```

   File [js/supabase-config.js](./js/supabase-config.js) dibuat dari environment build. Jangan meminta pengguna aplikasi mengisi URL/key di pengaturan.
   Untuk GitHub Pages, isi repository **Settings → Secrets and variables → Actions → Variables** dengan `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY`, lalu ubah **Settings → Pages → Build and deployment → Source** ke **GitHub Actions**. Workflow `.github/workflows/pages.yml` akan membangun konfigurasi dan deploy situs.
4. Buat Owner pertama satu kali dengan bootstrap secret. Jika project sudah menyimpan stok dari sistem lama, ambil UUID akun Supabase lama yang menjadi `owner_id`, lalu sertakan sebagai `existingOwnerId`; ini membuat akun Owner baru memakai tenant lama tanpa mengubah baris stok cloud. Contoh PowerShell:

   ```powershell
   $headers = @{
     apikey = $env:SUPABASE_ANON_KEY
     "x-bootstrap-secret" = $env:OWNER_BOOTSTRAP_SECRET
   }
   $body = @{
     username = "owner"
     password = "PASSWORD_MINIMAL_10_KARAKTER"
     existingOwnerId = "UUID_OWNER_LAMA"
   } | ConvertTo-Json
   Invoke-RestMethod -Method Post `
     -Uri "$env:SUPABASE_URL/functions/v1/bootstrap-owner" `
     -Headers $headers -ContentType "application/json" -Body $body
   ```

   Untuk project baru tanpa data cloud lama, hapus properti `existingOwnerId`. Bootstrap hanya dapat berhasil satu kali; secret hanya berada di server dan terminal administrator.
5. Login di aplikasi dengan username/password Owner. Owner dapat membuat akun Admin/kasir dan mengubah role, password, atau menonaktifkannya dari **Pengaturan Toko → Pengelolaan Akun**. Admin dapat mengelola produk, stok, restock, laporan, sesi kasir, dan opname; kasir hanya mendapat menu POS.
6. Login pertama memerlukan internet. Sesi yang pernah login disimpan per perangkat agar POS tetap dapat dibuka offline. Perangkat terikat pada satu toko untuk mencegah data lokal tercampur antar toko. Perubahan lokal akan dikirim saat koneksi kembali dan pembaruan cloud diperiksa berkala. Sinkronisasi stok offline tidak mengunci stok secara atomik antarperangkat; hindari menjual barang yang sama secara bersamaan ketika perangkat offline.

### Cara 2: Membuka Langsung File HTML
Cukup klik ganda (double-click) file `index.html` di browser (Google Chrome, Microsoft Edge, Mozilla Firefox, dll).
*Catatan: Seluruh fitur IndexedDB, kalkulasi kasir, dan SheetJS berfungsi langsung. Untuk caching PWA Service Worker yang optimal, jalankan melalui local server.*

*Catatan cetak langsung: Cetak struk dari browser komputer memerlukan aplikasi Web Printer Helper aktif dan konfigurasi printer yang sudah dibuat di dalam Helper. Bluetooth langsung tersedia melalui wrapper Android pada folder `android/`.*

### Aplikasi Android untuk printer Bluetooth

Buka folder `android/` menggunakan Android Studio dengan JDK 17 dan Android SDK 35. Build aplikasi akan menyalin aset POS dari folder utama ke dalam APK. Pilih **Build → Build APK(s)**, lalu instal `android/app/build/outputs/apk/debug/app-debug.apk` pada tablet Android. Izinkan akses **Perangkat di sekitar / Nearby devices** saat pertama kali memindai. Izin sistem Android tetap diperlukan; pemilih perangkat Web Bluetooth tidak digunakan. Printer SPP perlu dipasangkan lewat Pengaturan Bluetooth Android sebelum dipilih di POS.

---

## 📂 Struktur Berkas Project

```
web kasir/
├── index.html                 # Halaman utama aplikasi (Single Page App)
├── receipt-print.html         # Halaman khusus untuk dirender oleh Web Printer Helper
├── manifest.json              # Konfigurasi PWA (Progressive Web App)
├── sw.js                      # Service Worker untuk offline caching
├── supabase-schema.sql         # Skema cloud dan kebijakan keamanan RLS
├── supabase/                   # Edge Functions untuk login, akun, dan sinkronisasi
├── scripts/                    # Utilitas konfigurasi build environment
├── android/                   # Wrapper Android dan jembatan printer BLE/SPP native
├── README.md                  # Dokumentasi lengkap aplikasi
├── css/
│   ├── style.css              # Desain UI minimalis (putih & hijau emerald, print styles)
│   └── receipt-print.css      # Gaya halaman cetak Web Printer Helper
├── js/
│   ├── app.js                 # Inisialisasi utama, routing sidebar, toast & helper
│   ├── db.js                  # Engine IndexedDB lokal & transaksi stok
│   ├── supabase-config.js    # Konfigurasi publik Supabase hasil build environment
│   ├── supabase-sync.js       # Sinkronisasi produk/stok Supabase antarperangkat
│   ├── state.js               # Manajemen state global & synthesizer audio Web Audio API
│   ├── pos.js                 # Logika kasir, scanner buffer, keranjang, & struk
│   ├── products.js            # Manajemen produk, validasi barcode/kode, CRUD
│   ├── inventory.js           # Barang masuk / restock & riwayat mutasi stok
│   ├── transactions.js        # Riwayat transaksi & laporan omzet/laba kotor
│   ├── excel.js               # Parser & exporter SheetJS (preview & validasi)
│   └── backup.js              # Export & restore database JSON
├── vendor/
│   └── xlsx.full.min.js       # Bundel lokal SheetJS (100% offline)
├── sample/
│   └── initial-data.js        # 50+ data produk contoh toko kelontong Indonesia
├── icons/
│   └── icon.svg               # Ikon vektor aplikasi
└── test/
    ├── verify.js              # Unit test otomatis & verifikasi aturan bisnis
    └── test_350_products.xlsx # File tes 350 baris produk
```

