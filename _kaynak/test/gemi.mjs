// Gemi bölümü testi (calistir.mjs çağırır): node gemi.mjs <port> <laptopun ağ adresi> <test klasörü>
// Seyir + NMEA, gemi saati ve saat değişimi, nöbet, anons (bildirim akışı ve telsiz), kantin, sesli mesaj,
// laptoptan sesli genel anons ve telefondan fotoğraf yedeği denenir. Telefonlar ağ adresinden bağlanır.
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
const P = process.argv[2] || 18080, LAN = process.argv[3], TD = process.argv[4];
console.log('\n15) Gemi: seyir/NMEA, gemi saati, nöbet, anons, kantin, sesli mesaj, fotoğraf yedeği');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LB = `http://127.0.0.1:${P}`, TB = `http://${LAN}:${P}`;
{ const inf = await (await fetch(`${TB}/api/info`)).json(); if (inf.access && inf.access.local){ console.log(`  ! ${LAN} laptop sayıldı; telefon testleri ATLANDI`); process.exit(0); } }
const post = async (B, body) => { const r = await fetch(B + '/api/gemi', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify(body) }); const t = await r.text(); let j = null; try{ j = JSON.parse(t); }catch(e){} return { s: r.status, j, t }; };
const L = b => post(LB, b), T = b => post(TB, b);
const get = async B => (await fetch(B + '/api/gemi')).json();
const K = c => c.repeat(32);

// olay akışı (Android uygulamasının da dinlediği): anons, gemi, vm olayları
const evs = []; const evCtl = new AbortController();
(async () => { try{ const r = await fetch(`${TB}/api/aktar/events?k=${K('9')}&n=Dinleyen&t=mobile`, { signal: evCtl.signal }); const rd = r.body.getReader(); let buf = '';
  for (;;){ const { value, done } = await rd.read(); if (done) break; buf += Buffer.from(value).toString(); let i; while ((i = buf.indexOf('\n\n')) >= 0){ const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = (blk.match(/^event: (.*)$/m) || [])[1], d = (blk.match(/^data: (.*)$/m) || [])[1]; if (ev) evs.push({ ev, d: d ? JSON.parse(d) : null }); } } }catch(e){} })();
// telsiz dinleyicileri (genel ve köprü)
function listen(key, ch){ const Lr = { bytes: 0, events: [], ctl: new AbortController() };
  (async () => { try{ const r = await fetch(`${LB}/api/telsiz/dinle?k=${key}&n=x&c=${ch}`, { signal: Lr.ctl.signal }); const rd = r.body.getReader(); let buf = Buffer.alloc(0);
    for (;;){ const { value, done } = await rd.read(); if (done) break; buf = Buffer.concat([buf, Buffer.from(value)]);
      while (buf.length >= 5){ const len = buf.readUInt32BE(1); if (buf.length < 5 + len) break; const kind = buf[0], d = buf.subarray(5, 5 + len); buf = buf.subarray(5 + len);
        if (kind === 3) Lr.bytes += len - 2; else if (kind === 2) Lr.events.push(JSON.parse(d.toString())); } } }catch(e){} })();
  return Lr; }
const lg = listen(K('a'), 'genel'), lk = listen(K('b'), 'kopru');
await sleep(600);

// ---- yetki ----
ok((await T({ act: 'anons.add', text: 'x' })).s === 403, 'Telefon gemi bilgisini değiştiremiyor (403)');
ok((await get(TB)).voyage !== undefined, 'Telefon gemi bilgisini okuyabiliyor');

// ---- seyir + NMEA ----
let r = await L({ act: 'voyage.set', voyage: { from: 'İstanbul', to: 'Rotterdam', nmea: 'udp:abc' } });
ok(r.s === 400, 'Geçersiz NMEA adresi reddedildi');
r = await L({ act: 'voyage.set', voyage: { from: 'İstanbul', to: 'Rotterdam', weather: 'KB 5', dest_lat: 51.95, dest_lon: 4.05, nmea: 'udp:18110' } });
ok(r.s === 200 && r.j.voyage.to === 'Rotterdam' && r.j.nmea_on, 'Sefer kaydedildi, NMEA dinleme açıldı');
await sleep(300);
const sent = s => { let c = 0; for (const ch of s) c ^= ch.charCodeAt(0); return `$${s}*${c.toString(16).toUpperCase().padStart(2, '0')}\r\n`; };
const u = dgram.createSocket('udp4');
await new Promise(res => u.send(sent('GPRMC,120000,A,4100.000,N,02900.000,E,12.5,315.0,111226,,'), 18110, '127.0.0.1', res));
await new Promise(res => u.send('$GPRMC,120001,A,0000.000,N,00000.000,E,99,0,111226,,*00\r\n', 18110, '127.0.0.1', res)); // bozuk denetim toplamı
await sleep(400); u.close();
let st = await get(TB);
ok(st.pos && Math.abs(st.pos.lat - 41) < 1e-6 && Math.abs(st.pos.lon - 29) < 1e-6 && st.pos.sog === 12.5 && st.pos.cog === 315, 'NMEA RMC: konum 41°K 29°D, 12,5 kn, 315° (bozuk cümle yok sayıldı)');
ok(st.pos && st.pos.dist > 1150 && st.pos.dist < 1300 && st.pos.eta > Date.now() / 1000, `Rotterdam'a kalan mesafe ve ETA hesaplandı (${st.pos && st.pos.dist} mil)`);
await L({ act: 'voyage.set', voyage: { from: 'İstanbul', to: 'Rotterdam', nmea: '' } });

// ---- gemi saati ----
r = await L({ act: 'clock.set', offset: 20 * 60 }); ok(r.s === 400, 'Geçersiz saat farkı reddedildi');
r = await L({ act: 'clock.set', offset: 180 }); ok(r.j.clock.set && r.j.clock.offset === 180, 'Gemi saati UTC+3 ayarlandı');
const at = Math.floor(Date.now() / 1000) + 2;
r = await L({ act: 'clock.add', at, delta: 60, note: 'Doğuya' }); ok(r.s === 200 && r.j.clock.changes.length === 1, 'Saat değişimi duyuruldu');
await sleep(400);
ok(evs.some(e => e.ev === 'gemi' && e.d.t === 'clock.add' && e.d.delta === 60), 'Telefonların olay akışına "saat değişimi" geldi');
let applied = false; for (let i = 0; i < 40 && !applied; i++){ await sleep(500); applied = (await get(TB)).clock.offset === 240; }
ok(applied, 'Zamanı gelince gemi saati kendiliğinden 1 saat ileri alındı (UTC+4)');
ok(evs.some(e => e.ev === 'gemi' && e.d.t === 'clock.done'), 'Telefonlara "saat alındı" olayı gitti');

// ---- nöbet ----
r = await L({ act: 'watch.add', name: 'Bozuk', start: '25:00', end: '04:00' }); ok(r.s === 400, 'Geçersiz nöbet saati reddedildi');
r = await L({ act: 'watch.add', name: '04–08', start: '04:00', end: '08:00', people: ['Ali', 'Veli'] });
r = await L({ act: 'watch.add', name: '00–04', start: '00:00', end: '04:00', people: ['Ayşe'] });
ok(r.j.watches.length === 2 && r.j.watches[0].name === '00–04', 'Nöbetler eklendi ve saate göre sıralandı');
const w = r.j.watches[1]; r = await L({ act: 'watch.add', id: w.id, name: '04–08', start: '04:00', end: '08:00', people: ['Ali'] });
ok(r.j.watches.find(x => x.id === w.id).people.join() === 'Ali', 'Nöbet düzenlendi');
r = await L({ act: 'watch.del', id: w.id }); ok(r.j.watches.length === 1, 'Nöbet silindi');

// ---- anons ----
r = await L({ act: 'anons.add', text: 'Saat 15:00 tatbikat brifingi' });
await sleep(400);
ok(r.s === 200 && r.j.anons[0].text.includes('tatbikat'), 'Anons kaydedildi');
ok(evs.some(e => e.ev === 'anons' && e.d.text.includes('tatbikat')), 'Anons telefonların olay akışına (bildirim) gitti');
ok(lg.events.some(e => e.t === 'anons') && lk.events.some(e => e.t === 'anons'), 'Anons telsizde her kanaldaki dinleyiciye gitti');

// ---- kantin ----
r = await L({ act: 'item.add', name: 'Çikolata', price: 1.5 }); const it = r.j.items[0];
r = await L({ act: 'sale.add', person: 'Veli', id: it.id, qty: 4 }); r = await L({ act: 'sale.add', person: 'Veli', id: 999, qty: 1 });
ok(r.s === 400, 'Olmayan ürünle satış reddedildi');
r = await L({ act: 'item.add', id: it.id, name: 'Çikolata', price: 2 }); r = await L({ act: 'sale.add', person: 'Veli', id: it.id, qty: 1 });
ok(r.j.sales.length === 2 && r.j.sales[0].price === 1.5 && r.j.sales[1].price === 2, 'Fiyat değişince eski satışlar eski fiyatla kalıyor');
const mon = new Date().toISOString().slice(0, 7); r = await L({ act: 'paid', person: 'Veli', month: mon, on: true }); ok(r.j.paid[`Veli|${mon}`], 'Ödendi işaretlendi');
st = await get(TB); ok(st.items.length === 1 && st.sales === undefined && st.paid === undefined, 'Telefon fiyat listesini görüyor, hesapları görmüyor');

// ---- sesli mesaj ----
const note = Buffer.alloc(16000, 0x55);
const vpost = (B, q, body) => fetch(`${B}/api/telsiz/not?${q}`, { method: 'POST', body });
r = await vpost(TB, `k=${K('c')}&n=Ay%C5%9Fe&c=genel&to=Ali`, note); const vid = (await r.json()).id;
ok(r.status === 200 && vid, 'Ayşe Ali\'ye 1 sn\'lik sesli mesaj bıraktı');
await sleep(300);
ok(evs.some(e => e.ev === 'vm' && e.d.to === 'Ali' && e.d.from === 'Ayşe'), 'Sesli mesaj bildirimi olay akışına gitti');
ok(lg.events.some(e => e.t === 'vm'), 'Telsizde genel kanal dinleyicisine haber gitti');
let lst = await (await fetch(`${TB}/api/telsiz/not?k=${K('d')}&n=Ali`)).json(); ok(lst.notes.some(n => n.id === vid && !n.mine), 'Ali listesinde görüyor');
lst = await (await fetch(`${TB}/api/telsiz/not?k=${K('e')}&n=Veli`)).json(); ok(!lst.notes.some(n => n.id === vid), 'Başkası (Veli) göremiyor');
const aud = Buffer.from(await (await fetch(`${TB}/api/telsiz/not?id=${vid}`)).arrayBuffer()); ok(aud.equals(note), 'Kayıt aynen çalınabiliyor');
ok((await vpost(TB, `k=${K('c')}&n=A&c=genel`, Buffer.alloc(100))).status === 400, 'Çok kısa kayıt reddedildi');
await vpost(TB, `sil=${vid}&k=${K('e')}`, ''); lst = await (await fetch(`${TB}/api/telsiz/not?k=${K('c')}&n=Ayşe`)).json(); ok(lst.notes.some(n => n.id === vid && n.mine), 'Başkası silemiyor; gönderen kendininkini görüyor');
await vpost(TB, `sil=${vid}&k=${K('c')}`, ''); lst = await (await fetch(`${TB}/api/telsiz/not?k=${K('c')}&n=Ayşe`)).json(); ok(!lst.notes.some(n => n.id === vid), 'Gönderen silebildi');

// ---- sesli genel anons (yalnız laptop, her kanala) ----
ok((await fetch(`${TB}/api/telsiz/bas?k=${K('f')}&n=x&c=*`, { method: 'POST' })).status === 400, 'Telefon herkese anons yapamıyor');
r = await fetch(`${LB}/api/telsiz/bas?k=${K('f')}&n=K%C3%B6pr%C3%BC&c=*`, { method: 'POST' }); const atok = (await r.json()).token;
lg.bytes = 0; lk.bytes = 0;
for (let i = 0; i < 3; i++){ await fetch(`${LB}/api/telsiz/ses?t=${atok}`, { method: 'POST', body: Buffer.alloc(1600, 0x40) }); await sleep(80); }
await fetch(`${LB}/api/telsiz/birak?t=${atok}`, { method: 'POST' }); await sleep(300);
ok(lg.bytes === 4800 && lk.bytes === 4800 && lg.events.some(e => e.t === 'start' && e.anons), 'Laptoptan sesli anons Genel ve Köprüüstü kanallarına gitti');

// ---- fotoğraf yedeği ----
const pic = Buffer.alloc(5000, 7), yq = (f, d, s) => `${TB}/api/yedek?k=${K('7')}&n=Pixel%2010&f=${encodeURIComponent(f)}&d=${d}&s=${s}&m=1765000000000`;
let y = await (await fetch(yq('IMG_1.jpg', '2026-12', 5000))).json(); ok(y.have === false, 'Yedek: dosya henüz yok');
r = await fetch(yq('IMG_1.jpg', '2026-12', 5000), { method: 'POST', body: pic }); ok(r.status === 200 && (await r.json()).saved, 'Fotoğraf yedeklendi');
const dst = path.join(TD, 'Telefon Yedekleri', 'Pixel 10', '2026-12', 'IMG_1.jpg');
ok(fs.existsSync(dst) && fs.statSync(dst).size === 5000, 'Laptopta Telefon Yedekleri/Pixel 10/2026-12/ altına yazıldı');
y = await (await fetch(yq('IMG_1.jpg', '2026-12', 5000))).json(); ok(y.have === true, 'Aynı dosya ikinci kez gönderilmiyor');
r = await fetch(yq('IMG_1.jpg', '2026-12', 6000), { method: 'POST', body: Buffer.alloc(6000, 1) }); ok(r.status === 200 && fs.existsSync(path.join(path.dirname(dst), 'IMG_1 (2).jpg')), 'Aynı ad, farklı dosya yan yana kaydedildi');
ok((await fetch(yq('../x.jpg', '2026-12', 10), { method: 'POST', body: Buffer.alloc(10) })).status !== 500 && !fs.existsSync(path.join(TD, 'Telefon Yedekleri', 'x.jpg')), 'Klasör dışına yazma denemesi işe yaramadı');
ok((await fetch(yq('a.jpg', '2026/12', 10), { method: 'POST', body: Buffer.alloc(10) })).status === 400, 'Geçersiz ay reddedildi');
ok((await fetch(yq('b.jpg', '2026-12', 10), { method: 'POST', body: Buffer.alloc(4) })).status === 400, 'Eksik gelen dosya kaydedilmedi');

evCtl.abort(); lg.ctl.abort(); lk.ctl.abort(); await sleep(200);
console.log(fails ? `\nBAŞARISIZ: ${fails}` : '\nGEMİ TESTLERİ GEÇTİ'); process.exit(fails ? 1 : 0);
