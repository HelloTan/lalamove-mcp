<div align="center">

<img src="https://thumb.wikimedia.org/wikipedia/commons/thumb/1/16/Lalamove_Logo.png/250px-Lalamove_Logo.png" alt="Lalamove" width="220" />

# 🛵 lalamove-mcp

### Order Lalamove langsung dari AI agent kamu — lewat Model Context Protocol.

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/Model_Context_Protocol-server-6E56CF)](https://modelcontextprotocol.io)
[![Playwright](https://img.shields.io/badge/Playwright-browser_mode-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Created by Tanysz** ✨

<!-- Logo kamu nanti taruh di assets/logo.png lalu aktifkan baris ini:
<img src="assets/logo.png" alt="Logo" width="120" />
-->

</div>

---

Server MCP + hub WebSocket untuk [Lalamove](https://www.lalamove.com), supaya AI agent
(Claude, Cursor, atau client MCP lain) bisa mengecek harga, membuat order, memantau
driver, dan mengambil link pelacakan — tanpa buka aplikasi.

> Saya membuat ini karena saya sendiri menggunakannya setiap hari. Harapannya,
> proyek ini mempermudah masyarakat Indonesia — khususnya di kota-kota besar —
> membiarkan AI mereka jadi lebih canggih lagi dalam memesan kurir: cukup kirim
> titik jemput dan antar lewat chat, sisanya biar agent yang mengurus.
> Ke depan, fitur pembayaran QRIS-nya akan terus saya perbarui.
>
> — *HelloTan*

Dua jalur dalam satu server:

| Mode | Cara kerja | Cocok untuk |
| --- | --- | --- |
| 🌐 **Browser** | Login manual sekali di profil Chrome persisten, lalu MCP menyetir [web.lalamove.com](https://web.lalamove.com) | Akun personal/bisnis biasa, tanpa daftar Mitra API |
| 🔌 **API resmi v3** | REST API + webhook dari Partner Portal | Akun Mitra API dengan saldo wallet |

## 💬 Contoh nyata: order dari chat

Kirim titik penerima, agent menyimpan kontaknya, lalu order dibuat dengan
default **Motor Prioritas, bayar di pengirim** — draf titik dan total
ditampilkan dulu untuk dicek sebelum order dikirim, dan link pelacakannya
langsung balik ke chat.

<div align="center">

<img src="assets/chat-order.jpg" alt="Contoh order Lalamove lewat chat: titik penerima disimpan, default Motor Prioritas bayar di pengirim" width="420" />

</div>

## ✨ Fitur

- 📦 **Order satu atau banyak tujuan** — satu titik jemput, sampai 19 tujuan antar
  (tombol *Tambahkan tujuan*), tiap tujuan dengan kontak penerima sendiri
- 👤 **Kontak lengkap** — nama + nomor pengirim dan penerima diisi ke form dan
  diverifikasi terbaca kembali sebelum order dikirim
- 📝 **Catatan driver** — misalnya *"Sparepart mesin, hati-hati"*
- 🛡️ **Pengaman titik** — saran alamat yang menunjuk daerah lain yang tidak diminta
  ditolak dan tidak diklik; ulasan pesanan dicek silang sebelum `confirm=true`.
  Kalau ada koordinat *share location* (`pickupCoordinates` /
  `dropoffCoordinates`), koordinat persis itu yang jadi patokan pencarian
  titiknya, dan order diblokir bila titiknya belum terverifikasi dari
  koordinat tersebut. Lebih baik draf berhenti daripada order terkirim
  salah titik
- 💸 **Tunai di pengirim atau QRIS** — metode dipilih dan diverifikasi di
  halaman ulasan; saldo Dompet yang kurang memblokir pengiriman, order tidak
  akan terkirim dengan metode bayar yang salah
- 🔗 **Link pelacakan otomatis** — diambil dari tombol *Salin Tautan Pelacakan*
  setelah order terkirim
- 📍 **Status live + screenshot** — panel detail order dan posisi driver
- 💬 **Chat driver** — kirim pesan ke driver langsung dari agent
- 🔔 **Hub WebSocket + webhook** — event order diteruskan ke `ws://localhost:8787/ws`

> ⚠️ `confirm=true` mengirim order beneran dan membelanjakan uang. Selalu tampilkan
> draf (titik, kontak, total) dan minta persetujuan pengguna dulu.

## 🚀 Mulai cepat (mode browser)

Syarat: Node.js 18+ dan Google Chrome terpasang.

```bash
git clone https://github.com/HelloTan/lalamove-mcp.git
cd lalamove-mcp
npm install
npm test          # uji pengaman alamat + smoke test MCP (mode mock)
npm run login     # login manual sekali, sesi tersimpan di profile/
npm start         # MCP server (stdio) + hub websocket
```

Saat `npm run login`, login ke web.lalamove.com lalu tekan **Enter** di terminal
(jangan Ctrl+C) supaya sesi profil tersimpan rapi.

> 🔐 Folder `profile/` berisi cookie sesi login kamu. **Jangan dibagikan,
> jangan di-commit** — sudah masuk `.gitignore`.

Kalau tombol Google ditolak (*"Browser atau aplikasi ini mungkin tidak aman"*),
buat password Lalamove sendiri lewat **Lupa kata sandi** di halaman login, lalu
login pakai email + password itu. Akunnya tetap akun yang sama.

### Pasang di client MCP

```json
{
  "mcpServers": {
    "lalamove": {
      "command": "node",
      "args": ["/path/ke/lalamove-mcp/src/index.js"]
    }
  }
}
```

### Contoh order multi-tujuan

```jsonc
// tool: lalamove_web_place_order
{
  "pickupAddress": "PT Contoh Jaya, Jl. Kenanga Raya No.9, Sukamaju, Cibinong, Bogor",
  "senderName": "Pengirim",
  "senderPhone": "+6281200000000",
  "dropoffs": [
    { "address": "Jl. Melati No.1, Mekarsari, Depok", "name": "Penerima Satu", "phone": "+6285700000000" },
    { "address": "Jl. Anggrek No.2, Duren Sawit, Jakarta Timur", "name": "Penerima Dua", "phone": "+6283800000000" }
  ],
  "driverNote": "Sparepart, hati-hati",
  "paymentMethod": "cash",
  "confirm": false
}
```

`confirm: false` berhenti di draf ringkasan harga. Setelah pengguna menyetujui
titik dan totalnya, panggil lagi dengan `confirm: true`.

### Bayar QRIS

Di web Lalamove, QRIS **bukan** opsi bayar order langsung. Menu pembayaran di
halaman ulasan hanya berisi **Dompet** (saldo) dan **Uang tunai**; QRIS adalah
metode **top-up saldo Dompet** (Dompet saya → Top Up → Pembayaran Online:
QRIS, Transfer Bank, OVO, Kartu Kredit/Debit). Jadi alurnya dua langkah:

1. **Top-up via QRIS** — tool `lalamove_web_wallet_topup_qris`. Draf dulu
   (`confirm: false`) untuk verifikasi nominal dan ketersediaan QRIS, lalu
   `confirm: true` setelah pengguna menyetujui nominal persisnya: kode QR
   disimpan sebagai screenshot (`qrScreenshot`) untuk dipindai pengguna.
   Nominal preset: Rp50.000, Rp250.000, Rp500.000, Rp1.000.000,
   Rp5.000.000, Rp10.000.000.
2. **Order bayar Dompet** — `lalamove_web_place_order` dengan
   `paymentMethod: "qris"`: MCP memilih Dompet di menu pembayaran halaman
   ulasan dan memverifikasinya tampil sebagai metode aktif. Hasil draf
   melaporkan `payment.walletBalance`, `payment.total`, dan
   `payment.shortfall`; bila saldo kurang, `confirm: true` diblokir sampai
   top-up selesai.

Status uji (17 Des 2026): draf live terverifikasi — Dompet terpilih di
halaman ulasan, total dan kekurangan saldo terbaca benar, dan draf top-up
memastikan QRIS tersedia di Pembayaran Online. Pembayaran QRIS beneran
(memindai kode QR) tetap dilakukan pengguna sendiri.

## 🧰 Tools

### Mode browser (web.lalamove.com)

| Tool | Fungsi |
| --- | --- |
| `lalamove_web_login_status` | Cek sesi login di profil persisten |
| `lalamove_web_orders` | Daftar order terbaru |
| `lalamove_web_place_order` | Draf/kirim order, satu atau banyak tujuan, kontak, catatan, tunai/QRIS (Dompet) |
| `lalamove_web_wallet_topup_qris` | Draf/buat top-up saldo Dompet via QRIS, screenshot kode QR |
| `lalamove_web_order_status` | Status live satu order + link pelacakan + screenshot |
| `lalamove_web_driver_chat` | Kirim pesan ke chat driver |

### Mode API resmi v3

| Tool | Fungsi |
| --- | --- |
| `lalamove_status` | Mode server (mock/sandbox/production) dan hub |
| `lalamove_quote` | Quotation harga + stopId tiap titik |
| `lalamove_place_order` | Buat order dari quotationId |
| `lalamove_order_status` | Detail dan status order |
| `lalamove_driver` | Info driver yang ditugaskan |
| `lalamove_cancel_order` | Batalkan order |
| `lalamove_cities` | Kota dan serviceType yang tersedia |
| `lalamove_set_webhook` | Daftarkan URL webhook publik |

Mode API: isi `LALAMOVE_API_KEY`, `LALAMOVE_API_SECRET` (Partner Portal tab
Developers), `LALAMOVE_ENV=sandbox|production`, `LALAMOVE_MARKET=ID`.
Tanpa kredensial server jalan dalam mode mock. Hub menerima webhook di
`POST http://localhost:8787/lalamove/webhook` dan meneruskannya ke websocket
`ws://localhost:8787/ws` (subscribe: `{"type":"subscribe","orderId":"..."}` atau `"*"`).

## 🖥️ Jalan di VPS (tanpa layar)

1. Login dulu di mesin berlayar (`npm run login`), sesi tersimpan di `profile/`.
2. Salin proyek ke VPS **tanpa** `node_modules/` (beda platform), tapi folder
   `profile/` hasil login wajib ikut.
3. Di VPS: `npm install`, lalu `npm start`.
4. Kalau Chrome mengeluh profil terkunci, hapus `SingletonLock`, `SingletonCookie`,
   dan `SingletonSocket` di dalam `profile/` salinan itu.
5. Chrome tidak ketemu? Atur `CHROME_PATH`, atau unduh Chromium Playwright:
   `npx playwright-core install chromium`.

## ⚙️ Konfigurasi

| Env | Default | Keterangan |
| --- | --- | --- |
| `LALAMOVE_WEB_PROFILE` | `profile/` | Folder profil browser persisten |
| `CHROME_PATH` | — | Path executable Chrome/Chromium |
| `LALAMOVE_WEB_HEADLESS` | `1` | `0` untuk melihat browsernya |
| `LALAMOVE_HUB_PORT` | `8787` | Port hub webhook + websocket |
| `LALAMOVE_HUB` | `1` | `0` mematikan hub |
| `LALAMOVE_MOCK` | — | `1` memaksa mode mock API |
| `LALAMOVE_API_KEY` / `LALAMOVE_API_SECRET` | — | Kredensial API resmi |
| `LALAMOVE_ENV` / `LALAMOVE_MARKET` | `sandbox` / `ID` | Lingkungan dan market API |

## 🗂️ Struktur

```
src/
  index.js     # MCP server + definisi tools
  browser.js   # mode browser: order, kontak, multi-tujuan, chat, status live
  address.js   # pengaman pemilihan saran alamat
  lalamove.js  # client API resmi v3
  hub.js       # hub webhook + websocket
  login.mjs    # login manual sekali
test/
  address.mjs  # uji pengaman alamat
  smoke.mjs    # smoke test MCP + webhook + websocket (mock)
```

## ⚠️ Disclaimer

Proyek komunitas, **bukan produk resmi Lalamove** dan tidak berafiliasi dengan
Lalamove. Nama dan logo Lalamove adalah merek dagang pemiliknya, ditampilkan
hanya untuk mengidentifikasi layanan yang diautomasi. Gunakan dengan akun kamu
sendiri dan patuhi Syarat & Ketentuan Lalamove. Mode browser mengautomasi
antarmuka web; perubahan tampilan web.lalamove.com bisa memerlukan penyesuaian.

## 📄 Lisensi

[MIT](LICENSE) © Tanysz

---

<div align="center">

Dibuat dengan ☕ oleh **Tanysz**

</div>
