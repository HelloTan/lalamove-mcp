#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { LalamoveClient } from './lalamove.js';
import { createHub } from './hub.js';
import { LalamoveWeb } from './browser.js';

const client = new LalamoveClient();
const hubPort = Number(process.env.LALAMOVE_HUB_PORT || 8787);
const hub = createHub({ port: hubPort, apiSecret: process.env.LALAMOVE_API_SECRET || '' });
if (process.env.LALAMOVE_HUB !== '0') {
  hub.listen()
    .then((p) => console.error(`[lalamove-mcp] webhook+ws hub di http://localhost:${p} (webhook /lalamove/webhook, ws /ws) mock=${client.mock}`))
    .catch((e) => console.error(`[lalamove-mcp] hub gagal jalan di port ${hubPort} (${e.code || e.message}); MCP tetap jalan, ganti LALAMOVE_HUB_PORT bila perlu`));
}

const stop = z.object({
  coordinates: z.object({ lat: z.string(), lng: z.string() }),
  address: z.string(),
});
const contact = z.object({ stopId: z.string(), name: z.string(), phone: z.string() });
const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const guard = (fn) => async (args) => {
  try { return ok(await fn(args)); }
  catch (e) { return { isError: true, content: [{ type: 'text', text: String(e.message || e) }] }; }
};

const server = new McpServer({ name: 'lalamove-mcp', version: '0.1.0' });

server.tool('lalamove_status', 'Status server: mode mock/sandbox/production, market, hub websocket', {}, guard(async () => ({
  mock: client.mock, env: client.envName, market: client.market,
  hub: process.env.LALAMOVE_HUB === '0' ? null : { webhook: `http://localhost:${hubPort}/lalamove/webhook`, websocket: `ws://localhost:${hubPort}/ws` },
})));

server.tool('lalamove_quote', 'Minta quotation harga Lalamove (default armada MOTORCYCLE). Hasil berisi quotationId yang berlaku ±5 menit dan stopId tiap titik.',
  { pickup: stop, dropoffs: z.array(stop).min(1), serviceType: z.string().default('MOTORCYCLE'),
    scheduleAt: z.string().optional(), specialRequests: z.array(z.string()).optional() },
  guard((a) => client.quote(a)));

server.tool('lalamove_place_order', 'Buat order dari quotationId. INI MEMBELANJAKAN SALDO: hanya panggil setelah pengguna menyetujui harga dan titik jemput/antar persisnya.',
  { quotationId: z.string(), sender: contact, recipients: z.array(contact.extend({ remarks: z.string().optional() })).min(1),
    isPODEnabled: z.boolean().default(false) },
  guard(async (a) => { const o = await client.placeOrder(a); hub.broadcast({ type: 'order_placed', orderId: o.orderId, status: o.status, ts: new Date().toISOString(), raw: o }); return o; }));

server.tool('lalamove_order_status', 'Detail dan status order', { orderId: z.string() }, guard((a) => client.orderDetails(a.orderId)));
server.tool('lalamove_driver', 'Info driver yang ditugaskan ke order', { orderId: z.string(), driverId: z.string() },
  guard((a) => client.driverDetails(a.orderId, a.driverId)));
server.tool('lalamove_cancel_order', 'Batalkan order. Hanya setelah pengguna menyetujui pembatalan persisnya.', { orderId: z.string() },
  guard(async (a) => { const o = await client.cancelOrder(a.orderId); hub.broadcast({ type: 'order_canceled', orderId: a.orderId, ts: new Date().toISOString(), raw: o }); return o; }));
server.tool('lalamove_cities', 'Daftar kota dan serviceType yang tersedia di market ini', {}, guard(() => client.cities()));
server.tool('lalamove_set_webhook', 'Daftarkan URL webhook publik ke Lalamove agar update status masuk ke hub websocket ini', { url: z.string().url() },
  guard((a) => client.setWebhook(a.url)));

// Mode browser: profil persisten web.lalamove.com (login manual sekali via src/login.mjs)
const web = new LalamoveWeb();
server.tool('lalamove_web_login_status', 'Cek apakah sesi web.lalamove.com di profil persisten sudah login', {},
  guard(() => web.loginStatus()));
server.tool('lalamove_web_orders', 'Buka halaman pesanan web.lalamove.com dan ambil teks daftar order', {},
  guard(() => web.orders()));
server.tool('lalamove_web_order_status', 'Status live satu order web.lalamove.com: panel detail, link pelacakan, dan screenshot opsional (screenshotFile path di mesin MCP).',
  { orderId: z.string(), screenshotFile: z.string().optional() },
  guard((a) => web.orderStatus(a.orderId, a.screenshotFile)));
server.tool('lalamove_web_driver_chat', 'Kirim pesan ke chat driver satu order web.lalamove.com. Hanya setelah pengguna menyetujui isi pesannya.',
  { orderId: z.string(), message: z.string() },
  guard((a) => web.driverChat(a.orderId, a.message)));
server.tool('lalamove_web_wallet_topup_qris', 'Top-up saldo Dompet Lalamove via QRIS. confirm=false (default) hanya draf: pilih nominal preset, verifikasi metode Pembayaran Online menyebut QRIS, berhenti sebelum pembayaran dibuat. confirm=true membuat pembayaran QRIS dan mengembalikan screenshot kode QR (qrScreenshot) untuk dipindai pengguna — hanya setelah pengguna menyetujui nominal persisnya. Nominal preset: 50000, 250000, 500000, 1000000, 5000000, 10000000.',
  { amount: z.number().int().default(50000), confirm: z.boolean().default(false) },
  guard((a) => web.walletTopupQris(a)));
server.tool('lalamove_web_place_order', 'Isi draf order di web.lalamove.com (titik jemput, satu atau banyak tujuan antar, kontak pengirim/penerima tiap tujuan, catatan driver) dan tampilkan ringkasannya. Multi-tujuan: dropoffs=[{address,name,phone},...] maks 20 perhentian; tanpa dropoffs pakai dropoffAddress+recipientName/Phone sebagai satu tujuan. paymentMethod cash (tunai di pengirim, default) atau qris. QRIS bukan opsi bayar order langsung di web Lalamove: qris berarti bayar pakai Dompet yang saldonya diisi via QRIS (lalamove_web_wallet_topup_qris); draf melaporkan walletBalance/total/shortfall dan confirm diblokir bila saldo kurang. confirm=true mengirim order beneran dan hanya boleh setelah pengguna menyetujui harga/titik/metode bayar persisnya; hasil berisi link pelacakan. Bila kontak/catatan diminta tetapi gagal terisi, confirm diblokir. Koordinat share location (pickupCoordinates/dropoffCoordinates/dropoffs[].coordinates) adalah patokan titik: pencarian saran dicoba pakai koordinatnya dulu, dan confirm diblokir bila saran hasil pencarian koordinat tidak cocok dengan alamat yang diminta (titik masih hasil tebak alamat teks yang bisa melenceng), kecuali allowUnverifiedCoordinates=true setelah pengguna melihat draf dan menyetujui titik itu persis.',
  { pickupAddress: z.string(),
    pickupCoordinates: z.object({ lat: z.number(), lng: z.number() }).optional(),
    dropoffAddress: z.string().optional(),
    dropoffCoordinates: z.object({ lat: z.number(), lng: z.number() }).optional(),
    dropoffs: z.array(z.object({
      address: z.string(),
      coordinates: z.object({ lat: z.number(), lng: z.number() }).optional(),
      name: z.string().optional(), phone: z.string().optional(),
    })).min(1).max(19).optional(),
    confirm: z.boolean().default(false), paymentMethod: z.enum(['cash', 'qris']).default('cash'),
    allowUnverifiedCoordinates: z.boolean().default(false),
    senderName: z.string().optional(), senderPhone: z.string().optional(),
    recipientName: z.string().optional(), recipientPhone: z.string().optional(),
    driverNote: z.string().optional() },
  guard(async (a) => { const r = await web.placeOrder(a); if (r.stage === 'submitted') hub.broadcast({ type: 'web_order_submitted', shareLink: r.shareLink, ts: new Date().toISOString(), raw: r }); return r; }));

await server.connect(new StdioServerTransport());
