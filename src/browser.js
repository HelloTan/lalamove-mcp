import { chromium } from 'playwright-core';
import { pickSuggestion, placeConflicts, parseCoordinates, coordinateQuery } from './address.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Mode browser: profil persisten, login manual sekali, MCP menyetir web.lalamove.com.
// Login pertama: jalankan `npm run login` di mesin yang layarnya bisa dilihat.
// Setelah itu cookie sesi tersimpan di folder profile/ di dalam proyek ini
// (atau di LALAMOVE_WEB_PROFILE bila diatur). Folder profile/ jangan dibagikan:
// isinya sesi login kamu.
const PROJECT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROFILE = process.env.LALAMOVE_WEB_PROFILE || path.join(PROJECT_DIR, 'profile');
// Browser yang dipakai, urut prioritas:
// 1. CHROME_PATH — path executable Chrome/Chromium pilihanmu.
// 2. Chrome yang sudah terpasang di mesin (channel "chrome").
// 3. Chromium bawaan Playwright, bila pernah diunduh (`npx playwright-core install chromium`).
const EXEC = process.env.CHROME_PATH || '';
const BASE = 'https://web.lalamove.com';

async function launch(profile, options) {
  if (EXEC) return chromium.launchPersistentContext(profile, { ...options, executablePath: EXEC });
  try {
    return await chromium.launchPersistentContext(profile, { ...options, channel: 'chrome' });
  } catch {
    return chromium.launchPersistentContext(profile, options);
  }
}

export class LalamoveWeb {
  constructor() { this.ctx = null; this.page = null; }
  async ensure() {
    if (this.page && !this.page.isClosed()) return this.page;
    fs.mkdirSync(PROFILE, { recursive: true });
    this.ctx = await launch(PROFILE, {
      headless: process.env.LALAMOVE_WEB_HEADLESS !== '0',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'],
      ignoreDefaultArgs: ['--enable-automation'],
      viewport: { width: 1280, height: 900 },
      locale: 'id-ID',
      ...(process.env.HTTPS_PROXY ? { proxy: (() => { const u = new URL(process.env.HTTPS_PROXY); return { server: `${u.protocol}//${u.host}`, username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) }; })() } : {}),
    });
    this.page = this.ctx.pages()[0] || await this.ctx.newPage();
    return this.page;
  }
  async goto(url = BASE + '/') {
    const page = await this.ensure();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.getByText(/buat order|log in|masuk/i).first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    return page;
  }
  async text(limit = 4000) {
    const page = await this.ensure();
    const t = await page.evaluate(() => document.body?.innerText || '');
    return t.replace(/\n{3,}/g, '\n\n').slice(0, limit);
  }
  async loginStatus() {
    const page = await this.goto();
    const t = await this.text(6000);
    const loggedIn = /buat order|dompet saya|dasbor|pesanan sebelumnya|place order|my wallet|dashboard/i.test(t);
    const loggedOut = !loggedIn && /log in|masuk|sign in/i.test(t);
    return { url: page.url(), loggedIn: !loggedOut, profile: PROFILE, excerpt: t.slice(0, 800) };
  }
  async orders() {
    const page = await this.goto();
    for (const label of ['Catatan', 'Pesanan Sebelumnya', 'Orders', 'Pesanan', 'Riwayat', 'History', 'My Orders']) {
      const el = page.getByText(label, { exact: true }).first();
      if (await el.count().catch(() => 0)) {
        await el.scrollIntoViewIfNeeded().catch(() => {});
        await el.click({ force: true }).catch(() => {});
        await page.waitForTimeout(3500);
        if (!/buat order/i.test(await page.title().catch(() => ''))) break;
      }
    }
    return { url: page.url(), title: await page.title().catch(() => ''), text: await this.text(6000) };
  }
  // Kolom alamat web.lalamove.com adalah <textarea> berplaceholder
  // "Lokasi penjemputan" / "Lokasi pengantaran" (terverifikasi di VPS
  // 16 Des 2026). Ketik alamat, lalu klik saran yang paling cocok.
  // Saran yang menyebut daerah lain yang tidak diminta (mis. alamat
  // tersimpan "Jaya Bersama" di Kosambi, Tangerang untuk jemput di
  // Tambun, Bekasi) ditolak dan tidak diklik: lebih baik draf berhenti
  // dengan daftar kandidat daripada order terkirim salah titik.
  // Hasil: { filled, picked, candidates, reason }.
  async fillAddress(placeholderHints, value, coordinates) {
    const page = await this.ensure();
    const isPickup = placeholderHints.some(h => /pick|jemput|dari|from/i.test(h));
    const ph = isPickup ? 'Lokasi penjemputan' : 'Lokasi pengantaran';
    const box = page.locator(`textarea[placeholder="${ph}"]`).first();
    if (!(await box.count().catch(() => 0))) {
      return { filled: false, picked: null, candidates: [], reason: `Kolom ${ph} tidak ketemu di halaman.` };
    }
    const coords = parseCoordinates(coordinates);
    // Ketik satu query, kumpulkan saran <li> beserta atribut datanya
    // (kalau Lalamove menaruh lat/lng di atribut, itu ikut terekam buat
    // verifikasi jarak; teks saja tidak membuktikan titiknya persis).
    const search = async (query) => {
      await box.click({ timeout: 8000 }).catch(() => {});
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Backspace').catch(() => {});
      await page.keyboard.type(query, { delay: 40 });
      await page.waitForTimeout(3500);
      return page.evaluate(() =>
        [...document.querySelectorAll('li')]
          .map((e, index) => ({
            index,
            text: (e.innerText || '').trim(),
            data: Object.fromEntries([...e.attributes]
              .filter(a => /^data-|lat|lng|lon/i.test(a.name))
              .map(a => [a.name, a.value.slice(0, 120)])),
          }))
          .filter(x => x.text.length > 25 && /indonesia/i.test(x.text))
      ).catch(() => []);
    };
    const judge = (items) => {
      const { ok, best, ranked } = pickSuggestion(value, items.map(x => x.text));
      return { ok, best, candidates: ranked.map(r => ({
        text: r.suggestion.slice(0, 160), score: r.score,
        matched: r.matched, conflicts: r.conflicts,
        data: items.find(x => x.text === r.suggestion)?.data || {},
      })) };
    };
    // Koordinat share location adalah patokan: cari pakai koordinatnya
    // dulu. Saran hasil pencarian koordinat yang juga cocok dengan alamat
    // yang diminta = titik terverifikasi koordinat. Kalau tidak ada,
    // jatuh ke pencarian alamat teks, tapi hasilnya ditandai belum
    // terverifikasi koordinat dan confirm diblokir (lihat placeOrder),
    // supaya titik hasil tebak alamat tidak terkirim diam-diam.
    let items = [], judged = null, coordinateVerified = false, coordinateCandidates = [];
    if (coords) {
      items = await search(coordinateQuery(coords));
      judged = judge(items);
      coordinateCandidates = judged.candidates;
      console.error(`[fillAddress] ${ph} koordinat ${coordinateQuery(coords)} kandidat:`,
        JSON.stringify(coordinateCandidates));
      if (judged.ok) coordinateVerified = true;
    }
    if (!coordinateVerified) {
      items = await search(value);
      judged = judge(items);
    }
    const { ok, best, candidates } = judged;
    console.error(`[fillAddress] ${ph} "${value}" kandidat:`, JSON.stringify(candidates));
    if (!ok) {
      const reason = !best
        ? 'Tidak ada saran alamat yang muncul.'
        : best.conflicts.length
          ? `Saran terbaik menunjuk daerah lain (${best.conflicts.join(', ')}), tidak diklik.`
          : 'Saran alamat yang muncul kurang cocok dengan alamat yang diminta, tidak diklik.';
      console.error(`[fillAddress] ${ph} ditolak: ${reason}`);
      return { filled: false, picked: null, candidates, reason,
        requestedCoordinates: coords, coordinateVerified, coordinateCandidates };
    }
    const target = items.find(x => x.text === best.suggestion);
    await page.locator('li').nth(target.index).click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(800);
    const stillOpen = await page.evaluate(() =>
      [...document.querySelectorAll('li')].filter(e => /indonesia/i.test(e.innerText || '') && e.offsetParent).length > 3).catch(() => false);
    if (stillOpen) {
      await page.keyboard.press('ArrowDown').catch(() => {});
      await page.keyboard.press('Enter').catch(() => {});
      await page.waitForTimeout(1200);
    }
    const picked = best.suggestion.slice(0, 160);
    console.error(`[fillAddress] ${ph} "${value}" saran terpilih: ${picked}`,
      coords ? `koordinat diminta ${coordinateQuery(coords)} terverifikasi=${coordinateVerified}` : '');
    await page.waitForTimeout(1800);
    return { filled: true, picked, candidates, reason: null,
      requestedCoordinates: coords, coordinateVerified, coordinateCandidates };
  }
  // Pilih metode pembayaran di halaman order. QRIS: cari opsi berlabel QRIS
  // (kadang di dalam menu metode pembayaran/e-wallet), klik, dan laporkan
  // apakah opsi itu ketemu. Tunai: opsi Cash/Tunai dibayar pengirim.
  // Klik teks pertama yang BENAR-BENAR terlihat (bukan elemen tersembunyi
  // yang count-nya > 0 tapi kliknya gagal diam-diam).
  async clickVisibleText(page, label) {
    const els = page.getByText(label, { exact: false });
    const n = Math.min(await els.count().catch(() => 0), 12);
    for (let i = 0; i < n; i++) {
      const el = els.nth(i);
      if (await el.isVisible().catch(() => false)) {
        await el.scrollIntoViewIfNeeded().catch(() => {});
        const clicked = await el.click({ timeout: 5000 }).then(() => true).catch(() => false);
        if (clicked) return true;
      }
    }
    return false;
  }
  async clickExactText(page, label) {
    const els = page.getByText(label, { exact: true });
    const n = Math.min(await els.count().catch(() => 0), 12);
    for (let i = 0; i < n; i++) {
      const el = els.nth(i);
      if (await el.isVisible().catch(() => false)) {
        await el.scrollIntoViewIfNeeded().catch(() => {});
        const clicked = await el.click({ timeout: 5000 }).then(() => true).catch(() => false);
        if (clicked) return true;
      }
    }
    return false;
  }
  // "Rp43.742" -> 43742; null bila tidak ketemu.
  parseRupiah(text) {
    const m = String(text || '').match(/Rp\s?([\d.]+)/);
    return m ? Number(m[1].replace(/\./g, '')) : null;
  }
  // Teks pendek terlihat berbau pembayaran, buat diagnosis bila opsi
  // yang dicari tidak ketemu (label aslinya jadi ketahuan dari hasil).
  async paymentCandidates(page) {
    return page.evaluate(() => {
      const seen = new Set(); const out = [];
      for (const el of document.querySelectorAll('button, [role="button"], [role="radio"], label, li, div, span')) {
        const t = (el.innerText || '').trim().replace(/\s+/g, ' ');
        if (!t || t.length > 60 || seen.has(t)) continue;
        if (!/bayar|pembayaran|payment|tunai|cash|qris|e-?wallet|dompet|saldo|wallet/i.test(t)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        seen.add(t); out.push(t);
        if (out.length >= 25) break;
      }
      return out;
    }).catch(() => []);
  }
  // Pilih metode pembayaran di halaman ULASAN (confirmation), bukan di
  // halaman order: di sana bagian "Pembayaran" menampilkan metode aktif
  // (default "Uang tunai") + tombol "Perubahan" yang membuka menu berisi
  // persis dua opsi: "Dompet" (saldo, dengan nominalnya) dan "Uang tunai"
  // (terverifikasi live di VPS 17 Des 2026). QRIS tidak ada sebagai opsi
  // bayar order langsung; QRIS adalah metode TOP-UP Dompet (Dompet saya >
  // Top Up > Pembayaran Online: QRIS/Transfer Bank/OVO/kartu). Jadi
  // paymentMethod "qris" berarti: bayar order pakai Dompet yang saldonya
  // diisi via QRIS (tool lalamove_web_wallet_topup_qris). Bila suatu saat
  // opsi QRIS langsung muncul di menu, opsi itu yang dipilih.
  // Hasil qris: { selected, label:'Dompet'|'QRIS', walletBalance, total,
  // shortfall, needsTopup } — shortfall>0 memblokir confirm.
  async selectPayment(method = 'cash') {
    const page = await this.ensure();
    const reviewText = await this.text(16000);
    const total = this.parseRupiah((reviewText.match(/Total\s*\n?(Rp[\d.]+)/) || [])[1]);
    const activeNow = () => this.text(16000).then(t =>
      (t.match(/Pembayaran\s*\n([^\n]+)/) || [])[1]?.trim() || null);
    // Buka menu metode pembayaran dari tombol "Perubahan".
    let menuOpen = false;
    if (await this.clickExactText(page, 'Perubahan')) {
      await page.waitForTimeout(2500);
      menuOpen = /Metode pembayaran/.test(await this.text(16000));
    }
    if (!menuOpen) {
      const active = await activeNow();
      if (method === 'cash' && /tunai|cash/i.test(active || '')) {
        return { method, selected: true, label: active, total, verified: 'review' };
      }
      return { method, selected: false, label: null, total, active,
        candidates: await this.paymentCandidates(page) };
    }
    const menuText = await this.text(16000);
    if (method === 'qris') {
      // QRIS langsung, bila Lalamove menampilkannya suatu saat.
      if (await this.clickExactText(page, 'QRIS')) {
        await page.waitForTimeout(2000);
        const active = await activeNow();
        return { method, selected: /qris/i.test(active || ''), label: 'QRIS',
          qrisDirect: true, total, active, verified: 'review' };
      }
      const walletBalance = this.parseRupiah(
        (menuText.match(/Dompet\s*\n(Rp[\d.]+)/) || [])[1]);
      // Klik persis "Dompet" di menu — BUKAN "Dompet saya" di navigasi atas.
      if (!(await this.clickExactText(page, 'Dompet'))) {
        return { method, selected: false, label: null, total, walletBalance,
          candidates: await this.paymentCandidates(page) };
      }
      await page.waitForTimeout(2500);
      const active = await activeNow();
      const shortfall = (total != null && walletBalance != null)
        ? Math.max(total - walletBalance, 0) : null;
      return { method, selected: /^dompet$/i.test(active || ''), label: 'Dompet',
        qrisDirect: false, via: 'Dompet (saldo top-up QRIS)',
        walletBalance, total, shortfall, needsTopup: shortfall == null ? null : shortfall > 0,
        active, verified: 'review' };
    }
    // Tunai: klik persis "Uang tunai" di menu lalu verifikasi di ulasan.
    if (await this.clickExactText(page, 'Uang tunai')) {
      await page.waitForTimeout(2500);
      const active = await activeNow();
      return { method, selected: /tunai|cash/i.test(active || ''), label: active,
        total, verified: 'review' };
    }
    const active = await activeNow();
    return { method, selected: /tunai|cash/i.test(active || ''), label: active,
      total, verified: 'review' };
  }
  // Top-up saldo Dompet via QRIS. Draf (confirm=false): buka modal Top-up,
  // pilih nominal preset, Lanjut, dan verifikasi metode "Pembayaran Online"
  // menyebut QRIS — berhenti di situ, tidak membuat pembayaran.
  // confirm=true: lanjut klik Pembayaran Online > Top up, pilih QRIS di
  // halaman pembayaran, dan simpan screenshot kode QR-nya untuk dipindai
  // pengguna. Hanya boleh setelah pengguna menyetujui nominal persisnya.
  async walletTopupQris({ amount = 50000, confirm = false } = {}) {
    const presets = [50000, 250000, 500000, 1000000, 5000000, 10000000];
    if (!presets.includes(amount)) {
      return { stage: 'blocked', amount,
        reason: `Nominal top-up harus salah satu preset Lalamove: ${presets.join(', ')}.` };
    }
    const page = await this.goto(BASE + '/wallet/balance-history?type=prepaid&page=1&max=10#modal=topup');
    await page.waitForTimeout(4000);
    const balanceBefore = this.parseRupiah(
      ((await this.text(8000)).match(/Saldo dompet bisnis\s*\n(Rp[\d.]+)/) || [])[1]);
    const label = 'Rp' + amount.toLocaleString('id-ID');
    const amt = page.getByText(label, { exact: true }).last();
    if (!(await amt.count().catch(() => 0))) {
      return { stage: 'blocked', amount, balanceBefore,
        reason: `Nominal ${label} tidak ketemu di modal Top-up.`,
        excerpt: (await this.text(8000)).slice(-1200) };
    }
    await amt.click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1200);
    await page.getByText('Lanjut', { exact: true }).last()
      .click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(4500);
    const methods = await this.text(16000);
    const qrisAvailable = /Pembayaran Online/.test(methods) && /QRIS/.test(methods);
    const dir = path.join(PROJECT_DIR, 'qris');
    fs.mkdirSync(dir, { recursive: true });
    const shotFile = path.join(dir, `topup-${confirm ? 'qr' : 'methods'}-${Date.now()}.png`);
    await page.screenshot({ path: shotFile }).catch(() => {});
    if (!confirm) {
      return { stage: 'draft', amount, balanceBefore, qrisAvailable,
        screenshot: fs.existsSync(shotFile) ? shotFile : null,
        excerpt: methods.slice(-800) };
    }
    if (!qrisAvailable) {
      return { stage: 'blocked', amount, balanceBefore, qrisAvailable,
        reason: 'Metode Pembayaran Online/QRIS tidak tampil, top-up tidak dilanjutkan.',
        screenshot: fs.existsSync(shotFile) ? shotFile : null };
    }
    await this.clickExactText(page, 'Pembayaran Online');
    await page.waitForTimeout(1500);
    await page.getByText('Top up', { exact: true }).last()
      .click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(7000);
    // Modal pembayaran adalah iframe gateway (hpay-...lalamove.com);
    // baris QRIS ada di dalam frame itu, bukan di dokumen utama.
    const payFrame = page.frames().find(f => /hpay/i.test(f.url()));
    const scopes = payFrame ? [payFrame, page] : [page];
    for (const scope of scopes) {
      let clicked = false;
      for (const l of ['QRIS', 'QR Code']) {
        const row = scope.getByText(l, { exact: true }).first();
        if (await row.count().catch(() => 0)) {
          await row.click({ timeout: 8000, force: true }).catch(() => {});
          await page.waitForTimeout(7000);
          clicked = true;
          break;
        }
      }
      if (clicked) break;
    }
    const qr = await this.captureQris();
    const frameText = payFrame
      ? await payFrame.evaluate(() => document.body?.innerText || '').catch(() => '')
      : '';
    const t = await this.text(12000);
    return { stage: 'awaiting_payment', amount, balanceBefore, qrisAvailable,
      qrScreenshot: qr.qrScreenshot, url: page.url(),
      excerpt: (frameText + '\n' + t).slice(-2000) };
  }
  // Setelah order QRIS dikirim, halaman biasanya menampilkan kode QR untuk
  // dipindai. Simpan screenshot-nya dan ambil teks nominal/batas waktunya.
  async captureQris() {
    const page = await this.ensure();
    const dir = path.join(PROJECT_DIR, 'qris');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `qris-${Date.now()}.png`);
    const qrImg = page.locator('img[src*="qr" i], canvas, [class*="qr" i] img').first();
    let shot = null;
    if (await qrImg.count().catch(() => 0)) {
      await qrImg.screenshot({ path: file }).catch(() => {});
      if (fs.existsSync(file)) shot = file;
    }
    if (!shot) { await page.screenshot({ path: file }).catch(() => {}); if (fs.existsSync(file)) shot = file; }
    const t = await this.text(6000);
    return { qrScreenshot: shot, excerpt: t.slice(0, 1200) };
  }
  // Panel detail titik yang baru dipilih berisi kolom Nama dan Nomor
  // Ponsel (+62, placeholder "812 345 678") plus tombol Simpan
  // (terverifikasi di VPS 16 Des 2026). Isi kontak titik itu lalu Simpan,
  // supaya driver pegang nama/nomor pengirim dan penerima, bukan cuma
  // alamatnya. Hasil: { filled, name, phone } atau { filled:false, reason }.
  async fillStopContact({ name, phone } = {}) {
    const page = await this.ensure();
    if (!name && !phone) return { filled: false, skipped: true };
    await page.waitForTimeout(1000);
    const idx = await page.evaluate(() => {
      const fields = [...document.querySelectorAll('input, textarea')];
      const phoneIdx = fields.findIndex(e =>
        (e.placeholder || '').includes('812 345') && (e.offsetWidth || e.offsetHeight));
      return { phoneIdx, nameIdx: phoneIdx - 1 };
    }).catch(() => ({ phoneIdx: -1, nameIdx: -1 }));
    if (idx.phoneIdx < 0) {
      return { filled: false, reason: 'Kolom kontak (Nama/Nomor Ponsel) tidak ketemu di panel detail titik.' };
    }
    const fields = page.locator('input, textarea');
    if (name) {
      await fields.nth(idx.nameIdx).click({ timeout: 5000 }).catch(() => {});
      await fields.nth(idx.nameIdx).fill(name).catch(() => {});
    }
    let localPhone = '';
    if (phone) {
      // Kolomnya sudah berawalan +62: kirim nomor lokal tanpa 62/0 di depan.
      localPhone = String(phone).replace(/[^\d]/g, '').replace(/^62/, '').replace(/^0/, '');
      await fields.nth(idx.phoneIdx).click({ timeout: 5000 }).catch(() => {});
      await fields.nth(idx.phoneIdx).fill(localPhone).catch(() => {});
    }
    await page.waitForTimeout(600);
    const readBack = await page.evaluate(({ nameIdx, phoneIdx }) => {
      const fields = [...document.querySelectorAll('input, textarea')];
      return { name: fields[nameIdx]?.value || '', phone: fields[phoneIdx]?.value || '' };
    }, idx).catch(() => ({ name: '', phone: '' }));
    const okName = !name || readBack.name.trim() === name.trim();
    const okPhone = !phone || readBack.phone.replace(/[^\d]/g, '').endsWith(localPhone.slice(-9));
    console.error('[fillStopContact]', JSON.stringify({ name, phone: localPhone, readBack, okName, okPhone }));
    await page.getByRole('button', { name: 'Simpan' }).first().click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(1800);
    return okName && okPhone
      ? { filled: true, name: readBack.name, phone: readBack.phone }
      : { filled: false, reason: `Kontak tidak terbaca kembali persis (nama="${readBack.name}", ponsel="${readBack.phone}").` };
  }
  // Mengisi draf order dan berhenti di ringkasan harga. Pengiriman final hanya
  // bila confirm=true (persetujuan pengguna atas harga/titik persisnya).
  // paymentMethod: 'cash' (tunai di pengirim, default) atau 'qris'.
  // senderName/senderPhone/recipientName/recipientPhone/driverNote opsional;
  // bila diminta tetapi gagal terisi, confirm=true diblokir.
  // dropoffs: array tujuan [{ address, name, phone }] untuk order
  // multi-tujuan (tombol "Tambahkan tujuan", maks 20 perhentian;
  // terverifikasi di VPS 16 Des 2026: tujuan sebelumnya berubah jadi
  // "Lokasi tengah perhentian" dan kolom "Lokasi pengantaran" baru
  // muncul). Tanpa dropoffs, dropoffAddress+recipientName/Phone lama
  // tetap jalan sebagai satu tujuan.
  async placeOrder({ pickupAddress, pickupCoordinates, dropoffAddress, dropoffCoordinates, dropoffs,
    confirm = false, paymentMethod = 'cash', allowUnverifiedCoordinates = false,
    senderName, senderPhone, recipientName, recipientPhone, driverNote }) {
    const stops = (Array.isArray(dropoffs) && dropoffs.length)
      ? dropoffs
      : [{ address: dropoffAddress, coordinates: dropoffCoordinates,
           name: recipientName, phone: recipientPhone }];
    console.error('[placeOrder] goto, tujuan:', stops.length);
    const page = await this.goto();
    console.error('[placeOrder] isi jemput');
    const a = await this.fillAddress(['pick', 'jemput', 'dari', 'from'], pickupAddress, pickupCoordinates);
    console.error('[placeOrder] kontak pengirim', a.filled);
    const senderContact = a.filled
      ? await this.fillStopContact({ name: senderName, phone: senderPhone })
      : { filled: false, reason: 'Titik jemput belum terisi.' };
    const dropoffResults = [];
    for (let i = 0; i < stops.length; i++) {
      const stop = stops[i];
      console.error(`[placeOrder] isi antar ${i + 1}/${stops.length}`, stop.address);
      const filled = await this.fillAddress(['drop', 'antar', 'tujuan', 'to', 'destination'], stop.address, stop.coordinates);
      const contact = filled.filled
        ? await this.fillStopContact({ name: stop.name, phone: stop.phone })
        : { filled: false, reason: 'Titik antar belum terisi.' };
      dropoffResults.push({ ...filled, contact, requested: stop });
      console.error(`[placeOrder] antar ${i + 1}`, filled.filled, filled.picked || filled.reason,
        'kontak', contact.filled);
      if (i < stops.length - 1) {
        if (!filled.filled) break;
        const add = page.getByText('Tambahkan tujuan').first();
        if (!(await add.count().catch(() => 0))) {
          dropoffResults.push({ filled: false, reason: 'Tombol "Tambahkan tujuan" tidak ketemu.', requested: stops[i + 1] });
          break;
        }
        await add.click({ timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(2500);
      }
    }
    const b = dropoffResults[dropoffResults.length - 1] || { filled: false };
    const allDropoffsFilled = dropoffResults.length === stops.length
      && dropoffResults.every(r => r.filled);
    const recipientContact = dropoffResults[0]?.contact || { filled: false };
    await page.waitForTimeout(1200);
    // Bila panel detail masih terbuka (kontak tidak diminta), Simpan dulu.
    await page.getByRole('button', { name: 'Simpan' }).first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(2000);
    // Pilih armada Motor (default pengguna) dari daftar jenis kendaraan.
    console.error('[placeOrder] pilih motor');
    await page.locator('[role="option"]').filter({ hasText: 'Motor' }).first()
      .click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(4000);
    // Layanan Prioritas (default pengguna), lalu Lanjut ke ulasan pesanan.
    // Metode pembayaran dipilih DI halaman ulasan (menu "Perubahan"),
    // bukan di halaman order — di halaman order tidak ada pemilihnya.
    await page.evaluate(() => {
      const el = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && e.textContent.trim() === 'Prioritas');
      let x = el;
      for (let i = 0; i < 4 && x; i++) { x.click?.(); x = x.parentElement; }
    }).catch(() => {});
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: /Lanjut/ }).first().click({ timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(4000);
    console.error('[placeOrder] pilih bayar di ulasan');
    const payment = await this.selectPayment(paymentMethod);
    const before = await this.text(12000);
    // Halaman ulasan: catatan untuk driver + nomor ponsel kontak order.
    let note = { filled: false, skipped: !driverNote };
    if (driverNote) {
      const noteBox = page.locator('textarea[placeholder*="catatan" i]').first();
      if (await noteBox.count().catch(() => 0)) {
        await noteBox.click({ timeout: 5000 }).catch(() => {});
        await noteBox.fill(driverNote).catch(() => {});
        await page.waitForTimeout(600);
        const value = await noteBox.inputValue().catch(() => '');
        note = value.trim() === driverNote.trim()
          ? { filled: true, value }
          : { filled: false, reason: `Catatan driver tidak terbaca kembali persis ("${value}").` };
      } else {
        note = { filled: false, reason: 'Kolom catatan untuk driver tidak ketemu di halaman ulasan.' };
      }
      console.error('[placeOrder] catatan driver', JSON.stringify(note));
    }
    if (senderPhone) {
      const phoneBox = page.locator('input[placeholder*="812 345"]').first();
      if (await phoneBox.count().catch(() => 0)) {
        const current = await phoneBox.inputValue().catch(() => '');
        if (!current.replace(/[^\d]/g, '')) {
          const localPhone = String(senderPhone).replace(/[^\d]/g, '').replace(/^62/, '').replace(/^0/, '');
          await phoneBox.click({ timeout: 5000 }).catch(() => {});
          await phoneBox.fill(localPhone).catch(() => {});
          await page.waitForTimeout(600);
        }
      }
    }
    const review = await this.text(12000);
    console.error('[placeOrder] ulasan:', /Ulasan Pesanan/.test(review), (review.match(/Total\s*\n?(Rp[\d.]+)/) || [])[1] || '');
    // Cek silang ulasan: nama daerah yang muncul di halaman tetapi tidak
    // ada di alamat jemput/antar yang diminta berarti titik yang terkunci
    // bukan titik yang diminta (kasus Kosambi, Tangerang 16 Des 2026).
    const conflicts = placeConflicts(review, [pickupAddress, ...stops.map(s => s.address)]);
    const detail = {
      total: payment.total ?? this.parseRupiah((review.match(/Total\s*\n?(Rp[\d.]+)/) || [])[1]),
      filledPickup: a.filled, filledDropoff: allDropoffsFilled,
      pickup: a, dropoff: b, dropoffs: dropoffResults, placeConflicts: conflicts,
      senderContact, recipientContact, driverNote: note,
    };
    if (!confirm) return { stage: 'draft', ...detail, payment, url: page.url(), excerpt: review.slice(-3000) };
    // Pengaman: jangan pernah mengirim order bila titik belum terisi, metode
    // bayar yang diminta (mis. QRIS) tidak benar-benar terpilih di halaman,
    // atau kontak/catatan yang diminta gagal terisi.
    const badStop = dropoffResults.find(r =>
      (r.requested?.name || r.requested?.phone) && !r.contact?.filled);
    const unverifiedCoord = allowUnverifiedCoordinates ? [] : [
      ...(pickupCoordinates && !a.coordinateVerified ? ['jemput'] : []),
      ...dropoffResults.filter(r => r.requested?.coordinates && !r.coordinateVerified)
        .map(r => `antar "${r.requested.address}"`),
    ];
    const coordinateProblem = unverifiedCoord.length
      ? `Koordinat share location titik ${unverifiedCoord.join(', ')} belum terverifikasi: saran Lalamove dari pencarian koordinat tidak cocok dengan alamat yang diminta, jadi titik terkunci masih hasil pencarian alamat teks yang bisa melenceng. Tunjukkan draf + kandidat koordinatnya ke pengguna; hanya lanjut dengan allowUnverifiedCoordinates=true setelah pengguna menyetujui titik itu persis.`
      : null;
    const contactProblem = coordinateProblem || ((senderName || senderPhone) && !senderContact.filled
      ? `Kontak pengirim gagal terisi (${senderContact.reason || 'tidak diketahui'}), order tidak dikirim.`
      : badStop
        ? `Kontak penerima tujuan "${badStop.requested.address}" gagal terisi (${badStop.contact.reason || 'tidak diketahui'}), order tidak dikirim.`
        : driverNote && !note.filled
          ? `Catatan driver gagal terisi (${note.reason || 'tidak diketahui'}), order tidak dikirim.`
          : null);
    if (!a.filled || !allDropoffsFilled || conflicts.length || !payment.selected || payment.needsTopup || contactProblem) {
      return {
        stage: 'blocked', ...detail, payment, url: page.url(),
        reason: contactProblem || (payment.needsTopup
          ? `Saldo Dompet Rp${(payment.walletBalance ?? 0).toLocaleString('id-ID')} kurang Rp${payment.shortfall.toLocaleString('id-ID')} dari total Rp${payment.total.toLocaleString('id-ID')}; top-up dulu via QRIS (lalamove_web_wallet_topup_qris), order tidak dikirim.`
          : !payment.selected
          ? `Metode bayar ${paymentMethod} tidak ketemu/terpilih di halaman, order tidak dikirim.`
          : conflicts.length
            ? `Ulasan pesanan menyebut daerah yang tidak diminta (${conflicts.join(', ')}), titik terkunci diduga salah, order tidak dikirim.`
            : `Titik jemput/antar belum terisi dengan saran yang cocok (${a.reason || b.reason || 'tidak diketahui'}), order tidak dikirim.`),
        excerpt: before.slice(-3000),
      };
    }
    for (const label of ['Buat Order', 'Place order', 'Pesan sekarang', 'Buat pesanan', 'Order now', 'Confirm']) {
      const btn = page.getByRole('button', { name: new RegExp(label, 'i') }).first();
      if (await btn.count().catch(() => 0)) { await btn.click().catch(() => {}); break; }
    }
    await page.waitForTimeout(6000);
    const after = await this.text(16000);
    let share = after.match(/https?:\/\/\S*(share|track)\S*/i)?.[0] || null;
    if (!share) share = await this.grabShareLink().catch(() => null);
    const result = { stage: 'submitted', ...detail, payment, url: page.url(), shareLink: share, excerpt: after.slice(-3500) };
    if (paymentMethod === 'qris' && payment.qrisDirect) Object.assign(result, await this.captureQris());
    return result;
  }
  // Klik "Salin Tautan Pelacakan" di panel detail order lalu baca
  // clipboard browser (izin clipboard diberikan ke origin Lalamove).
  async grabShareLink() {
    const page = await this.ensure();
    await this.ctx?.grantPermissions(['clipboard-read', 'clipboard-write'],
      { origin: BASE }).catch(() => {});
    const btn = page.getByText('Salin Tautan Pelacakan').first();
    if (!(await btn.count().catch(() => 0))) return null;
    await btn.click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    return /share\.lalamove\.com/.test(clip) ? clip.trim() : null;
  }
  // Status live satu order: buka daftar pesanan, klik order-nya, ambil
  // teks panel detail + link pelacakan + screenshot panelnya.
  async orderStatus(orderId, screenshotFile) {
    const page = await this.goto(BASE + '/orders?current=1');
    await page.waitForTimeout(4000);
    const row = page.getByText(String(orderId)).first();
    if (!(await row.count().catch(() => 0))) {
      return { found: false, orderId, excerpt: (await this.text(4000)).slice(0, 2000) };
    }
    await row.click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(4000);
    const shareLink = await this.grabShareLink().catch(() => null);
    let shot = null;
    if (screenshotFile) {
      await page.screenshot({ path: screenshotFile }).catch(() => {});
      if (fs.existsSync(screenshotFile)) shot = screenshotFile;
    }
    const t = await this.text(16000);
    return { found: true, orderId, shareLink, screenshot: shot, excerpt: t.slice(-3500) };
  }
  // Kirim pesan ke chat driver satu order. Kolom chat adalah
  // contenteditable <span> (terverifikasi di VPS 16 Des 2026), bukan
  // input/textarea. Hasil berisi teks panel sesudah kirim untuk verifikasi.
  async driverChat(orderId, message) {
    const page = await this.goto(BASE + '/orders?current=1');
    await page.waitForTimeout(4000);
    const row = page.getByText(String(orderId)).first();
    if (!(await row.count().catch(() => 0))) return { sent: false, reason: 'Order tidak ketemu di daftar.' };
    await row.click({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(4000);
    // Toast hitam "Baru! Anda sekarang akan menerima bukti pengambilan"
    // menutupi tombol chat: tutup dulu bila ada.
    await page.evaluate(() => {
      const toast = [...document.querySelectorAll('*')]
        .find(e => e.children.length === 0 && /bukti pengambilan/.test(e.textContent || ''));
      let x = toast;
      for (let i = 0; i < 6 && x; i++) {
        const close = [...x.querySelectorAll('button, [role="button"], svg')]
          .find(el => (el.textContent || '').trim() === '×' || el.tagName === 'svg');
        if (close) { close.click?.(); break; }
        x = x.parentElement;
      }
    }).catch(() => {});
    await page.waitForTimeout(800);
    const chatBtn = page.getByText('Mengobrol dengan Pengemudi').first();
    if (await chatBtn.count().catch(() => 0)) {
      await chatBtn.scrollIntoViewIfNeeded().catch(() => {});
      await chatBtn.click({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(3500);
    }
    const box = page.locator('[contenteditable="true"], [contenteditable=""]').last();
    if (!(await box.count().catch(() => 0))) {
      return { sent: false, reason: 'Kolom chat driver tidak ketemu.', excerpt: (await this.text(8000)).slice(-2000) };
    }
    await box.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(800);
    await box.click({ timeout: 8000, force: true }).catch(() => {});
    await box.evaluate(e => e.focus()).catch(() => {});
    await page.keyboard.type(message, { delay: 20 });
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3500);
    const t = await this.text(30000);
    const at = t.indexOf(message.slice(0, 40));
    return { sent: at >= 0, message, excerpt: at >= 0 ? t.slice(Math.max(0, at - 800), at + 800) : t.slice(-2500) };
  }
  async screenshot(file) {
    const page = await this.ensure();
    await page.screenshot({ path: file });
    return file;
  }
  async close() { await this.ctx?.close().catch(() => {}); this.ctx = null; this.page = null; }
}
