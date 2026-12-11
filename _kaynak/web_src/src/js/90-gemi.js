// ---------- Gemi: seyir panosu, gemi saati ve saat değişimi, nöbet çizelgesi, anons, kantin defteri ----------
// Yazma işlemlerini yalnızca laptop yapar; telefonlar okur. Değişiklikler Aktar olay akışıyla herkese anında gider.
const GM = { st: null, t: 0, skew: 0 };
const GM_TABS = [['seyir', 'Seyir', 'compass'], ['saat', 'Gemi saati', 'clock'], ['nobet', 'Nöbet', 'moon'], ['anons', 'Anons', 'megaphone'], ['kantin', 'Kantin', 'cart']];
async function gmLoad(force){
  if (!force && GM.st && Date.now() - GM.t < 5000) return GM.st;
  const t0 = Date.now();
  try{ GM.st = await api('/api/gemi'); GM.t = Date.now(); GM.skew = GM.st.now - (t0 + GM.t) / 2; gmAlarms(); }catch(e){}
  return GM.st;
}
async function gmPost(act, body){
  try{ GM.st = await api('/api/gemi', {json: Object.assign({act}, body || {})}); GM.t = Date.now(); gmAlarms(); return GM.st; }
  catch(e){ toast(e.message, 3000, 'alert'); throw e; }
}
const gmNow = () => Date.now() + GM.skew;
const gmClock = () => (GM.st && GM.st.clock && GM.st.clock.set) ? GM.st.clock : null;
// Gemi saatine göre "duvar saati": UTC alanları gemi saatini gösteren Date
const gmWall = ms => { const c = gmClock(); return c ? new Date(ms + c.offset * 60000) : null; };
function gmHM(ms){ const d = gmWall(ms); return d ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : new Date(ms).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit'}); }
function gmDay(ms){
  const d = gmWall(ms), opt = {weekday: 'long', day: 'numeric', month: 'long'};
  return d ? d.toLocaleDateString('tr-TR', Object.assign(opt, {timeZone: 'UTC'})) : new Date(ms).toLocaleDateString('tr-TR', opt);
}
function gmDayWord(ms){
  const key = x => { const d = gmWall(x) || new Date(x - new Date(x).getTimezoneOffset() * 60000); return Math.floor(d.getTime() / 86400000); };
  const diff = key(ms) - key(gmNow());
  return diff === 0 ? 'Bugün' : diff === 1 ? 'Yarın' : gmDay(ms);
}
const gmOff = o => 'UTC' + (o >= 0 ? '+' : '−') + pad(Math.floor(Math.abs(o) / 60)) + ':' + pad(Math.abs(o) % 60);
function gmDelta(d){ const a = Math.abs(d), t = a % 60 ? (a > 60 ? `${Math.floor(a / 60)} sa ${a % 60} dk` : `${a} dakika`) : `${a / 60} saat`; return t + (d > 0 ? ' ileri' : ' geri'); }
function gmLeft(ms){ const s = Math.max(0, (ms - gmNow()) / 1000); if (s < 3600) return `${Math.ceil(s / 60)} dk`; const h = Math.floor(s / 3600); return h < 48 ? `${h} sa ${Math.floor(s % 3600 / 60)} dk` : `${Math.floor(h / 24)} gün ${h % 24} sa`; }
// datetime-local değeri gemi saati sayılır
function gmFromInput(v){ if (!v) return 0; const c = gmClock(); if (!c) return new Date(v).getTime(); const [d, t] = v.split('T'), [Y, M, D] = d.split('-').map(Number), [h, m] = t.split(':').map(Number); return Date.UTC(Y, M - 1, D, h, m) - c.offset * 60000; }
function gmToInput(ms){ if (!ms) return ''; const d = gmWall(ms) || new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); }
const gmNextChange = () => ((GM.st && GM.st.clock.changes) || []).find(c => !c.done && c.at * 1000 > gmNow());
const gmMe = () => store.get('gp_gm_me', '') || store.get('gp_name', '') || '';
const gmMoney = v => (GM.st ? GM.st.cur : '') + ' ' + (Math.round(v * 100) / 100).toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2});

// ---------- nöbet: şu anki ve sıradaki ----------
const gmMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
function gmShipMin(){ const d = gmWall(gmNow()) || new Date(); return gmClock() ? d.getUTCHours() * 60 + d.getUTCMinutes() : d.getHours() * 60 + d.getMinutes(); }
const gmOnWatch = (w, m) => { const s = gmMin(w.start), e = gmMin(w.end); return s < e ? (m >= s && m < e) : (m >= s || m < e); };
function gmMyWatches(){ const me = gmMe().toLowerCase(); return me ? ((GM.st && GM.st.watches) || []).filter(w => (w.people || []).some(p => p.toLowerCase() === me)) : []; }
// sıradaki başlangıcın gerçek zamanı (ms)
function gmNextStart(w){ const m = gmShipMin(), d = ((gmMin(w.start) - m) + 1440) % 1440 || 1440; return gmNow() + d * 60000 - (gmNow() % 60000); }

// Android uygulaması nöbetten 15 dk önce bildirim verir (her gün tekrar)
function gmAlarms(){
  if (!APP || typeof APP.alarms !== 'function') return;
  const on = store.get('gp_gm_rem', false), list = [];
  if (on){
    gmMyWatches().forEach(w => list.push({id: 'w' + w.id, at: gmNextStart(w) - 15 * 60000, title: `${w.name} nöbeti 15 dk sonra`, text: `${w.start}–${w.end}`, repeat: 86400000}));
    store.get('gp_watch', []).forEach((w, i) => list.push({id: 'k' + i, at: gmNextStart({start: `${pad(w[0])}:00`}) - 15 * 60000, title: `Nöbet 15 dk sonra (${pad(w[0])}:00)`, text: `${pad(w[0])}:00–${pad(w[1])}:00`, repeat: 86400000}));
  }
  const s = JSON.stringify(list.map(x => Object.assign({}, x, {at: x.at < Date.now() ? x.at + 86400000 : x.at})));
  if (s !== GM.lastAlarms){ GM.lastAlarms = s; try{ APP.alarms(s); }catch(e){} }
}

// ---------- olaylar (Aktar akışından) ----------
function gmOnAnons(a){
  if (!a || !a.text) return;
  store.set('gp_gm_seen', a.id);
  if (navigator.vibrate) navigator.vibrate([60, 60, 60]);
  toast('Anons: ' + a.text, 9000, 'megaphone');
  gmLoad(true).then(gmRefreshView);
}
function gmOnEvent(e){
  if (e.t === 'clock.add') toast(`Saat değişimi: ${gmDayWord(e.at * 1000)} ${gmHM(e.at * 1000)} · ${gmDelta(e.delta)}`, 7000, 'clock');
  if (e.t === 'clock.done') toast(`Gemi saati ${gmDelta(e.delta)} alındı`, 7000, 'clock');
  gmLoad(true).then(gmRefreshView);
}
function gmRefreshView(){
  const h = route().head;
  if (h === 'gemi' && $('#sheet').hidden) renderGemi(route().arg);
  else if (h === ''){ const el = $('#homeGemi'); if (el) el.innerHTML = gmHome(); }
}
// açılışta görülmemiş son anons (12 saat içindeyse)
async function gmCatchUp(){
  const st = await gmLoad(); if (!st) return;
  const a = (st.anons || [])[0];
  if (a && a.id !== store.get('gp_gm_seen', 0) && gmNow() / 1000 - a.at < 12 * 3600){ store.set('gp_gm_seen', a.id); toast('Anons: ' + a.text, 9000, 'megaphone'); }
}

// ---------- ana sayfa kutusu ----------
function gmHome(){
  const st = GM.st; if (!st) return '';
  const out = [], v = st.voyage || {}, p = st.pos;
  const a = (st.anons || [])[0];
  if (a && gmNow() / 1000 - a.at < 24 * 3600) out.push(`<a class="eg-live red" href="#/gemi/anons">${icon('megaphone')}<span><b>${esc(a.text)}</b><small>Anons · ${gmDayWord(a.at * 1000)} ${gmHM(a.at * 1000)}</small></span></a>`);
  const c = gmNextChange();
  if (c && c.at * 1000 - gmNow() < 48 * 3600000) out.push(`<a class="eg-live gold" href="#/gemi/saat">${icon('clock')}<span><b>Saat ${gmDelta(c.delta)} alınacak</b><small>${gmDayWord(c.at * 1000)} ${gmHM(c.at * 1000)} · ${gmLeft(c.at * 1000)} sonra${c.note ? ' · ' + esc(c.note) : ''}</small></span></a>`);
  if (v.to || p){
    const dist = p && p.dist != null ? p.dist : v.left, eta = (p && p.eta) || v.eta;
    out.push(`<a class="eg-live blue" href="#/gemi">${icon('compass')}<span><b>${v.to ? `${v.from ? esc(v.from) + ' → ' : ''}${esc(v.to)}` : 'Seyir'}</b><small>${[dist ? `${Math.round(dist)} mil kaldı` : '', eta ? `ETA ${gmDayWord(eta * 1000)} ${gmHM(eta * 1000)}` : '', p ? `${p.sog.toFixed(1)} kn` : ''].filter(Boolean).join(' · ') || 'Ayrıntılar'}</small></span></a>`);
  }
  const mw = gmMyWatches().map(w => ({w, at: gmNextStart(w), on: gmOnWatch(w, gmShipMin())})).sort((x, y) => (y.on - x.on) || (x.at - y.at))[0];
  if (mw) out.push(`<a class="eg-live purple" href="#/gemi/nobet">${icon('moon')}<span><b>${mw.on ? `Şu an ${esc(mw.w.name)} nöbetindesin` : `Sıradaki nöbetin ${mw.w.start}`}</b><small>${mw.on ? `${mw.w.start}–${mw.w.end}` : `${esc(mw.w.name)} · ${gmLeft(mw.at)} sonra`}</small></span></a>`);
  return out.length ? `<div class="eg-lives">${out.join('')}</div>` : '';
}

// ---------- sayfa ----------
function renderGemi(arg){
  const tab = GM_TABS.some(t => t[0] === arg) ? arg : 'seyir';
  setTitle((GM_TABS.find(t => t[0] === tab) || [])[1] || 'Gemi');
  const shell = body => pageHead('anchor', 'Gemi', '', isLocal ? 'Seyir, gemi saati, nöbet, anons ve kantin. Buradan değiştirdiğin her şey telefonlara anında gider.' : 'Seyir, gemi saati, nöbet çizelgesi, anonslar ve kantin fiyatları.') +
    `<div class="seg-c wide gm-tabs" role="tablist">${GM_TABS.map(([k, l, ic]) => `<a href="#/gemi/${k}" class="${k === tab ? 'on' : ''}" role="tab" aria-selected="${k === tab}">${icon(ic)}<span>${l}</span></a>`).join('')}</div><div id="gmB">${body}</div>`;
  if (!GM.st){ view.innerHTML = shell('<div class="empty"><p>Yükleniyor…</p></div>'); gmLoad(true).then(() => { if (route().head === 'gemi') renderGemi(arg); }); return; }
  view.innerHTML = shell('');
  ({seyir: gmSeyir, saat: gmSaat, nobet: gmNobet, anons: gmAnons, kantin: gmKantin})[tab]();
  if (!GM.timer){ GM.timer = every(30000, () => { if (route().head === 'gemi' && $('#sheet').hidden) gmLoad(true).then(() => renderGemi(route().arg)); }); S.ios.push({disconnect: () => { GM.timer = 0; }}); }
}
const gmRow = (k, v) => v ? `<div class="cell"><span class="ct">${k}</span><span class="cv">${v}</span></div>` : '';
const fmtLL = (x, pos, neg) => { const a = Math.abs(x), d = Math.floor(a); return `${d}° ${((a - d) * 60).toFixed(2)}′ ${x >= 0 ? pos : neg}`; };

function gmSeyir(){
  const st = GM.st, v = st.voyage || {}, p = st.pos, el = $('#gmB');
  const dist = p && p.dist != null ? p.dist : v.left, eta = (p && p.eta) || v.eta;
  el.innerHTML = `<div class="card gm-voy"><small>${v.from || v.to ? 'Sefer' : 'Sefer bilgisi girilmedi'}</small><b>${v.from ? esc(v.from) : ''}${v.from && v.to ? ` <span>${icon('chev')}</span> ` : ''}${v.to ? esc(v.to) : ''}</b>
      ${dist || eta ? `<div class="gm-big">${dist ? `<div><b>${Math.round(dist).toLocaleString('tr-TR')}</b><small>mil kaldı</small></div>` : ''}${eta ? `<div><b>${gmHM(eta * 1000)}</b><small>ETA · ${esc(gmDayWord(eta * 1000))}</small></div><div><b>${gmLeft(eta * 1000)}</b><small>kaldı</small></div>` : ''}</div>` : ''}</div>
    <div class="group">
      ${p ? gmRow('Konum', `${fmtLL(p.lat, 'K', 'G')} · ${fmtLL(p.lon, 'D', 'B')}`) + gmRow('Hız', `${p.sog.toFixed(1)} knot`) + gmRow('Rota', `${Math.round(p.cog)}°`) + gmRow('Kaynak', `NMEA (${esc(p.src)}) · ${Math.max(0, Math.round((gmNow() - p.at) / 1000))} sn önce`) : ''}
      ${gmRow('Hava', esc(v.weather || ''))}${gmRow('Not', esc(v.note || ''))}
      ${!p && !v.weather && !v.note ? `<div class="cell"><span class="ct mut">${isLocal ? 'Henüz bilgi yok. Düzenle ile ekle.' : 'Köprüüstü henüz bilgi girmedi.'}</span></div>` : ''}
    </div>
    ${p && p.dist != null ? '<p class="gf">Kalan mesafe ve ETA, varış noktasına büyük daire uzaklığı ve anlık hızla hesaplanır; rotanın kıvrımlarını bilmez.</p>' : ''}
    ${isLocal ? `<button class="btn" id="gmEd">${icon('edit')} Düzenle</button>` : ''}`;
  if (isLocal) $('#gmEd').onclick = () => {
    const n = v.nmea || '', kind = n.startsWith('udp:') ? 'udp' : n.startsWith('tcp:') ? 'tcp' : '';
    openSheet(`<h3>Seyir bilgisi</h3><form id="gvf" class="eg-form">
      <div class="gm-2"><input class="inp" id="gvFrom" maxlength="60" placeholder="Nereden (ör. İstanbul)" value="${esc(v.from || '')}"><input class="inp" id="gvTo" maxlength="60" placeholder="Nereye (ör. Rotterdam)" value="${esc(v.to || '')}"></div>
      <label class="gm-l">ETA (gemi saati)<input class="inp" type="datetime-local" id="gvEta" value="${gmToInput(v.eta * 1000)}"></label>
      <label class="gm-l">Kalan mesafe (mil)<input class="inp" type="number" min="0" step="1" id="gvLeft" value="${v.left || ''}"></label>
      <input class="inp" id="gvW" maxlength="200" placeholder="Hava (ör. Kuzeybatı 5, dalga 2 m)" value="${esc(v.weather || '')}">
      <textarea class="inp" id="gvN" rows="3" maxlength="400" placeholder="Not (ör. Yarın sabah pilot alınacak)">${esc(v.note || '')}</textarea>
      <p class="gh">Otomatik konum (NMEA)</p>
      <select class="inp" id="gvK"><option value="">Kapalı</option><option value="udp" ${kind === 'udp' ? 'selected' : ''}>UDP yayını dinle</option><option value="tcp" ${kind === 'tcp' ? 'selected' : ''}>TCP sunucusuna bağlan</option></select>
      <input class="inp" id="gvA" placeholder="UDP portu (ör. 10110) ya da ip:port" value="${esc(n.replace(/^(udp|tcp):/, ''))}">
      <div class="gm-2"><input class="inp" id="gvLa" inputmode="decimal" placeholder="Varış enlemi (ör. 51.95)" value="${v.dest_lat ?? ''}"><input class="inp" id="gvLo" inputmode="decimal" placeholder="Varış boylamı (ör. 4.05)" value="${v.dest_lon ?? ''}"></div>
      <p class="gf">Köprüüstü sistemi ya da bir NMEA çoklayıcısı ağa yayın yapıyorsa konum, hız ve rota kendiliğinden gelir. Varış noktasının koordinatını girersen kalan mil ve ETA otomatik hesaplanır (güney ve batı için eksi).</p>
      <button class="btn block">Kaydet</button></form>`);
    $('#gvf').onsubmit = async e => {
      e.preventDefault();
      const num = id => { const x = $(id).value.trim().replace(',', '.'); return x === '' ? null : Number(x); };
      const k = $('#gvK').value, adr = $('#gvA').value.trim();
      try{ await gmPost('voyage.set', {voyage: {from: $('#gvFrom').value, to: $('#gvTo').value, eta: Math.round(gmFromInput($('#gvEta').value) / 1000), left: num('#gvLeft') || 0,
        weather: $('#gvW').value, note: $('#gvN').value, dest_lat: num('#gvLa'), dest_lon: num('#gvLo'), nmea: k && adr ? `${k}:${adr}` : ''}}); closeSheet(); renderGemi('seyir'); }catch(x){}
    };
  };
}

function gmSaat(){
  const st = GM.st, c = st.clock, el = $('#gmB');
  const pend = (c.changes || []).filter(x => !x.done), past = (c.changes || []).filter(x => x.done);
  const devOff = -new Date().getTimezoneOffset(), diff = c.set ? c.offset - devOff : 0;
  el.innerHTML = `<div class="card gm-clock"><small>${c.set ? 'Gemi saati · ' + gmOff(c.offset) : 'Gemi saati ayarlanmadı · cihaz saati'}</small><b id="gmT"></b><span id="gmD"></span>
      ${c.set && diff ? `<p class="gm-warn">${icon('alert')}<span>Bu cihazın saati gemi saatinden ${gmDelta(-diff).replace(' ileri', ' ileride').replace(' geri', ' geride')}.</span></p>` : ''}</div>
    <p class="gh">Saat değişimleri</p>
    <div class="group">${pend.length ? pend.map(x => `<div class="cell"><span class="ib gm-ib ${x.delta > 0 ? 'fw' : 'bw'}">${icon('clock')}</span><span class="ct"><b>${gmDelta(x.delta)}</b><small>${esc(gmDayWord(x.at * 1000))} ${gmHM(x.at * 1000)} · ${gmLeft(x.at * 1000)} sonra${x.note ? ' · ' + esc(x.note) : ''}</small></span>${isLocal ? `<button class="ibtn sm gray" data-cdel="${x.id}" aria-label="Kaldır">${icon('trash')}</button>` : ''}</div>`).join('')
      : `<div class="cell"><span class="ct mut">Duyurulmuş saat değişimi yok</span></div>`}
      ${past.map(x => `<div class="cell"><span class="ct"><b class="mut">${gmDelta(x.delta)} · uygulandı</b><small>${esc(gmDayWord(x.at * 1000))} ${gmHM(x.at * 1000)}</small></span></div>`).join('')}</div>
    <p class="gf">Zamanı gelince Salon ekranı ve portaldaki gemi saati kendiliğinden ayarlanır; telefonlara bildirim gider. Telefonların kendi saatini herkes kendisi düzeltmeli.</p>
    ${isLocal ? `<p class="gh">Laptop</p><form class="card eg-form" id="gcf">
      <label class="gm-l">Gemi saati (UTC farkı)<select class="inp" id="gcO">${[...Array(53)].map((_, i) => { const o = (i - 24) * 30; return `<option value="${o}" ${(c.set ? c.offset : devOff) === o ? 'selected' : ''}>${gmOff(o)}</option>`; }).join('')}</select></label>
      <button class="btn sm gray" type="button" id="gcSet">Gemi saatini ayarla</button></form>
      <form class="card eg-form" id="gaf"><b>Saat değişimi duyur</b>
      <div class="gm-2"><label class="gm-l">Ne zaman (gemi saati)<input class="inp" type="datetime-local" id="gaAt" required></label>
      <label class="gm-l">Ne kadar<select class="inp" id="gaD">${[60, -60, 30, -30, 120, -120].map(d => `<option value="${d}">${gmDelta(d)}</option>`).join('')}</select></label></div>
      <input class="inp" id="gaN" maxlength="200" placeholder="Not (ör. Doğuya gidiyoruz, nöbetler 20 dk kısalır)">
      <button class="btn">Duyur</button></form>` : ''}`;
  const tick = () => { const t = $('#gmT'); if (!t) return; const n = gmNow(); t.textContent = gmWall(n) ? `${gmHM(n)}:${pad((gmWall(n)).getUTCSeconds())}` : new Date(n).toLocaleTimeString('tr-TR'); $('#gmD').textContent = gmDay(n); };
  tick(); every(1000, tick);
  $$('[data-cdel]').forEach(b => b.onclick = async () => { await gmPost('clock.del', {id: +b.dataset.cdel}); renderGemi('saat'); });
  if (isLocal){
    const nx = new Date(gmNow() + 86400000); // varsayılan: yarın 01:00
    const w = gmWall(nx.getTime()) || nx; $('#gaAt').value = `${w.toISOString().slice(0, 10)}T01:00`;
    $('#gcSet').onclick = async () => { await gmPost('clock.set', {offset: +$('#gcO').value}); toast('Gemi saati ayarlandı', 1800, 'check'); renderGemi('saat'); };
    $('#gaf').onsubmit = async e => { e.preventDefault(); const at = gmFromInput($('#gaAt').value); if (at < gmNow()) return toast('Geçmiş bir zaman seçildi', 2000, 'alert');
      await gmPost('clock.add', {at: Math.round(at / 1000), delta: +$('#gaD').value, note: $('#gaN').value}); toast('Duyuruldu; telefonlara bildirim gitti', 2200, 'check'); renderGemi('saat'); };
  }
}

function gmNobet(){
  const st = GM.st, W = st.watches || [], m = gmShipMin(), me = gmMe(), el = $('#gmB');
  const names = [...new Set(W.flatMap(w => w.people || []))].sort((a, b) => a.localeCompare(b, 'tr'));
  const canAlarm = APP && typeof APP.alarms === 'function';
  el.innerHTML = `<div class="group">${W.length ? W.map(w => { const on = gmOnWatch(w, m), mine = me && (w.people || []).some(p => p.toLowerCase() === me.toLowerCase());
      return `<div class="cell gm-w ${on ? 'on' : ''} ${mine ? 'mine' : ''}"><span class="gm-wt"><b>${w.start}</b><small>${w.end}</small></span><span class="ct"><b>${esc(w.name)}${on ? ' <em>Şu an</em>' : ''}</b><small>${(w.people || []).map(esc).join(', ') || '—'}</small></span>
        ${isLocal ? `<button class="ibtn sm gray" data-wed="${w.id}" aria-label="Düzenle">${icon('edit')}</button><button class="ibtn sm gray" data-wdel="${w.id}" aria-label="Kaldır">${icon('trash')}</button>` : ''}</div>`; }).join('')
    : `<div class="cell"><span class="ct mut">${isLocal ? 'Henüz nöbet çizelgesi yok. Aşağıdan ekle.' : 'Köprüüstü henüz nöbet çizelgesi girmedi.'}</span></div>`}</div>
    <p class="gf">Saatler ${gmClock() ? 'gemi saatine (' + gmOff(gmClock().offset) + ')' : 'cihaz saatine'} göredir.</p>
    <p class="gh">Ben</p><div class="group">
      <div class="cell"><span class="ct">Adım</span><select class="inp sm" id="gnMe"><option value="">Seç</option>${[...new Set([...names, me].filter(Boolean))].map(n => `<option ${n === me ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <label class="cell"><span class="ct">Nöbetimden 15 dk önce hatırlat<small>${canAlarm ? 'Telefon kilitliyken de bildirim gelir; her gün tekrarlar. Kendim için › Vardiya ve uyku’daki saatlerin de dahil.' : 'Bu sayfa açıkken hatırlatır. Kilit ekranında bildirim için Android uygulamasını kullan.'}</small></span><span class="sw"><input type="checkbox" id="gnRem" ${store.get('gp_gm_rem', false) ? 'checked' : ''}><i></i></span></label></div>
    ${isLocal ? `<p class="gh">Laptop</p><form class="card eg-form" id="gwf"><input type="hidden" id="gwId"><input class="inp" id="gwN" maxlength="40" placeholder="Nöbet adı (ör. 00–04 nöbeti)" required>
      <div class="gm-2"><label class="gm-l">Başlangıç<input class="inp" type="time" id="gwS" value="00:00" required></label><label class="gm-l">Bitiş<input class="inp" type="time" id="gwE" value="04:00" required></label></div>
      <input class="inp" id="gwP" maxlength="300" placeholder="Kişiler, virgülle (ör. 2. Zabit Ali, Usta gemici Veli)">
      <button class="btn" id="gwB">Ekle</button></form>` : ''}`;
  $('#gnMe').onchange = e => { store.set('gp_gm_me', e.target.value); gmAlarms(); renderGemi('nobet'); };
  $('#gnRem').onchange = e => { store.set('gp_gm_rem', e.target.checked); GM.lastAlarms = ''; gmAlarms(); if (e.target.checked && !gmMe() && !store.get('gp_watch', []).length) toast('Önce adını seç', 2200, 'info'); };
  if (isLocal){
    $$('[data-wdel]').forEach(b => b.onclick = async () => { await gmPost('watch.del', {id: +b.dataset.wdel}); renderGemi('nobet'); });
    $$('[data-wed]').forEach(b => b.onclick = () => { const w = W.find(x => x.id === +b.dataset.wed); $('#gwId').value = w.id; $('#gwN').value = w.name; $('#gwS').value = w.start; $('#gwE').value = w.end; $('#gwP').value = (w.people || []).join(', '); $('#gwB').textContent = 'Kaydet'; $('#gwN').focus(); });
    $('#gwf').onsubmit = async e => { e.preventDefault(); if ($('#gwS').value === $('#gwE').value) return toast('Başlangıç ve bitiş aynı olamaz', 2000, 'alert');
      await gmPost('watch.add', {id: +$('#gwId').value || 0, name: $('#gwN').value, start: $('#gwS').value, end: $('#gwE').value, people: $('#gwP').value.split(',').map(s => s.trim()).filter(Boolean)}); renderGemi('nobet'); };
  }
}
// sayfa açıkken (uygulama yoksa) hatırlatma
setInterval(() => {
  if (APP && typeof APP.alarms === 'function') return;
  if (!store.get('gp_gm_rem', false) || !GM.st) return;
  const m = gmShipMin();
  gmMyWatches().forEach(w => { const d = ((gmMin(w.start) - m) + 1440) % 1440; const k = w.id + ':' + Math.floor(gmNow() / 3600000);
    if (d === 15 && GM.remDone !== k){ GM.remDone = k; if (navigator.vibrate) navigator.vibrate([200, 100, 200]); toast(`${w.name} nöbeti 15 dk sonra (${w.start})`, 12000, 'moon'); } });
}, 30000);

function gmAnons(){
  const st = GM.st, A = st.anons || [], el = $('#gmB');
  el.innerHTML = `${isLocal ? `<form class="card eg-form" id="gnf"><textarea class="inp" id="gnT" rows="3" maxlength="500" placeholder="Ör. Saat 15:00'te salonda yangın tatbikatı brifingi" required></textarea><button class="btn">${icon('megaphone')} Herkese duyur</button>
      <p class="gf" style="margin:0">Telefonlarda bildirim olarak çıkar, telsizi açık olanlara da gider. Sesli anons için Telsiz sayfasındaki “Herkese anons” düğmesini kullan.</p></form>` : ''}
    <div class="group">${A.length ? A.map(a => `<div class="cell"><span class="ib gm-ib an">${icon('megaphone')}</span><span class="ct"><b class="gm-at">${esc(a.text)}</b><small>${esc(gmDayWord(a.at * 1000))} ${gmHM(a.at * 1000)}</small></span>${isLocal ? `<button class="ibtn sm gray" data-adel="${a.id}" aria-label="Kaldır">${icon('trash')}</button>` : ''}</div>`).join('')
      : `<div class="cell"><span class="ct mut">Henüz anons yok</span></div>`}</div>`;
  if (A[0]) store.set('gp_gm_seen', A[0].id);
  $$('[data-adel]').forEach(b => b.onclick = async () => { await gmPost('anons.del', {id: +b.dataset.adel}); renderGemi('anons'); });
  if (isLocal) $('#gnf').onsubmit = async e => { e.preventDefault(); await gmPost('anons.add', {text: $('#gnT').value}); toast('Anons gönderildi', 1800, 'check'); renderGemi('anons'); };
}

function gmKantin(){
  const st = GM.st, I = st.items || [], el = $('#gmB');
  if (!isLocal){
    el.innerHTML = `<p class="gh">Fiyat listesi</p><div class="group">${I.length ? I.map(i => `<div class="cell"><span class="ct">${esc(i.name)}</span><span class="cv"><b>${gmMoney(i.price)}</b></span></div>`).join('') : `<div class="cell"><span class="ct mut">Fiyat listesi girilmedi</span></div>`}</div>
      <p class="gf">Hesabını kaptan ya da kantin sorumlusu tutar; borcunu ondan öğrenebilirsin.</p>`;
    return;
  }
  const S0 = st.sales || [], months = [...new Set(S0.map(s => new Date(s.at * 1000).toISOString().slice(0, 7)))].sort().reverse();
  const cur = new Date(gmNow()).toISOString().slice(0, 7); if (!months.includes(cur)) months.unshift(cur);
  const mon = GM.mon && months.includes(GM.mon) ? GM.mon : months[0];
  const inMon = S0.filter(s => new Date(s.at * 1000).toISOString().slice(0, 7) === mon);
  const per = {}; inMon.forEach(s => { (per[s.person] = per[s.person] || {t: 0, list: []}).t += s.qty * s.price; per[s.person].list.push(s); });
  const people = Object.keys(per).sort((a, b) => a.localeCompare(b, 'tr')), all = [...new Set(S0.map(s => s.person))].sort((a, b) => a.localeCompare(b, 'tr'));
  const total = people.reduce((t, p) => t + per[p].t, 0), unpaid = people.filter(p => !st.paid[p + '|' + mon]).reduce((t, p) => t + per[p].t, 0);
  el.innerHTML = `<form class="card eg-form" id="ksf"><b>Satış yaz</b>
      <input class="inp" id="ksP" list="ksPl" maxlength="40" placeholder="Kim (ör. Usta gemici Veli)" required><datalist id="ksPl">${all.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
      <div class="gm-2"><select class="inp" id="ksI" required>${I.length ? I.map(i => `<option value="${i.id}">${esc(i.name)} · ${gmMoney(i.price)}</option>`).join('') : '<option value="">Önce ürün ekle</option>'}</select><input class="inp" id="ksQ" type="number" min="1" max="999" value="1" required></div>
      <button class="btn" ${I.length ? '' : 'disabled'}>Yaz</button></form>
    <div class="sh"><h2>Hesaplar</h2><select class="inp sm" id="ksM">${months.map(m => `<option ${m === mon ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
    <div class="group">${people.length ? people.map(p => { const paid = !!st.paid[p + '|' + mon];
      return `<details class="cell gm-acc ${paid ? 'paid' : ''}"><summary><span class="ct"><b>${esc(p)}</b><small>${per[p].list.length} satış${paid ? ' · ödendi' : ''}</small></span><span class="cv"><b>${gmMoney(per[p].t)}</b></span></summary>
        <div class="gm-accb">${per[p].list.map(s => `<div><span>${new Date(s.at * 1000).toLocaleDateString('tr-TR', {day: 'numeric', month: 'short'})} · ${s.qty} × ${esc(s.item)}</span><b>${gmMoney(s.qty * s.price)}</b><button class="ibtn sm gray" data-sdel="${s.id}" aria-label="Sil">${icon('trash')}</button></div>`).join('')}
        <label class="gm-paid"><span class="sw"><input type="checkbox" data-paid="${esc(p)}" ${paid ? 'checked' : ''}><i></i></span> Ödendi</label></div></details>`; }).join('')
      : `<div class="cell"><span class="ct mut">Bu ay satış yok</span></div>`}
      ${people.length ? `<div class="cell"><span class="ct"><b>Toplam</b><small>Ödenmemiş ${gmMoney(unpaid)}</small></span><span class="cv"><b>${gmMoney(total)}</b></span></div>` : ''}</div>
    ${people.length ? `<button class="btn gray" id="ksCsv">${icon('download')} Bu ayı tablo olarak indir (CSV)</button>` : ''}
    <p class="gh">Ürünler ve fiyatlar</p><div class="group">${I.map(i => `<div class="cell"><span class="ct">${esc(i.name)}</span><span class="cv">${gmMoney(i.price)}</span><button class="ibtn sm gray" data-ied="${i.id}" aria-label="Düzenle">${icon('edit')}</button><button class="ibtn sm gray" data-idel="${i.id}" aria-label="Kaldır">${icon('trash')}</button></div>`).join('')}
      <form class="cell gm-iadd" id="kif"><input type="hidden" id="kiId"><input class="inp" id="kiN" maxlength="50" placeholder="Ürün (ör. Çikolata)" required><input class="inp" id="kiP" type="number" min="0" step="0.01" placeholder="Fiyat" required><button class="btn sm" id="kiB">Ekle</button></form></div>
    <div class="group"><div class="cell"><span class="ct">Para birimi</span><select class="inp sm" id="kCur">${['$', '€', '₺', '£'].map(c => `<option ${c === st.cur ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    <p class="gf">Telefonlar yalnızca fiyat listesini görür; hesaplar yalnızca bu laptopta.</p>`;
  $('#ksM').onchange = e => { GM.mon = e.target.value; renderGemi('kantin'); };
  $('#ksf').onsubmit = async e => { e.preventDefault(); await gmPost('sale.add', {person: $('#ksP').value, id: +$('#ksI').value, qty: +$('#ksQ').value}); GM.mon = cur; toast('Yazıldı', 1200, 'check'); renderGemi('kantin'); setTimeout(() => { const p = $('#ksP'); if (p) p.focus(); }, 50); };
  $$('[data-sdel]').forEach(b => b.onclick = async e => { e.preventDefault(); await gmPost('sale.del', {id: +b.dataset.sdel}); renderGemi('kantin'); });
  $$('[data-paid]').forEach(b => b.onchange = async () => { await gmPost('paid', {person: b.dataset.paid, month: mon, on: b.checked}); renderGemi('kantin'); });
  $$('[data-idel]').forEach(b => b.onclick = async () => { await gmPost('item.del', {id: +b.dataset.idel}); renderGemi('kantin'); });
  $$('[data-ied]').forEach(b => b.onclick = () => { const i = I.find(x => x.id === +b.dataset.ied); $('#kiId').value = i.id; $('#kiN').value = i.name; $('#kiP').value = i.price; $('#kiB').textContent = 'Kaydet'; $('#kiN').focus(); });
  $('#kif').onsubmit = async e => { e.preventDefault(); await gmPost('item.add', {id: +$('#kiId').value || 0, name: $('#kiN').value, price: +$('#kiP').value}); renderGemi('kantin'); };
  $('#kCur').onchange = async e => { await gmPost('cur', {cur: e.target.value}); renderGemi('kantin'); };
  const csv = $('#ksCsv'); if (csv) csv.onclick = () => {
    const q = x => '"' + String(x).replace(/"/g, '""') + '"', rows = [['Kişi', 'Tarih', 'Ürün', 'Adet', 'Birim fiyat', 'Tutar', 'Ödendi']];
    people.forEach(p => per[p].list.forEach(s => rows.push([p, new Date(s.at * 1000).toISOString().slice(0, 10), s.item, s.qty, s.price.toFixed(2), (s.qty * s.price).toFixed(2), st.paid[p + '|' + mon] ? 'evet' : 'hayır'])));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(q).join(';')).join('\r\n')], {type: 'text/csv'})); a.download = `kantin-${mon}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
}
