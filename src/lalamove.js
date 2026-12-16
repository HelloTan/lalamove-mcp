import crypto from 'node:crypto';

const HOSTS = { sandbox: 'https://rest.sandbox.lalamove.com', production: 'https://rest.lalamove.com' };

export class LalamoveClient {
  constructor(env = process.env) {
    this.apiKey = env.LALAMOVE_API_KEY || '';
    this.apiSecret = env.LALAMOVE_API_SECRET || '';
    this.envName = env.LALAMOVE_ENV === 'production' ? 'production' : 'sandbox';
    this.market = env.LALAMOVE_MARKET || 'ID';
    this.mock = env.LALAMOVE_MOCK === '1' || !this.apiKey || !this.apiSecret;
    this.orders = new Map();
  }
  sign(method, path, bodyStr, time) {
    const raw = `${time}\r\n${method}\r\n${path}\r\n\r\n${bodyStr}`;
    return crypto.createHmac('sha256', this.apiSecret).update(raw).digest('hex');
  }
  async request(method, path, body) {
    if (this.mock) return this.mockRequest(method, path, body);
    const bodyStr = body ? JSON.stringify(body) : '';
    const time = Date.now().toString();
    const sig = this.sign(method, path, bodyStr, time);
    const res = await fetch(HOSTS[this.envName] + path, {
      method,
      headers: {
        Authorization: `hmac ${this.apiKey}:${time}:${sig}`,
        Market: this.market,
        'Request-ID': crypto.randomUUID(),
        'Content-Type': 'application/json',
      },
      body: bodyStr || undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Lalamove ${method} ${path} -> ${res.status}: ${JSON.stringify(json)}`);
    return json.data ?? json;
  }
  mockRequest(method, path, body) {
    const now = new Date().toISOString();
    if (method === 'POST' && path === '/v3/quotations') {
      const stops = body.data.stops.map((s, i) => ({ ...s, stopId: `mock-stop-${i}` }));
      return { quotationId: 'mock-quotation-' + crypto.randomUUID().slice(0, 8), serviceType: body.data.serviceType,
        expiresAt: new Date(Date.now() + 5 * 60000).toISOString(), stops,
        priceBreakdown: { base: '15000', total: '18000', currency: 'IDR' }, distance: { value: '8500', unit: 'm' }, mock: true };
    }
    if (method === 'POST' && path === '/v3/orders') {
      const orderId = 'mock-order-' + crypto.randomUUID().slice(0, 8);
      const order = { orderId, quotationId: body.data.quotationId, status: 'ASSIGNING_DRIVER', shareLink: `https://mock.lalamove.local/share/${orderId}`, mock: true, createdAt: now };
      this.orders.set(orderId, order); return order;
    }
    const m = path.match(/^\/v3\/orders\/([^/]+)(\/drivers\/([^/]+))?$/);
    if (method === 'GET' && m && !m[2]) return this.orders.get(m[1]) || { orderId: m[1], status: 'ON_GOING', mock: true };
    if (method === 'GET' && m && m[2]) return { driverId: m[3], name: 'Mock Driver', phone: '+6280000000000', plateNumber: 'B0000MOCK', coordinates: { lat: '-6.2', lng: '106.8' }, mock: true };
    if (method === 'DELETE' && m) { const o = this.orders.get(m[1]); if (o) o.status = 'CANCELED'; return { orderId: m[1], status: 'CANCELED', mock: true }; }
    if (method === 'PATCH' && path === '/v3/webhook') return { url: body.data.url, mock: true };
    if (method === 'GET' && path === '/v3/cities') return [{ locode: 'ID JKT', name: 'Jakarta', services: [{ key: 'MOTORCYCLE', description: 'Motor' }] , mock: true}];
    throw new Error(`Mock belum mendukung ${method} ${path}`);
  }
  quote({ pickup, dropoffs, serviceType = 'MOTORCYCLE', scheduleAt, specialRequests, item, language = 'id_ID' }) {
    const data = { serviceType, language, stops: [pickup, ...dropoffs] };
    if (scheduleAt) data.scheduleAt = scheduleAt;
    if (specialRequests?.length) data.specialRequests = specialRequests;
    if (item) data.item = item;
    return this.request('POST', '/v3/quotations', { data });
  }
  placeOrder({ quotationId, sender, recipients, isPODEnabled = false, partner, metadata }) {
    const data = { quotationId, sender, recipients, isPODEnabled };
    if (partner) data.partner = partner;
    if (metadata) data.metadata = metadata;
    return this.request('POST', '/v3/orders', { data });
  }
  orderDetails(orderId) { return this.request('GET', `/v3/orders/${encodeURIComponent(orderId)}`); }
  driverDetails(orderId, driverId) { return this.request('GET', `/v3/orders/${encodeURIComponent(orderId)}/drivers/${encodeURIComponent(driverId)}`); }
  cancelOrder(orderId) { return this.request('DELETE', `/v3/orders/${encodeURIComponent(orderId)}`); }
  setWebhook(url) { return this.request('PATCH', '/v3/webhook', { data: { url } }); }
  cities() { return this.request('GET', '/v3/cities'); }
}
