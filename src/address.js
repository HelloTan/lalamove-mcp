// Pemilihan saran alamat web.lalamove.com.
//
// Pelajaran dari pengujian: alamat tersimpan bernama mirip di kota lain
// bisa ikut terpilih untuk jemput PT Contoh Jaya, karena sama-sama
// mengandung kata nama perusahaan dan nama desa yang sama.
// Skor kata saja tidak cukup: saran yang menyebut kota/kecamatan lain yang
// tidak ada di alamat yang diminta dianggap konflik dan TIDAK diklik,
// supaya order tidak terkirim dengan titik jemput yang salah kota.

// Kata generik yang tidak membedakan satu alamat dari alamat lain.
const STOP = new Set([
  'pt', 'cv', 'jalan', 'jl', 'jln', 'kampung', 'kp', 'rt', 'rw', 'no',
  'nomor', 'kelurahan', 'kel', 'kecamatan', 'kec', 'kabupaten', 'kab',
  'kota', 'indonesia', 'blok', 'gang', 'gg', 'raya',
]);

// Nama tempat yang bila muncul di saran tetapi tidak diminta, berarti saran
// itu menunjuk daerah lain. Daftar ini sengaja fokus Jabodetabek + sekitar
// titik jemput/antar yang biasa dipakai; tambahkan bila rute meluas.
export const KNOWN_PLACES = [
  'tangerang', 'jakarta', 'depok', 'bogor', 'bekasi', 'karawang',
  'purwakarta', 'serang', 'cilegon', 'bandung', 'semarang', 'surabaya',
  'medan', 'makassar', 'palembang', 'banten',
  // Tambahkan kecamatan/kelurahan rute kamu di sini bila perlu,
  // supaya saran dari daerah lain makin mudah terdeteksi konflik.
];

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokens(text) {
  return [...new Set(normalize(text).split(' ').filter(Boolean))];
}

function distinctive(text) {
  return tokens(text).filter(t => t.length >= 4 && !STOP.has(t));
}

// Skor satu saran terhadap alamat yang diminta.
// - kata khas yang cocok menambah skor (kata panjang lebih berbobot),
// - nama tempat yang tidak diminta adalah konflik: skor dipotong besar
//   dan saran ditandai tidak aman diklik.
export function scoreSuggestion(query, suggestion) {
  const qTokens = new Set(tokens(query));
  const sNorm = ` ${normalize(suggestion)} `;
  const matched = distinctive(query).filter(t => sNorm.includes(` ${t} `));
  let score = matched.reduce((sum, t) => sum + Math.min(t.length, 10), 0);
  const conflicts = KNOWN_PLACES.filter(p => !qTokens.has(p) && sNorm.includes(` ${p} `));
  score -= conflicts.length * 25;
  return { suggestion, score, matched, conflicts };
}

// Pilih saran terbaik. Aman diklik hanya bila:
// - tidak ada konflik daerah, dan
// - minimal dua kata khas cocok (satu kata hanya cukup bila alamat yang
//   diminta memang pendek, mis. nama perusahaan saja; satu nama desa
//   saja tidak cukup untuk alamat lengkap).
export function pickSuggestion(query, suggestions) {
  const ranked = (suggestions || [])
    .map(s => scoreSuggestion(query, s))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0] || null;
  const ok = Boolean(best)
    && best.conflicts.length === 0
    && (best.matched.length >= 2
      || (distinctive(query).length <= 2 && best.matched.some(t => t.length >= 7)));
  return { ok, best, ranked: ranked.slice(0, 5) };
}

// Nama tempat konflik yang muncul di teks halaman (mis. ulasan pesanan)
// padahal tidak ada di alamat jemput maupun antar yang diminta.
// Hanya baris yang berbau alamat yang diperiksa, supaya tulisan lain di
// halaman (footer, promosi, nama kota kantor) tidak ikut memblokir.
export function placeConflicts(text, queries) {
  const addressLines = String(text || '').split('\n')
    .filter(line => /indonesia|jalan|jl\.|pt\.|kabupaten|kecamatan|kelurahan/i.test(line))
    .join('\n');
  const qTokens = new Set((queries || []).flatMap(q => tokens(q)));
  const norm = ` ${normalize(addressLines)} `;
  return KNOWN_PLACES.filter(p => !qTokens.has(p) && norm.includes(` ${p} `));
}
