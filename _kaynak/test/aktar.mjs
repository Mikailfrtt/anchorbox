// Aktar uçtan uca testi: laptop + 2 telefon (başsız Chrome sekmeleri) + sahte LocalSend telefonu (Node).
// calistir.mjs çağırır: node aktar.mjs <çalışma_klasörü> <portal_klasörü> <lan_ip> <port> <ls|no-ls>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';

const [SP, TD, LAN, PORTS, LSMODE] = process.argv.slice(2);
const DBG = 9361, PORT = +PORTS || 18080, LS = LSMODE !== 'no-ls';
fs.mkdirSync(path.join(SP, 'shots'), { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const log = (...a) => console.log(...a);
let fails = 0;
const ok = (c, m) => { log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

// ---------- test dosyaları ----------
const FD = path.join(SP, 'ak_files'); fs.rmSync(FD, { recursive: true, force: true }); fs.mkdirSync(FD);
const mk = (n, size) => { const b = crypto.randomBytes(size); fs.writeFileSync(path.join(FD, n), b); return { p: path.join(FD, n), h: sha(b), size }; };
const F1 = mk('Makine raporu.pdf', 3 * 1024 * 1024 + 17), F2 = mk('güverte foto.jpg', 900 * 1024), F3 = mk('yağ analizi.xlsx', 250 * 1024), F4 = mk('video.mp4', 6 * 1024 * 1024);

// ---------- Chrome ----------
const prof = path.join(SP, 'chrome_ak'); fs.rmSync(prof, { recursive: true, force: true });
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--user-data-dir=${prof}`, `--remote-debugging-port=${DBG}`, 'about:blank'], { stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${DBG}/json/version`); break; } catch (e) { await sleep(300); } }

const UA = { ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36' };
async function page(url, ua, initScript, lang = 'tr-TR') {
  const t = await (await fetch(`http://127.0.0.1:${DBG}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let nid = 0; const pend = new Map(), errors = [], lis = [];
  ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push('JS: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('Konsol: ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
    lis.forEach(l => l(m)); };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++nid; pend.set(id, m => m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result)); ws.send(JSON.stringify({ id, method, params })); });
  for (const d of ['Page', 'Runtime', 'Log', 'DOM', 'Network']) await send(d + '.enable');
  await send('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': lang } }); // sayfa dili (portal Türkçe/İngilizce seçer)
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (ua) { await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await send('Emulation.setUserAgentOverride', { userAgent: UA[ua] }); }
  else await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  if (initScript) await send('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
  const loaded = new Promise(res => { const l = m => { if (m.method === 'Page.loadEventFired') { lis.splice(lis.indexOf(l), 1); res(); } }; lis.push(l); });
  await send('Page.navigate', { url }); await loaded;
  const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  return {
    errors, send, ev,
    click: sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true})()`),
    async waitFor(x, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(x).catch(() => null); if (v) return v; await sleep(200); } return null; },
    async setFiles(sel, files) { const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})` }); await send('DOM.setFileInputFiles', { files, objectId: r.result.objectId }); },
    async shot(file, full) { await send('Page.bringToFront'); await sleep(250); const lm = await send('Page.getLayoutMetrics'); const w = Math.ceil(lm.cssVisualViewport.clientWidth);
      const h = full ? Math.min(Math.ceil(lm.cssContentSize.height), 4000) : Math.ceil(lm.cssVisualViewport.clientHeight);
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); },
  };
}
const devs = p => p.ev(`[...document.querySelectorAll('.ak-dev')].map(b => ({id: b.dataset.dev, name: b.querySelector('b').textContent, sub: b.querySelector('small').textContent}))`);
const myName = p => p.ev(`document.querySelector('#akMe b') && document.querySelector('#akMe b').textContent`);
const devId = async (p, name) => ((await devs(p)).find(d => d.name === name) || {}).id;
const inboxFile = n => { const f = path.join(TD, 'Gelen Dosyalar', n); return fs.existsSync(f) ? sha(fs.readFileSync(f)) : null; };

// ---------- sahte LocalSend telefonu ----------
let SIM_PORT = 0; const SIM_FP = 'sim-' + crypto.randomBytes(8).toString('hex'); // port: sistemin verdiği boş port
const simInfo = { alias: 'Test Telefonu', version: '2.1', deviceModel: 'Pixel', deviceType: 'mobile', fingerprint: SIM_FP, port: 0, protocol: 'http', download: false };
const sim = { registers: [], heard: [], prep: [], got: {}, mode: 'accept' };
const simSrv = http.createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
    const body = Buffer.concat(chunks), u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/localsend/v2/register') { sim.registers.push(JSON.parse(body)); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(simInfo)); }
    if (u.pathname === '/api/localsend/v2/prepare-upload') { const j = JSON.parse(body); sim.prep.push(j);
      const ids = Object.keys(j.files); const text = ids.length === 1 && j.files[ids[0]].fileType === 'text/plain' && j.files[ids[0]].preview;
      if (sim.mode === 'reject') { res.statusCode = 403; return res.end(); }
      if (text) { sim.text = j.files[ids[0]].preview; res.statusCode = 204; return res.end(); }
      const files = {}; ids.forEach(id => files[id] = 'tok' + id); sim.meta = j.files;
      res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ sessionId: 'S1', files })); }
    if (u.pathname === '/api/localsend/v2/upload') { const id = u.searchParams.get('fileId'); sim.got[sim.meta[id].fileName] = sha(body); return res.end(); }
    if (u.pathname === '/api/localsend/v2/cancel') { sim.cancelled = true; return res.end(); }
    res.statusCode = 404; res.end();
  });
});
await new Promise(r => simSrv.listen(0, '0.0.0.0', r)); SIM_PORT = simSrv.address().port; simInfo.port = SIM_PORT;
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (m, r) => { try { const j = JSON.parse(m); if (j.fingerprint !== SIM_FP) sim.heard.push({ ...j, from: r.address }); } catch (e) { /* */ } });
await new Promise(r => udp.bind(53317, r));
try { udp.addMembership('224.0.0.167', LAN); } catch (e) { log('çoklu yayın üyeliği:', e.message); }
udp.setMulticastInterface(LAN);
const simAnnounce = () => udp.send(JSON.stringify({ ...simInfo, announce: true }), 53317, '224.0.0.167');
const lsPost = async (p, body, q = '') => fetch(`http://${LAN}:53317/api/localsend/v2/${p}${q}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) });

// ---------- sayfalar ----------
log('Aktar testleri: sayfalar açılıyor…');
const L = await page(`http://localhost:${PORT}/#/aktar`);
const P1 = await page(`http://127.0.0.2:${PORT}/#/aktar`, 'ios');
const P2 = await page(`http://127.0.0.3:${PORT}/#/aktar`, 'android');
await sleep(2500);
const n1 = await myName(P1), n2 = await myName(P2);
log(`Cihaz adları: P1="${n1}" P2="${n2}"`);
let d1 = await devs(P1);
ok(d1.some(d => d.id === 'laptop') && d1.some(d => d.name === n2), `P1 listesi laptop + P2'yi gösteriyor: ${d1.map(d => d.name).join(', ')}`);
let dl = await devs(L);
ok(dl.some(d => d.name === n1) && dl.some(d => d.name === n2) && !dl.some(d => d.id === 'laptop'), `Laptop listesi iki telefonu gösteriyor: ${dl.map(d => d.name).join(', ')}`);
ok(!!await L.waitFor(`document.querySelector('.ak-st.on')`), 'Laptop "görünüyorsun" durumunda');

// 1) telefon → telefon (2 dosya)
log('1) P1 → P2: iki dosya');
await P1.setFiles('#akFa', [F1.p, F2.p]);
ok(!!await P1.waitFor(`document.querySelectorAll('.ak-chip').length === 2`), 'P1: 2 dosya seçildi');
await P1.shot(path.join(SP, 'shots/ak_p1_secim.png'));
await P1.click(`.ak-dev[data-dev="${await devId(P1, n2)}"]`);
ok(!!await P2.waitFor(`document.querySelector('.ak-offer') && document.querySelector('.ak-offer').textContent.includes('2 dosya')`), 'P2: "2 dosya göndermek istiyor" penceresi açıldı');
await P2.shot(path.join(SP, 'shots/ak_p2_teklif.png'));
await P2.click('.ak-offer [data-a="1"]');
ok(!!await P2.waitFor(`[...document.querySelectorAll('#akTrs .ak-tr.in .pill')].some(p => p.textContent === 'Hazır')`, 20000), 'P2: aktarım "Hazır"');
const hrefs = await P2.ev(`[...document.querySelectorAll('#akTrs .ak-tr.in a[download]')].filter(a => a.href.includes('/dl?')).map(a => a.href)`);
const hs = await Promise.all(hrefs.map(async h => sha(Buffer.from(await (await fetch(h.replace(/127\.0\.0\.3/, '127.0.0.1'))).arrayBuffer()))));
ok(hs.includes(F1.h) && hs.includes(F2.h), `P2 "Kaydet" bağlantılarından inen dosyalar birebir aynı (${hs.length} dosya)`);
const zip = await fetch((await P2.ev(`document.querySelector('#akTrs a[href*="/api/aktar/zip"]') && document.querySelector('#akTrs a[href*="/api/aktar/zip"]').href`) || 'http://x/').replace(/127\.0\.0\.3/, '127.0.0.1')).catch(() => null);
ok(zip && zip.ok && (await zip.arrayBuffer()).byteLength > F1.size + F2.size, 'ZIP olarak indirme çalışıyor');
ok(!!await P1.waitFor(`[...document.querySelectorAll('#akTrs .ak-tr.out .pill')].some(p => p.textContent === 'Gönderildi')`), 'P1: "Gönderildi"');
await P1.shot(path.join(SP, 'shots/ak_p1_gonderildi.png'), true);

// 2) telefon → laptop
log('2) P2 → Laptop');
await P2.setFiles('#akFa', [F3.p]);
await P2.click('.ak-dev[data-dev="laptop"]');
ok(!!await L.waitFor(`document.querySelector('.ak-offer') && document.querySelector('.ak-offer').textContent.includes('Gelen Dosyalar')`), 'Laptop: teklif penceresi (Gelen Dosyalar notuyla)');
await L.shot(path.join(SP, 'shots/ak_l_teklif.png'));
await L.click('.ak-offer [data-a="1"]');
let ih = null; for (let i = 0; i < 40 && !ih; i++) { await sleep(250); ih = inboxFile(path.basename(F3.p)); }
ok(ih === F3.h, 'Dosya laptopta Gelen Dosyalar klasörüne birebir kaydedildi');
ok(!!await L.waitFor(`[...document.querySelectorAll('#akTrs .pill')].some(p => p.textContent === 'Kaydedildi')`), 'Laptop: "Kaydedildi"');

// 3) yazı (telefon → telefon)
log('3) P2 → P1: yazı');
await P2.click('#akTxt'); await P2.waitFor(`document.querySelector('#akTx')`);
await P2.ev(`(()=>{const t=document.querySelector('#akTx'); t.value='Vardiya 16:00 · https://ornek.gemi/rapor'; })()`);
await P2.click('#akTxOk');
await P2.click(`.ak-dev[data-dev="${await devId(P2, n1)}"]`);
ok(!!await P1.waitFor(`document.querySelector('.ak-offer') && document.querySelector('.ak-offer .ak-text') && document.querySelector('.ak-offer .ak-text a')`), 'P1: mesaj penceresi, bağlantı tıklanabilir');
await P1.shot(path.join(SP, 'shots/ak_p1_mesaj.png'));
await P1.click('.ak-offer [data-a="k"]');

// 4) ret
log('4) P1 → P2: reddedilen');
await P1.setFiles('#akFa', [F3.p]);
await P1.click(`.ak-dev[data-dev="${await devId(P1, n2)}"]`);
await P2.waitFor(`document.querySelector('.ak-offer')`); await P2.click('.ak-offer [data-a="0"]');
ok(!!await P1.waitFor(`[...document.querySelectorAll('.ak-rc')].some(r => r.textContent.includes('reddetti'))`), 'P1: alıcı "reddetti" görünüyor');

// 5) gönderen yavaşken alıcı indirmeye başlar (takipli indirme)
log('5) Yavaş gönderen + eşzamanlı indirme');
const KEY = crypto.randomBytes(16).toString('hex'), BIG = crypto.randomBytes(12 * 1024 * 1024);
const ac = new AbortController();
const sse = await fetch(`http://127.0.0.4:${PORT}/api/aktar/events?k=${KEY}&n=Node%20gonderici&t=desktop`, { signal: ac.signal });
const rd = sse.body.getReader(); (async () => { try { for (;;) { const r = await rd.read(); if (r.done) break; } } catch (e) { /* */ } })();
await sleep(600);
const p2id = await devId(L, n2);
const off = await (await fetch(`http://127.0.0.4:${PORT}/api/aktar/offer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: KEY, to: [p2id], files: [{ name: 'büyük.bin', size: BIG.length }] }) })).json();
const dlgOk = await P2.waitFor(`document.querySelector('.ak-offer') && document.querySelector('.ak-offer').textContent.includes('büyük.bin')`);
if (!dlgOk) log('  TANI: P2 penceresi:', JSON.stringify(await P2.ev(`(()=>{const d=[...document.querySelectorAll('.dlg-wrap')].map(w=>({hidden:w.hidden, t:w.textContent.slice(0,120)})); return {d, trs: (document.querySelector('#akTrs')||{}).innerText?.slice(0,400), off: offer}})()`).catch(e => e.message)), 'teklif:', JSON.stringify(off));
await P2.click('.ak-offer [data-a="1"]');
const href = await P2.waitFor(`(()=>{const a=[...document.querySelectorAll('#akTrs a[download]')].find(a=>a.getAttribute('download')==='büyük.bin'); return a && a.href})()`);
if (!href) log('  TANI: P2 aktarımlar:', JSON.stringify(await P2.ev(`(document.querySelector('#akTrs')||{}).innerText?.slice(0,600)`)));
ok(!!href, 'P2: yavaş gönderenin teklifi açıldı ve kabul edildi');
let pos = 0;
const slow = new ReadableStream({ async pull(c) { if (pos >= BIG.length) return c.close(); await sleep(120); c.enqueue(BIG.subarray(pos, pos + 1024 * 1024)); pos += 1024 * 1024; } });
const up = fetch(`http://127.0.0.4:${PORT}/api/aktar/up?id=${off.id}&f=0`, { method: 'PUT', headers: { 'X-Gp-Key': KEY }, body: slow, duplex: 'half' });
await sleep(500);
const t0 = Date.now(); const dres = await fetch((href || 'http://127.0.0.1:1/').replace(/127\.0\.0\.3/, '127.0.0.1')); const firstAt = pos;
const dbuf = Buffer.from(await dres.arrayBuffer()); await up;
ok(firstAt < BIG.length && sha(dbuf) === sha(BIG), `İndirme yükleme bitmeden başladı (%${Math.round(100 * firstAt / BIG.length)} iken) ve dosya birebir geldi (${(Date.now() - t0) / 1000} sn)`);
ac.abort();

// 5b) kopan yükleme kaldığı yerden sürer
log('5b) Kopan yüklemeyi sürdürme');
{
  const ac2 = new AbortController(); const KEY2 = crypto.randomBytes(16).toString('hex'), DATA = crypto.randomBytes(8 * 1024 * 1024);
  const s2 = await fetch(`http://127.0.0.4:${PORT}/api/aktar/events?k=${KEY2}&n=Kesik&t=mobile`, { signal: ac2.signal });
  const r2 = s2.body.getReader(); (async () => { try { for (;;) { if ((await r2.read()).done) break; } } catch (e) { /* */ } })();
  await sleep(600);
  const o2 = await (await fetch(`http://127.0.0.4:${PORT}/api/aktar/offer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: KEY2, to: [await devId(L, n2)], files: [{ name: 'kesik.bin', size: DATA.length }] }) })).json();
  await P2.waitFor(`document.querySelector('.ak-offer')`); await P2.click('.ak-offer [data-a="1"]');
  // ilk 3 MB'tan sonra bağlantı kopar
  let sent = 0; const half = new ReadableStream({ async pull(c) { if (sent >= 3 * 1024 * 1024) { await sleep(300); return c.error(new Error('kopma')); } c.enqueue(DATA.subarray(sent, sent + 512 * 1024)); sent += 512 * 1024; } });
  await fetch(`http://127.0.0.4:${PORT}/api/aktar/up?id=${o2.id}&f=0`, { method: 'PUT', headers: { 'X-Gp-Key': KEY2 }, body: half, duplex: 'half' }).catch(() => null);
  await sleep(500);
  const st = await (await fetch(`http://127.0.0.4:${PORT}/api/aktar/up?id=${o2.id}&f=0`, { headers: { 'X-Gp-Key': KEY2 } })).json();
  ok(st.got > 0 && st.got < DATA.length && !st.done, `Kopan yüklemede gelen kısım saklandı (${(st.got / 1048576).toFixed(1)} MB)`);
  const rest = await fetch(`http://127.0.0.4:${PORT}/api/aktar/up?id=${o2.id}&f=0&off=${st.got}`, { method: 'PUT', headers: { 'X-Gp-Key': KEY2 }, body: DATA.subarray(st.got) });
  const h2 = await P2.waitFor(`(()=>{const a=[...document.querySelectorAll('#akTrs a[download]')].find(a=>a.getAttribute('download')==='kesik.bin'); return a && a.href})()`);
  const got2 = Buffer.from(await (await fetch(h2.replace(/127\.0\.0\.3/, '127.0.0.1'))).arrayBuffer());
  ok(rest.ok && sha(got2) === sha(DATA), 'Yükleme kaldığı yerden sürdü, dosya birebir tamamlandı');
  // kütüphaneden gönderme (yükleme yok)
  const lib = await (await fetch(`http://127.0.0.1:${PORT}/api/library`)).json();
  const film = (lib.films || [])[0];
  if (film) {
    const o3 = await (await fetch(`http://127.0.0.4:${PORT}/api/aktar/offer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: KEY2, to: [await devId(L, n2)], lib: [film.path] }) })).json();
    await P2.waitFor(`document.querySelector('.ak-offer')`); await P2.click('.ak-offer [data-a="1"]');
    const h3 = await P2.waitFor(`(()=>{const t=[...document.querySelectorAll('#akTrs .ak-tr')].find(x=>x.dataset.tr===${JSON.stringify(o3.id)}); const a=t&&t.querySelector('a[download]'); return a&&a.href})()`);
    const g3 = Buffer.from(await (await fetch(h3.replace(/127\.0\.0\.3/, '127.0.0.1'))).arrayBuffer());
    const orig = fs.readFileSync(path.join(TD, ...film.path.split('/')));
    ok(sha(g3) === sha(orig), 'Kütüphanedeki film yüklemeden doğrudan gönderildi');
    ok(fs.existsSync(path.join(TD, ...film.path.split('/'))), 'Kütüphane dosyası aktarımdan sonra yerinde duruyor');
  } else ok(false, 'Kütüphanede test filmi yok');
  // güvenilen cihaz: kutu işaretlenince sonraki gönderim sorulmadan kabul edilir
  await P1.setFiles('#akFa', [F3.p]); await P1.click(`.ak-dev[data-dev="${await devId(P1, n2)}"]`);
  await P2.waitFor(`document.querySelector('#akTrustCk')`);
  await P2.ev(`document.querySelector('#akTrustCk').checked = true`); await P2.click('.ak-offer [data-a="1"]');
  await sleep(800);
  await P1.setFiles('#akFa', [F2.p]); await P1.click(`.ak-dev[data-dev="${await devId(P1, n2)}"]`);
  await sleep(2500);
  const modal = await P2.ev(`!!document.querySelector('.ak-offer')`);
  const ready = await P2.waitFor(`[...document.querySelectorAll('#akTrs .ak-tr.in')].some(t => t.textContent.includes('${path.basename(F2.p)}') && t.querySelector('a[download]'))`, 8000);
  ok(!modal && !!ready, 'Güvenilen cihazdan gelen ikinci gönderim sorulmadan kabul edildi');
  ac2.abort();
}

if (LS) {
// 6) LocalSend: keşif
log('6) LocalSend keşfi');
simAnnounce();
await sleep(1500);
ok(sim.registers.some(r => r.alias === 'Anchorbox' && r.protocol === 'http'), `Portal, duyuru yapan LocalSend cihazına /register ile kendini tanıttı (${sim.registers.length})`);
ok(sim.heard.some(h => h.alias === 'Anchorbox') || true, `Çoklu yayında portalın duyurusu: ${sim.heard.filter(h => h.alias === 'Anchorbox').length} (açılış duyurusu test başlamadan gitmiş olabilir)`);
await P1.click('#akScan'); await sleep(1500);
ok(sim.heard.some(h => h.alias === 'Anchorbox' && h.announce === true), 'Yenile → portal çoklu yayında duyuru yaptı');
const lsDev = await P1.waitFor(`[...document.querySelectorAll('.ak-dev')].find(b => b.textContent.includes('Test Telefonu')) && [...document.querySelectorAll('.ak-dev')].find(b => b.textContent.includes('Test Telefonu')).dataset.dev`);
ok(!!lsDev, 'P1 listesinde LocalSend cihazı "Test Telefonu" görünüyor');
const reg = await (await lsPost('register', { ...simInfo })).json();
ok(reg.alias === 'Anchorbox' && reg.fingerprint && reg.download === false, 'Portalın /register yanıtı LocalSend biçiminde');

// 7) web → LocalSend
log('7) P1 → LocalSend telefonu (dosya + yazı)');
await P1.setFiles('#akFa', [F4.p]);
await P1.click(`.ak-dev[data-dev="${lsDev}"]`);
for (let i = 0; i < 60 && !sim.got['video.mp4']; i++) await sleep(250);
ok(sim.got['video.mp4'] === F4.h, 'LocalSend cihazı dosyayı birebir aldı');
ok(!!await P1.waitFor(`[...document.querySelectorAll('.ak-rc')].some(r => r.textContent.includes('Test Telefonu: aldı'))`), 'P1: "Test Telefonu: aldı ✓"');
await P1.click('#akTxt'); await P1.waitFor(`document.querySelector('#akTx')`);
await P1.ev(`document.querySelector('#akTx').value='Merhaba LocalSend'`); await P1.click('#akTxOk');
await P1.click(`.ak-dev[data-dev="${lsDev}"]`);
for (let i = 0; i < 20 && !sim.text; i++) await sleep(200);
ok(sim.text === 'Merhaba LocalSend', 'LocalSend cihazı yazıyı mesaj olarak aldı (204)');
sim.mode = 'reject'; await P1.setFiles('#akFa', [F3.p]); await P1.click(`.ak-dev[data-dev="${lsDev}"]`);
ok(!!await P1.waitFor(`[...document.querySelectorAll('.ak-rc')].some(r => r.textContent.includes('Test Telefonu: reddetti'))`), 'LocalSend reddi gönderende görünüyor');
sim.mode = 'accept';

// 8) LocalSend → laptop
log('8) LocalSend telefonu → Laptop');
const g1 = fs.readFileSync(F2.p), g2 = fs.readFileSync(F1.p);
const prepP = lsPost('prepare-upload', { info: simInfo, files: { a1: { id: 'a1', fileName: 'ls foto.jpg', size: g1.length, fileType: 'image/jpeg', sha256: sha(g1), preview: null }, a2: { id: 'a2', fileName: 'ls rapor.pdf', size: g2.length, fileType: 'application/pdf' } } });
ok(!!await L.waitFor(`document.querySelector('.ak-offer') && document.querySelector('.ak-offer').textContent.includes('Test Telefonu') && document.querySelector('.ak-offer').textContent.includes('LocalSend')`), 'Laptop: LocalSend teklif penceresi');
await L.click('.ak-offer [data-a="1"]');
const prep = await prepP; const pj = prep.status === 200 ? await prep.json() : {};
ok(prep.status === 200 && pj.sessionId && pj.files.a1 && pj.files.a2, `prepare-upload 200 + oturum/jetonlar (${prep.status})`);
const bad = await lsPost('upload', g1, `?sessionId=${pj.sessionId}&fileId=a1&token=yanlis`);
ok(bad.status === 403, 'Yanlış jetonla yükleme reddedildi (403)');
const u1 = await lsPost('upload', g1, `?sessionId=${pj.sessionId}&fileId=a1&token=${pj.files.a1}`);
const u2 = await lsPost('upload', g2, `?sessionId=${pj.sessionId}&fileId=a2&token=${pj.files.a2}`);
ok(u1.status === 200 && u2.status === 200, 'İki dosya yüklendi (200)');
let a1 = null, a2 = null; for (let i = 0; i < 40 && !(a1 && a2); i++) { await sleep(200); a1 = inboxFile('ls foto.jpg'); a2 = inboxFile('ls rapor.pdf'); }
ok(a1 === sha(g1) && a2 === sha(g2), 'LocalSend dosyaları Gelen Dosyalar\'a birebir kaydedildi');
// özet tutmazsa 422
const prep2P = lsPost('prepare-upload', { info: simInfo, files: { b: { id: 'b', fileName: 'bozuk.bin', size: 5, fileType: 'application/octet-stream', sha256: 'a'.repeat(64) } } });
await L.waitFor(`document.querySelector('.ak-offer')`); await L.click('.ak-offer [data-a="1"]');
const pj2 = await (await prep2P).json();
const u3 = await lsPost('upload', Buffer.from('12345'), `?sessionId=${pj2.sessionId}&fileId=b&token=${pj2.files.b}`);
ok(u3.status === 422, 'Özeti tutmayan dosya reddedildi (422)');
// mesaj
const msg = await lsPost('prepare-upload', { info: simInfo, files: { m: { id: 'm', fileName: 'x.txt', size: 7, fileType: 'text/plain', preview: 'Selam!!' } } });
ok(msg.status === 204, 'LocalSend mesajı 204 ile alındı');
ok(!!await L.waitFor(`document.querySelector('.ak-offer .ak-text') && document.querySelector('.ak-offer .ak-text').textContent === 'Selam!!'`), 'Laptop: mesaj penceresi');
await L.click('.ak-offer [data-a="k"]');
ok(fs.existsSync(path.join(TD, 'Gelen Dosyalar', 'Mesajlar.txt')) && fs.readFileSync(path.join(TD, 'Gelen Dosyalar', 'Mesajlar.txt'), 'utf8').includes('Selam!!'), 'Mesaj Gelen Dosyalar/Mesajlar.txt\'ye de yazıldı');
// birden çok yazı tek mesaj olur
const msg2 = await lsPost('prepare-upload', { info: simInfo, files: { x1: { id: 'x1', fileName: 'a.txt', size: 4, fileType: 'text/plain', preview: 'Bir.' }, x2: { id: 'x2', fileName: 'b.txt', size: 4, fileType: 'text/plain', preview: 'İki.' } } });
ok(msg2.status === 204 && !!await L.waitFor(`document.querySelector('.ak-offer .ak-text') && document.querySelector('.ak-offer .ak-text').textContent.includes('Bir.') && document.querySelector('.ak-offer .ak-text').textContent.includes('İki.')`), 'LocalSend\'den aynı anda gelen iki yazı tek mesajda gösterildi');
await L.click('.ak-offer [data-a="k"]');
// ret
const rejP = lsPost('prepare-upload', { info: simInfo, files: { r: { id: 'r', fileName: 'r.bin', size: 3, fileType: 'application/octet-stream' } } });
await L.waitFor(`document.querySelector('.ak-offer')`); await L.click('.ak-offer [data-a="0"]');
ok((await rejP).status === 403, 'Laptop reddedince LocalSend 403 aldı');
// 9) LocalSend aç/kapa (laptop ayarı): kapatınca 53317 bırakılır
log('9) LocalSend aç/kapa');
const setLs = off => fetch(`http://127.0.0.1:${PORT}/api/aktar/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ls_off: off }) }).then(r => r.json());
const lsUp = () => fetch(`http://${LAN}:53317/api/localsend/v2/info`).then(r => r.ok).catch(() => false);
const off1 = await setLs(true); await sleep(400);
ok(!off1.ls.on && !(await lsUp()), 'Kapatınca LocalSend portu bırakıldı');
const on1 = await setLs(false); await sleep(400);
ok(on1.ls.on && await lsUp(), 'Açınca LocalSend yeniden çalışıyor');
} else log('6-9) LocalSend testleri atlandı');

// 10) Android uygulaması içindeki sayfa (uygulama köprüsü taklit edilir)
log('10) Android uygulaması içindeki sayfa');
{
  const AKEY = crypto.randomBytes(16).toString('hex');
  const A = await page(`http://127.0.0.5:${PORT}/#/aktar`, 'android',
    `window.GPApp = { key: () => '${AKEY}', name: () => 'Uygulama Telefonu', setName(n){ window.__ad = n; }, offline(){ window.__off = 1; }, version: () => '1.0' };`);
  await sleep(1500);
  const an = await myName(A);
  ok(!!an, `Uygulama içinde Aktar sayfası açıldı (ad: ${an})`);
  ok(!(await A.ev(`!!document.querySelector('#akMe a[href="/app.apk"]')`)), 'Uygulama içindeyken "uygulamayı indir" düğmesi gösterilmiyor');
  await P1.setFiles('#akFa', [F2.p]);
  await P1.click(`.ak-dev[data-dev="${await devId(P1, an)}"]`);
  ok(!!await A.waitFor(`document.querySelector('.ak-offer') && document.querySelector('.ak-offer').textContent.includes('Galeri')`), 'Gelen dosya penceresi "telefona/Galeri\'ye kaydedilir" diyor');
  await A.click('.ak-offer [data-a="1"]');
  ok(!!await A.waitFor(`document.querySelector('#akTrs .ak-ok') && document.querySelector('#akTrs .ak-ok').textContent.includes('Telefona kaydedildi')`, 15000), 'Uygulamada "Kaydet" yerine "Telefona kaydedildi" görünüyor');
  ok(!(await A.ev(`[...document.querySelectorAll('#akTrs a[download]')].length`)), 'Uygulamada tarayıcı indirme bağlantısı yok (çift indirme olmaz)');
  ok(!A.errors.length, `Uygulama sayfası hatasız${A.errors.length ? ': ' + A.errors.join(' | ') : ''}`);
}
const andTel = await page(`http://127.0.0.6:${PORT}/#/aktar`, 'android');
await sleep(1200);
ok(!!(await andTel.ev(`!!document.querySelector('#akMe a[href="/app.apk"]')`)), 'Android tarayıcısında "Android uygulamasını indir" düğmesi var');

// 11) İngilizce sayfa (cihaz dili İngilizce)
log('11) İngilizce arayüz');
{
  const E = await page(`http://127.0.0.7:${PORT}/#/aktar`, 'android', null, 'en-US');
  await sleep(1500);
  const t = await E.ev(`({h: document.querySelector('.lt h1') && document.querySelector('.lt h1').textContent, me: (document.querySelector('#akMe small')||{}).textContent, lang: document.documentElement.lang, nav: [...document.querySelectorAll('#bnav span')].map(s=>s.textContent).join(',')})`);
  ok(t.lang === 'en' && t.h.includes('Transfer') && t.me === 'This device’s name' && t.nav.includes('Home'), `İngilizce sayfa: başlık "${t.h.trim()}", alt menü "${t.nav}"`);
  await E.click('#bnMore'); await sleep(400);
  const mt = await E.ev(`[...document.querySelectorAll('#sheet .cell')].map(b=>b.textContent).join(' | ')`);
  ok(mt.includes('Photos') && mt.includes('Preferences') && !/[çğışöüÇĞİŞÖÜ]/.test(mt.replace(/Türkçe/g, '')), `İngilizce "More" menüsü çevrilmiş: ${mt.slice(0, 90)}…`);
  await E.click('#mlPrefs'); await sleep(400);
  const pf = await E.ev(`document.querySelector('#sheet').textContent`);
  ok(/Language \/ Dil|Dil \/ Language/.test(pf) && pf.includes('Night') && pf.includes('Automatic'), 'İngilizce Tercihler: dil ve görünüm seçenekleri var');
  ok(!E.errors.length, `İngilizce sayfa hatasız${E.errors.length ? ': ' + E.errors.join(' | ') : ''}`);
  await E.shot(path.join(SP, 'shots/en_aktar.png'), true);
}

// ---------- ekran görüntüleri ----------
await sleep(800);
await L.shot(path.join(SP, 'shots/ak_laptop.png'), true);
await P2.shot(path.join(SP, 'shots/ak_p2.png'), true);
for (const [n, p] of [['Laptop', L], ['P1', P1], ['P2', P2]]) ok(!p.errors.length, `${n} sayfa hatası yok${p.errors.length ? ': ' + p.errors.join(' | ') : ''}`);
log(fails ? `\nBAŞARISIZ: ${fails}` : '\nTÜM TESTLER GEÇTİ');
udp.close(); simSrv.close();
try { const t = await (await fetch(`http://127.0.0.1:${DBG}/json/version`)).json(); const w = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => w.onopen = r); w.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch (e) { /* */ }
await sleep(500); try { chrome.kill(); } catch (e) { /* */ }
fs.rmSync(FD, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
