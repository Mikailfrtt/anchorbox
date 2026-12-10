// Temel sunucu testleri (tarayıcısız). calistir.mjs çağırır: node temel.mjs <port> <portal_klasörü>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const [PORT, TD] = process.argv.slice(2);
const B = `http://127.0.0.1:${PORT}`;
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const timed = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('zaman aşımı')), ms))]);
console.log('Temel testler');

// bilgi
const info = await (await fetch(B + '/api/info')).json();
ok(info.name === 'Anchorbox' && info.version, `/api/info: ${info.name} ${info.version}`);
ok(info.aktar && 'on' in info.aktar, '/api/info Aktar/LocalSend durumunu içeriyor');

// dil: cihaz dili İngilizceyse İngilizce sayfa, çerez seçimi önceliklidir
const pe = await (await fetch(B + '/', { headers: { 'Accept-Language': 'en-US,en;q=0.9' } })).text();
const pt = await (await fetch(B + '/', { headers: { 'Accept-Language': 'en-US', Cookie: 'gp_lang=tr' } })).text();
ok(pe.includes('<html lang="en"') && pe.includes("const LANG = 'en';") && pt.includes('<html lang="tr"'), 'Dil seçimi: İngilizce cihaz → İngilizce sayfa, gp_lang=tr çerezi → Türkçe');
const srv = await fetch(B + '/api/aktar/dl?id=yok&f=0&t=yok');
ok((await srv.text()).includes('Dosya bulunamadı'), 'Sunucu mesajları Türkçe kalır (çeviri sayfada yapılır)');

// sayfa: gzip + güvenlik başlıkları
const r = await fetch(B + '/', { headers: { 'Accept-Encoding': 'gzip', 'Accept-Language': 'tr-TR' } });
const raw = Buffer.from(await r.arrayBuffer());
ok(r.headers.get('content-security-policy')?.includes("default-src 'self'"), 'Sayfada CSP başlığı var');
ok(r.headers.get('x-frame-options') === 'DENY', 'X-Frame-Options: DENY');
const html = (() => { try { return zlib.gunzipSync(raw).toString(); } catch (e) { return raw.toString(); } })();
ok(html.includes('<title>Anchorbox</title>') && html.includes('renderAktar'), 'Sayfa (Aktar dahil) eksiksiz geliyor');
ok(!/(?:src|href)=["']https?:\/\//.test(html), 'Sayfada dış (internet) kaynak yok');

// kütüphane + dosya sunma (512 baytta takılma hatasının geri gelmediğini doğrular)
const film = crypto.randomBytes(5 * 1024 * 1024 + 123);
fs.writeFileSync(path.join(TD, 'Filmler', 'Test Filmi (2020).mp4'), film);
const lib = await (await fetch(B + '/api/library?refresh=1')).json();
const f = (lib.films || []).find(x => /Test Filmi/.test(x.title || x.path));
ok(!!f, 'Yeni film kütüphanede görünüyor');
if (f) {
  const u = B + '/f/' + f.path.split('/').map(encodeURIComponent).join('/');
  const t0 = Date.now();
  const full = await timed(fetch(u).then(x => x.arrayBuffer()), 15000).catch(e => null);
  ok(full && sha(Buffer.from(full)) === sha(film), `5 MB dosya eksiksiz geldi (${Date.now() - t0} ms)`);
  const rg = await fetch(u, { headers: { Range: 'bytes=1000-1999' } });
  const part = Buffer.from(await rg.arrayBuffer());
  ok(rg.status === 206 && part.equals(film.subarray(1000, 2000)), 'Aralıklı istek (video ileri sarma) 206 ile doğru parça');
}

// güvenlik
const trav = await fetch(B + '/f/..%2f..%2fayarlar.json');
ok(trav.status !== 200, `Klasör dışına çıkma engelli (${trav.status})`);
const csrf = await fetch(B + '/api/board', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://kotu-site.example' }, body: JSON.stringify({ name: 'x', text: 'y' }) });
ok(csrf.status === 403, 'Başka siteden gelen istek (CSRF) reddedildi');

// yükleme + pano
const fd = new FormData(); const up = crypto.randomBytes(300 * 1024);
fd.append('file', new Blob([up]), 'deneme yükleme.bin');
const ur = await fetch(B + '/api/upload', { method: 'POST', body: fd });
ok(ur.ok && fs.existsSync(path.join(TD, 'Yüklenenler', 'deneme yükleme.bin')) && sha(fs.readFileSync(path.join(TD, 'Yüklenenler', 'deneme yükleme.bin'))) === sha(up), 'Yükleme Yüklenenler klasörüne birebir kaydedildi');
const br = await fetch(B + '/api/board', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Test', text: 'Merhaba pano' }) });
ok(br.ok && (await br.json()).posts.some(p => p.text === 'Merhaba pano'), 'Panoya mesaj yazıldı');

// Aktar: geçersiz istekler
const bad = await fetch(B + '/api/aktar/offer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: 'yok', to: ['laptop'], text: 'x' }) });
ok(bad.status === 409, 'Bağlı olmayan cihazın aktarım isteği reddedildi');
const dl = await fetch(B + '/api/aktar/dl?id=yok&f=0&t=yok');
ok(dl.status === 404, 'Jetonsuz indirme reddedildi');

// izleme senkronu: en yeni kayıt kazanır, profil adı büyük/küçük harf duyarsız
const izp = (items, p = 'Deneme') => fetch(B + '/api/izleme', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p, items }) }).then(x => x.json());
const now = Date.now();
await izp({ 'Filmler/a.mp4': { t: 100, d: 5000, ts: now - 1000 } });
await izp({ 'Filmler/a.mp4': { t: 50, d: 5000, ts: now - 5000 } }, 'deneme');
const iz = await (await fetch(B + '/api/izleme?p=DENEME')).json();
ok(iz.items['Filmler/a.mp4'] && iz.items['Filmler/a.mp4'].t === 100, 'İzleme senkronu: eski kayıt yenisini ezmiyor');
const izBad = await fetch(B + '/api/izleme?p=');
ok(izBad.status === 400, 'Boş profil adı reddedildi');

// Android uygulaması portaldan indirilebiliyor (exe'ye gömülü)
const apk = await fetch(B + '/app.apk');
const apkb = Buffer.from(await apk.arrayBuffer());
ok(apk.status === 200 && apk.headers.get('content-type') === 'application/vnd.android.package-archive' && apkb.subarray(0, 2).toString() === 'PK' && apkb.length > 10000,
  `Android uygulaması /app.apk adresinden iniyor (${Math.round(apkb.length / 1024)} KB)`);

// Aktar ayarları yalnızca laptoptan
const set = await (await fetch(B + '/api/aktar/settings')).json();
ok(Array.isArray(set.trusted) && 'ls_off' in set, 'Aktar ayarları okunuyor (laptop)');

console.log(fails ? `Temel: ${fails} BAŞARISIZ` : 'Temel: hepsi geçti');
process.exit(fails ? 1 : 0);
