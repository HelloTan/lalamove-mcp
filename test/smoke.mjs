import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const port = 18000 + Math.floor(Math.random() * 2000);
const proc = spawn('node', ['src/index.js'], { env: { ...process.env, LALAMOVE_MOCK: '1', LALAMOVE_HUB_PORT: String(port) }, stdio: ['pipe', 'pipe', 'inherit'] });
let buf = ''; const pending = new Map(); let id = 0;
proc.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } } });
const rpc = (method, params) => new Promise((res) => { const myId = ++id; pending.set(myId, res); proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: myId, method, params }) + '\n'); });
const notify = (method, params) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await sleep(600);
const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } });
console.log('initialize:', init.result.serverInfo);
notify('notifications/initialized', {});
const tools = await rpc('tools/list', {});
console.log('tools:', tools.result.tools.map((t) => t.name).join(', '));
const call = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return JSON.parse(r.result.content[0].text); };
console.log('status:', await call('lalamove_status', {}));
const q = await call('lalamove_quote', { pickup: { coordinates: { lat: '-6.2000', lng: '106.8167' }, address: 'Jakarta Pusat' }, dropoffs: [{ coordinates: { lat: '-6.2250', lng: '106.9000' }, address: 'Jakarta Timur' }] });
console.log('quote:', q.quotationId, q.priceBreakdown, 'stops:', q.stops.map((s) => s.stopId).join(','));

// websocket subscriber + webhook masuk
const events = [];
const ws = new WebSocket(`ws://localhost:${port}/ws`);
await new Promise((r) => ws.on('open', r));
ws.on('message', (m) => events.push(JSON.parse(m.toString())));
await sleep(200);
const order = await call('lalamove_place_order', { quotationId: q.quotationId, sender: { stopId: q.stops[0].stopId, name: 'Pengirim', phone: '+6281234567890' }, recipients: [{ stopId: q.stops[1].stopId, name: 'Penerima', phone: '+6281234567891' }] });
console.log('order:', order.orderId, order.status, order.shareLink);
await fetch(`http://localhost:${port}/lalamove/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventType: 'DRIVER_ASSIGNED', data: { orderId: order.orderId, status: 'ON_GOING', driverId: 'drv-1' } }) });
await sleep(400);
console.log('ws events:', events.map((e) => e.type).join(', '));
console.log('order status:', (await call('lalamove_order_status', { orderId: order.orderId })).status);
ws.close(); proc.kill('SIGKILL');
console.log('SMOKE OK');
