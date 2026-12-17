// Tes pemilihan saran alamat: jemput PT Contoh Jaya (Cibinong, Bogor)
// sempat terkunci ke alamat tersimpan bernama mirip di kota lain.
import assert from 'node:assert';
import { pickSuggestion, placeConflicts, parseCoordinates, coordinateQuery, haversineMeters } from '../src/address.js';

const pickup = 'PT. CONTOH JAYA, Jl. Kenanga Raya No. 9, Sukamaju, Cibinong, Kabupaten Bogor, Jawa Barat 16911, Indonesia';
const salahKota = 'Jaya Bersama\nJalan Cempaka 18, Sukamaju, Cikupa, Tangerang, Banten, Indonesia';
const benar = 'PT. CONTOH JAYA\nJl. Kenanga Raya, Sukamaju, Cibinong, Kabupaten Bogor, Jawa Barat, Indonesia';

// Saran yang benar ada: harus menang atas alamat tersimpan kota lain.
let r = pickSuggestion(pickup, [salahKota, benar]);
assert.equal(r.ok, true);
assert.equal(r.best.suggestion, benar);

// Hanya saran kota lain yang muncul: ditolak, tidak diklik.
r = pickSuggestion(pickup, [salahKota]);
assert.equal(r.ok, false);
assert.ok(r.best.conflicts.includes('tangerang'));
assert.ok(r.best.conflicts.includes('banten'));

// Antar ke penerima: saran persis lolos.
const dropoff = 'Jalan Melati, Mekarsari, Depok, Jawa Barat, Indonesia';
r = pickSuggestion(dropoff, [
  'Jalan Melati, Mekarsari, Depok, Jawa Barat, Indonesia',
  'Jalan Melati, Jakarta Utara, Indonesia',
]);
assert.equal(r.ok, true);
assert.ok(r.best.suggestion.includes('Depok'));

// Saran generik yang kurang cocok: ditolak.
r = pickSuggestion(pickup, ['Sukamaju, Indonesia']);
assert.equal(r.ok, false);

// Cek silang ulasan pesanan: baris alamat kota lain terdeteksi konflik,
// tulisan kota di luar baris alamat tidak ikut memblokir.
assert.deepEqual(
  placeConflicts(`Penjemputan\n${salahKota}\nPengantaran\n${dropoff}`, [pickup, dropoff]).sort(),
  ['banten', 'tangerang'],
);
console.log('address tests ok');
