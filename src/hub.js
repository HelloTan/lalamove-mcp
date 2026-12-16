import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

// Webhook receiver (Lalamove -> kita) + WebSocket hub (kita -> subscriber).
// Subscriber kirim {"type":"subscribe","orderId":"..."} atau {"type":"subscribe","orderId":"*"}.
export function createHub({ port = 8787, apiSecret = '', onEvent } = {}) {
  const clients = new Set();
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, subscribers: clients.size }));
    }
    if (req.method === 'POST' && req.url === '/lalamove/webhook') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        // Lalamove minta 200 bahkan untuk ping kosong saat setup awal.
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        if (!raw.trim()) return;
        let payload;
        try { payload = JSON.parse(raw); } catch { return; }
        if (apiSecret && payload.signature) {
          const expected = crypto.createHmac('sha256', apiSecret)
            .update(`${payload.timestamp ?? ''}\r\nPOST\r\n/lalamove/webhook\r\n\r\n${raw}`).digest('hex');
          payload.signatureValid = expected === payload.signature;
        }
        broadcast(normalize(payload));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    ws.subscriptions = new Set(['*']);
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'hello', message: 'lalamove-mcp websocket hub', ts: new Date().toISOString() }));
    ws.on('message', (msg) => {
      try {
        const m = JSON.parse(msg.toString());
        if (m.type === 'subscribe' && m.orderId) ws.subscriptions.add(String(m.orderId));
        if (m.type === 'unsubscribe' && m.orderId) ws.subscriptions.delete(String(m.orderId));
        if (m.type === 'ping') ws.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }));
      } catch { /* abaikan pesan rusak */ }
    });
    ws.on('close', () => clients.delete(ws));
  });
  function normalize(p) {
    const data = p.data || p;
    return {
      type: (p.eventType || p.type || 'ORDER_STATUS_CHANGED').toLowerCase(),
      orderId: data.orderId || p.orderId || null,
      status: data.status || null,
      driverId: data.driverId || null,
      signatureValid: p.signatureValid ?? null,
      ts: new Date().toISOString(),
      raw: p,
    };
  }
  function broadcast(event) {
    onEvent?.(event);
    const text = JSON.stringify(event);
    for (const ws of clients) {
      if (ws.readyState === 1 && (ws.subscriptions.has('*') || ws.subscriptions.has(String(event.orderId)))) ws.send(text);
    }
  }
  return {
    broadcast,
    listen: () => new Promise((resolve) => server.listen(port, () => resolve(server.address().port))),
    close: () => new Promise((resolve) => { for (const ws of clients) ws.terminate(); server.close(resolve); }),
  };
}
