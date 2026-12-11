// Wi-Fi telsizi testi (calistir.mjs çağırır): node telsiz.mjs <port>
// Üç dinleyici, bas-konuş, ses dağıtımı, meşgul kanal, kopan konuşmanın kendiliğinden bitmesi ve açık hat denenir.
const P = process.argv[2] || 18080, B = `http://127.0.0.1:${P}`;
console.log('\n14) Telsiz: dinleme, bas-konuş, ses dağıtımı, meşgul kanal, açık hat');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const K = c => c.repeat(32);
function listen(key, name, ch){
  const L = { audio: 0, bytes: 0, events: [], ids: {}, ctl: new AbortController() };
  (async () => { try{
    const r = await fetch(`${B}/api/telsiz/dinle?k=${key}&n=${encodeURIComponent(name)}&c=${ch}`, { signal: L.ctl.signal });
    const rd = r.body.getReader(); let buf = Buffer.alloc(0);
    for (;;){ const { value, done } = await rd.read(); if (done) break; buf = Buffer.concat([buf, Buffer.from(value)]);
      while (buf.length >= 5){ const len = buf.readUInt32BE(1); if (buf.length < 5 + len) break; const kind = buf[0], d = buf.subarray(5, 5 + len); buf = buf.subarray(5 + len);
        if (kind === 3){ L.audio++; L.bytes += len - 2; const id = d.readUInt16BE(0); L.ids[id] = (L.ids[id] || 0) + len - 2; } else if (kind === 2) L.events.push(JSON.parse(d.toString())); } }
  }catch(e){} })();
  return L;
}
const post = (u, body) => fetch(B + u, { method: 'POST', body: body || '' });
const a = listen(K('a'), 'Ayşe', 'genel'), b = listen(K('b'), 'Burak', 'genel'), c = listen(K('c'), 'Can', 'kopru');
await sleep(600);
let st = await (await fetch(B + '/api/telsiz/durum')).json();
ok(st.channels.find(x => x.id === 'genel').online.length === 2 && st.channels.find(x => x.id === 'kopru').online.length === 1, 'Çevrimiçi listesi: Genel 2, Köprüüstü 1');
let r = await post(`/api/telsiz/bas?k=${K('a')}&n=Ay%C5%9Fe&c=genel`); const tok = (await r.json()).token;
ok(r.status === 200 && tok, 'Ayşe bastı, konuşma izni aldı');
r = await post(`/api/telsiz/bas?k=${K('b')}&n=Burak&c=genel`); ok(r.status === 409 && (await r.json()).busy === 'Ayşe', 'Burak aynı anda basınca "Ayşe konuşuyor" (409)');
for (let i = 0; i < 5; i++){ await post('/api/telsiz/ses?t=' + tok, Buffer.alloc(1600, 0x7F)); await sleep(100); }
await sleep(300);
ok(b.audio >= 5 && b.bytes === 8000, `Burak sesi aldı (${b.audio} parça, ${b.bytes} bayt)`);
ok(a.audio === 0, 'Konuşan kendi sesini duymuyor');
ok(c.audio === 0, 'Başka kanaldaki (Köprüüstü) duymuyor');
ok(b.events.some(e => e.t === 'start' && e.name === 'Ayşe'), 'Dinleyiciye "Ayşe konuşuyor" olayı geldi');
await post('/api/telsiz/birak?t=' + tok); await sleep(200);
ok(b.events.some(e => e.t === 'end'), 'Bırakınca "bitti" olayı geldi');
r = await post('/api/telsiz/ses?t=' + tok, Buffer.alloc(100)); ok(r.status === 410, 'Bırakılan konuşmayla ses gönderilemiyor (410)');
r = await post(`/api/telsiz/bas?k=${K('b')}&n=Burak&c=genel`); const tok2 = (await r.json()).token; ok(r.status === 200, 'Ayşe bırakınca Burak konuşabiliyor');
await sleep(2600);
st = await (await fetch(B + '/api/telsiz/durum')).json();
ok(!st.channels.find(x => x.id === 'genel').talker, 'Sesi kesilen konuşma 2 sn sonra kendiliğinden bitti (kanal serbest)');
ok((await post(`/api/telsiz/bas?k=kisa&n=x&c=genel`)).status === 400 && (await post(`/api/telsiz/bas?k=${K('d')}&n=x&c=uydurma`)).status === 400, 'Geçersiz anahtar ve kanal reddedildi');
r = await post('/api/telsiz/ses?t=' + tok2, Buffer.alloc(20000)); ok(r.status >= 400, 'Çok büyük ses parçası reddedildi');
await post('/api/telsiz/birak?t=' + tok2); await sleep(100);
// ---- açık hat: üç kişi aynı anda konuşur, herkes diğer ikisini ayrı numaralarla duyar ----
const d = listen(K('d'), 'Deniz', 'genel'); await sleep(400);
const hat = {}; for (const [k, n] of [['a', 'Ayşe'], ['b', 'Burak'], ['d', 'Deniz']]){ r = await post(`/api/telsiz/hat?k=${K(k)}&n=${encodeURIComponent(n)}&c=genel`); hat[k] = r.status === 200 ? (await r.json()).token : ''; }
ok(hat.a && hat.b && hat.d, 'Açık hat: üç kişi sıra beklemeden katıldı');
r = await post(`/api/telsiz/bas?k=${K('e')}&n=Ece&c=genel`); const tokE = r.status === 200 ? (await r.json()).token : ''; ok(!!tokE, 'Açık hat varken bas-konuş da kullanılabiliyor');
if (tokE) await post('/api/telsiz/birak?t=' + tokE);
[a, b, d].forEach(x => { x.ids = {}; x.bytes = 0; });
for (let i = 0; i < 4; i++){ await Promise.all(['a', 'b', 'd'].map(k => post('/api/telsiz/ses?t=' + hat[k], Buffer.alloc(1600, 0x50)))); await sleep(100); }
await sleep(300);
ok([a, b, d].every(x => Object.keys(x.ids).length === 2 && x.bytes === 12800), `Herkes diğer iki konuşanı ayrı ayrı aldı (Ayşe ${Object.keys(a.ids).length} ses, Burak ${Object.keys(b.ids).length}, Deniz ${Object.keys(d.ids).length}; kendi sesi yok)`);
st = await (await fetch(B + '/api/telsiz/durum')).json();
ok(st.channels.find(x => x.id === 'genel').lines.length === 3, 'Durum: açık hatta 3 kişi');
ok(b.events.some(e => e.t === 'lines' && e.names.length === 3), 'Dinleyicilere "açık hatta: …" olayı geldi');
await post('/api/telsiz/birak?t=' + hat.a); await sleep(200);
ok(b.events.filter(e => e.t === 'lines').pop().names.length === 2, 'Hattan çıkan listeden düştü');
r = await post(`/api/telsiz/hat?k=${K('b')}&n=Burak&c=genel`); const hatB2 = (await r.json()).token;
ok((await post('/api/telsiz/ses?t=' + hat.b, Buffer.alloc(10))).status === 410 && hatB2, 'Aynı cihaz yeniden katılınca eski bağlantısı geçersiz');
await sleep(4600);
st = await (await fetch(B + '/api/telsiz/durum')).json();
ok(st.channels.find(x => x.id === 'genel').lines.length === 0, 'Sesi kesilen açık hat katılımcıları 4 sn sonra düştü');
[a, b, c, d].forEach(x => x.ctl.abort()); await sleep(300);
console.log(fails ? `\nBAŞARISIZ: ${fails}` : '\nTELSİZ TESTLERİ GEÇTİ'); process.exit(fails ? 1 : 0);
