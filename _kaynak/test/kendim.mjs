// "Kendim için" testi (calistir.mjs çağırır): node kendim.mjs <port> <laptopun ağ adresi> <portal klasörü>
// Günlük ve giden kutusunun yalnızca sahibine açık olduğunu, EPUB okuyucunun betik çalıştırmadığını dener.
import fs from 'node:fs'; import path from 'node:path';
const [P = 18080, LAN, TD] = process.argv.slice(2);
console.log('\n13) Kendim için: günlük, giden kutusu, EPUB okuyucu, Vikipedi durumu');
{ const inf = await (await fetch(`http://${LAN}:${P}/api/info`)).json();
  console.log(`  (telefonlar ${LAN} adresinden bağlanıyor)`);
  if (inf.access && inf.access.local){ console.log(`  ! ${LAN} adresi bu bilgisayardan "laptop" sayıldı; telefon testleri bu ağda yapılamıyor, ATLANDI`); process.exit(0); } }
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const B = `http://${LAN}:${P}`, H = { 'Content-Type': 'application/json', Origin: B };
const KA = 'a'.repeat(32), KB = 'b'.repeat(32);
const post = async (k, body) => { const r = await fetch(`${B}/api/ben?k=${k}`, { method: 'POST', headers: H, body: JSON.stringify(Object.assign({ k }, body)) }); return { s: r.status, j: r.ok ? await r.json() : await r.text() }; };
const get = async k => (await fetch(`${B}/api/ben?k=${k}`)).json();
// günlük
let r = await post(KA, { act: 'g.add', day: '2026-12-11', mood: '🙂', text: 'Bugün fırtına vardı.' });
ok(r.s === 200 && r.j.gunluk.length === 1, 'Günlüğe not yazıldı');
ok((await get(KB)).gunluk.length === 0, 'Başka cihaz bu günlüğü göremiyor');
r = await post(KA, { act: 'g.add', text: '   ' }); ok(r.s === 400, 'Boş not reddedildi');
r = await fetch(`${B}/api/ben?k=kisa`); ok(r.status === 400, 'Geçersiz cihaz anahtarı reddedildi');
// giden kutusu
r = await post(KA, { act: 'o.add', to: 'Annem', text: 'Yakında limandayız' }); const id = r.j.giden[0].id;
const up = await fetch(`${B}/api/ben/up?k=${KA}&id=${id}&name=${encodeURIComponent('../../foto.jpg')}`, { method: 'POST', headers: { Origin: B }, body: Buffer.alloc(5000, 7) });
r = await post(KA, { act: 'o.sent', id: 0 }); const m = r.j.giden[0];
ok(up.status === 200 && m.files.length === 1 && m.files[0].name === 'foto.jpg' && m.files[0].size === 5000, 'Mesaja dosya eklendi (adındaki ../ temizlendi)');
const fid = m.files[0].id;
ok((await fetch(`${B}/api/ben/f?k=${KA}&f=${fid}`)).status === 200, 'Sahibi dosyayı indirebiliyor');
ok((await fetch(`${B}/api/ben/f?k=${KB}&f=${fid}`)).status === 404, 'Başka cihaz dosyayı indiremiyor');
const up2 = await fetch(`${B}/api/ben/up?k=${KB}&id=${id}&name=x.txt`, { method: 'POST', headers: { Origin: B }, body: 'x' });
ok(up2.status === 404, 'Başka cihaz bu mesaja dosya ekleyemiyor');
r = await post(KA, { act: 'o.del', id }); ok(r.j.giden.length === 0, 'Mesaj ve dosyası silindi');
const left = fs.readdirSync(path.join(TD, '_veri', 'kisisel'), { recursive: true }).filter(f => /giden[\\/]\d+[\\/]\d+$/.test(f));
ok(left.length === 0, 'Silinen mesajın dosyası diskte kalmadı');
// EPUB
const name = 'Kitaplar/Test Kitap.epub';
const ep = await fetch(`${B}/epub/${encodeURI(name)}/!/`);
const meta = ep.ok ? await ep.json() : {};
ok(meta.title === 'Denizin Sesi' && meta.spine && meta.spine.length === 2, `EPUB içindekiler okundu (${meta.title}, ${(meta.spine || []).length} bölüm)`);
const ch = await fetch(`${B}/epub/${encodeURI(name)}/!/${meta.spine ? meta.spine[0] : 'x'}`);
const csp = ch.headers.get('content-security-policy') || '';
ok(ch.ok && /script-src 'none'/.test(csp), 'Bölüm sunuluyor; kitabın içindeki betikler engelli (CSP)');
ok((await fetch(`${B}/epub/${encodeURI(name)}/!/../../../ayarlar.json`)).status === 404, 'Kitap dışına çıkılamıyor');
ok((await fetch(`${B}/epub/${encodeURI('Kitaplar/yok.epub')}/!/`)).status === 404, 'Olmayan kitap 404');
// Vikipedi
const w = await (await fetch(`${B}/api/wiki`)).json();
ok(w.port === 8090 && w.up === false && Array.isArray(w.zims), 'Vikipedi durumu: kurulu değil (doğru)');
ok((await fetch(`${B}/api/wiki`, { method: 'POST', headers: H })).status === 403, 'Vikipedi taramasını yalnızca laptop başlatabilir');
console.log(fails ? `\nBAŞARISIZ: ${fails}` : '\nKENDİM İÇİN TESTLERİ GEÇTİ'); process.exit(fails ? 1 : 0);
