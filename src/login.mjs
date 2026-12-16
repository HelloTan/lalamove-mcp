#!/usr/bin/env node
// Login manual sekali: buka browser berlayar dengan profil persisten yang sama
// dengan mode browser MCP, login ke Lalamove, lalu tekan Enter di terminal.
// Browser ditutup rapi (bukan Ctrl+C) supaya cookie sesi benar-benar
// tersimpan di profile/ dan tidak ada file kunci profil yang tertinggal
// saat folder itu disalin ke VPS.
import readline from 'node:readline';

process.env.LALAMOVE_WEB_HEADLESS = '0';
const { LalamoveWeb } = await import('./browser.js');
const web = new LalamoveWeb();
const page = await web.goto('https://web.lalamove.com/');
console.log('Browser terbuka di', page.url());
console.log('Silakan login manual (email + password Lalamove, jangan tombol Google');
console.log('kalau Google menolak browser ini). Setelah halaman order/akun tampil,');
console.log('balik ke terminal ini lalu tekan Enter. Jangan Ctrl+C.');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
await new Promise((resolve) => rl.question('Sudah login? Tekan Enter untuk menyimpan sesi... ', resolve));
rl.close();

try {
  const status = await web.loginStatus();
  if (status.loggedIn) {
    console.log('Login terdeteksi. Sesi disimpan, browser ditutup rapi.');
  } else {
    console.log('PERINGATAN: halaman masih terlihat seperti belum login.');
    console.log('Sesi tetap disimpan apa adanya; kalau di VPS nanti statusnya');
    console.log('belum login, ulangi npm run login di mesin ini.');
  }
} catch {
  console.log('Tidak bisa memastikan status login; sesi disimpan apa adanya.');
}
await web.close();
console.log('Selesai. Folder profile/ sekarang siap disalin ke VPS.');
