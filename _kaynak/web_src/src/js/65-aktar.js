// ---------- Aktar: cihazdan cihaza dosya ve yazı (uygulama gerekmez; LocalSend cihazlarıyla da çalışır) ----------
function akAlias(){
  const n = String(store.get('gp_name', '') || '').trim(); if (n) return n.slice(0, 32);
  const a = ['Neşeli','Hızlı','Sakin','Cesur','Meraklı','Şanslı','Uykucu','Çevik','Usta','Gülen'], b = ['Yunus','Martı','Balina','Ahtapot','Fok','Pelikan','Orkinos','Denizatı','Albatros','Kaplumbağa'];
  const r = () => crypto.getRandomValues(new Uint32Array(1))[0];
  return a[r() % a.length] + ' ' + b[r() % b.length];
}
// Android uygulamasının içindeysek kimliği uygulama verir: sayfa ve arka plan hizmeti aynı cihaz olarak görünür.
const APP = (() => { try{ return window.GPApp && GPApp.key ? window.GPApp : null; }catch(e){ return null; } })();
const AK = (() => {
  let key = APP ? APP.key() : store.get('gp_akey', '');
  if (!/^[0-9a-f]{32}$/.test(key)){ const b = new Uint8Array(16); crypto.getRandomValues(b); key = [...b].map(x => x.toString(16).padStart(2, '0')).join(''); store.set('gp_akey', key); }
  let name = store.get('gp_aname', '') || (APP ? APP.name() : ''); if (!name){ name = akAlias(); store.set('gp_aname', name); }
  if (APP) APP.setName(name);
  return { key, name, id: null, kind: (isIOS || isAndroid || /Mobi/i.test(navigator.userAgent)) ? 'mobile' : 'desktop',
    devs: [], trs: new Map(), es: null, ok: false, ls: null, local: isLocal, sel: [], out: new Map(), up: new Set(), err: {}, spd: {},
    multi: false, pick: new Set(), seen: new Set(store.get('gp_akseen', [])), queue: [], showing: null, pend: 0,
    trust: new Map((store.get('gp_aktrust', []) || []).map(t => [t.id, t.name])), set: null,
    block: new Map((store.get('gp_akblock', []) || []).map(t => [t.id, t.name])), hide: !!store.get('gp_akhide', false) };
})();
const akDl = (t, i, inline) => `/api/aktar/dl?id=${t.id}&f=${i}&t=${t.my.token}${inline ? '&inline=1' : ''}`;
const akIcon = k => icon(k === 'mobile' ? 'phone' : 'laptop');
const akVia = d => d.via === 'localsend' ? 'LocalSend uygulaması' : d.via === 'laptop' ? 'Gelen Dosyalar klasörüne' : (d.kind === 'mobile' ? 'Telefon · tarayıcı' : 'Bilgisayar · tarayıcı');
const akSaveTrust = () => { store.set('gp_aktrust', [...AK.trust].map(([id, name]) => ({id, name}))); store.set('gp_akblock', [...AK.block].map(([id, name]) => ({id, name}))); };
const akSelName = s => s.file ? (s.file.webkitRelativePath || s.file.name) : s.lib ? s.name : '';
const akTotal = t => (t.files || []).reduce((a, f) => a + f.size, 0);
const akGot = t => (t.files || []).reduce((a, f) => a + Math.min(f.got, f.size), 0);
const akPending = () => { let n = 0; AK.trs.forEach(t => { if (t.role === 'in' && t.my && t.my.state === 'bekliyor' && !t.my.hidden) n++; }); return n; };
function akLinkify(s){ return esc(s).replace(/https?:\/\/[^\s<>"']+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`); }
function copyText(s){
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(s).then(() => true, () => false);
  const ta = document.createElement('textarea'); ta.value = s; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, s.length); let ok = false; try{ ok = document.execCommand('copy'); }catch(e){} ta.remove(); return Promise.resolve(ok);
}

// ---------- Bağlantı (sunucudan anlık olaylar) ----------
function akStart(){
  if (AK.es || !window.EventSource) return;
  const es = AK.es = new EventSource(`/api/aktar/events?k=${AK.key}&n=${encodeURIComponent(AK.name)}&t=${AK.kind}${AK.hide && !AK.local ? '&h=1' : ''}`);
  es.addEventListener('hello', e => {
    const d = JSON.parse(e.data); AK.id = d.id; AK.devs = d.devs || []; AK.ls = d.ls; AK.local = d.local; AK.ok = true;
    AK.trs = new Map((d.trs || []).map(t => [t.id, t])); AK.trs.forEach(t => { akKick(t); akMaybePrompt(t); });
    akRefresh(true);
  });
  es.addEventListener('devs', e => { AK.devs = JSON.parse(e.data) || []; [...AK.pick].forEach(id => { if (!AK.devs.some(d => d.id === id)) AK.pick.delete(id); }); akRefresh(true); });
  es.addEventListener('tr', e => { const t = JSON.parse(e.data); akSpeed(t); AK.trs.set(t.id, t); akKick(t); akRefresh(); });
  es.addEventListener('anons', e => { try{ gmOnAnons(JSON.parse(e.data)); }catch(x){} });
  es.addEventListener('gemi', e => { try{ gmOnEvent(JSON.parse(e.data)); }catch(x){} });
  es.addEventListener('vm', e => { try{ tzOnVm(JSON.parse(e.data)); }catch(x){} });
  es.addEventListener('offer', e => { const t = JSON.parse(e.data); AK.trs.set(t.id, t); akMaybePrompt(t); akRefresh(); });
  es.onerror = () => { AK.ok = false; akRefresh(true); if (es.readyState === 2){ AK.es = null; setTimeout(() => { if (acc().general) akStart(); }, 5000); } };
}
function akSpeed(t){
  const g = akGot(t), now = Date.now(), s = AK.spd[t.id];
  if (!s){ AK.spd[t.id] = {t: now, g, v: 0}; return; }
  const dt = (now - s.t) / 1000; if (dt < 0.8) return;
  const v = Math.max(0, (g - s.g) / dt); s.v = s.v ? s.v * 0.6 + v * 0.4 : v; s.t = now; s.g = g;
}
function akRefresh(full){
  const p = akPending(); if (p !== AK.pend){ AK.pend = p; drawChrome(); }
  if (route().head !== 'aktar' || !$('#akTrs')) return;
  if (full){ akDrawMe(); akDrawDevs(); }
  clearTimeout(akRefresh._t); akRefresh._t = setTimeout(akDrawTrs, 50);
}

// ---------- Gelen aktarım penceresi ----------
const akDlg = document.createElement('div'); akDlg.className = 'dlg-wrap'; akDlg.hidden = true; document.body.appendChild(akDlg);
function akMaybePrompt(t){
  if (t.role !== 'in' || !t.my || t.my.hidden || AK.seen.has(t.id) || AK.queue.includes(t.id) || AK.showing === t.id) return;
  if (t.my.state === 'bekliyor' && !t.laptop && AK.block.has(t.from)){ // engellenen cihaz: sessizce reddedilir
    akSeen(t.id); api('/api/aktar/answer', {json: {k: AK.key, id: t.id, accept: false}}).catch(() => {}); return;
  }
  if (t.my.state === 'bekliyor' && !t.laptop && AK.trust.has(t.from)){
    akSeen(t.id);
    api('/api/aktar/answer', {json: {k: AK.key, id: t.id, accept: true}}).then(v => { if (v && v.id) AK.trs.set(v.id, v); akRefresh(); toast(`${t.from_name}: otomatik kabul edildi`, 2600, 'check'); }).catch(() => {});
    return;
  }
  if (t.my.state === 'kabul' && t.my.note === 'otomatik'){ akSeen(t.id); toast(`${t.from_name} gönderiyor: Gelen Dosyalar'a otomatik kaydediliyor`, 3200, 'download'); return; }
  const msgOnly = !(t.files || []).length && t.text;
  if (t.my.state === 'bekliyor' || (msgOnly && t.my.state === 'bitti')){ AK.queue.push(t.id); akNextPrompt(); }
}
function akSeen(id){ AK.seen.add(id); store.set('gp_akseen', [...AK.seen].slice(-300)); }
function akBeep(){
  if (navigator.vibrate && isAndroid) navigator.vibrate([70, 50, 70]);
  try{ const C = window.AudioContext || window.webkitAudioContext; const c = akBeep.c || (akBeep.c = new C()); const o = c.createOscillator(), g = c.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(0.12, c.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.35);
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.4); }catch(e){}
}
function akNextPrompt(){
  if (AK.showing || !AK.queue.length) return;
  const t = AK.trs.get(AK.queue.shift());
  if (!t || !t.my || t.my.hidden || !(t.my.state === 'bekliyor' || (!(t.files || []).length && t.my.state === 'bitti'))) return akNextPrompt();
  AK.showing = t.id; akBeep();
  const files = t.files || [], n = files.length, via = t.from_via === 'localsend' ? 'LocalSend' : t.from_via === 'laptop' ? 'Laptop' : (t.from_kind === 'mobile' ? 'Telefon' : 'Bilgisayar');
  const list = files.slice(0, 6).map(f => { const ext = (f.name.split('.').pop() || '?').slice(0, 4);
    return `<li><span class="fi ${extClass(ext)}">${esc(ext)}</span><span class="nm">${esc(f.name)}</span><span class="sz">${fmtSize(f.size)}</span></li>`; }).join('');
  akDlg.innerHTML = `<div class="dlg ak-offer" role="alertdialog" aria-modal="true">
    <div class="ak-ofh"><span class="ak-av" style="--h:${hue(t.from_name)}">${akIcon(t.from_kind)}</span><div><b>${esc(t.from_name)}</b><small>${via}</small></div></div>
    ${n ? `<p class="ak-q">Sana <b>${n} dosya</b> göndermek istiyor · ${fmtSize(akTotal(t))}</p><ul class="ak-fl">${list}</ul>${n > 6 ? `<p class="ak-more">ve ${n - 6} dosya daha</p>` : ''}` : `<p class="ak-q">Sana bir mesaj gönderdi</p>`}
    ${t.text ? `<div class="ak-text">${akLinkify(t.text)}</div>` : ''}
    ${n && APP ? `<p class="hint">${icon('download')}<span>Kabul edersen dosyalar telefona kaydedilir: fotoğraf ve videolar <b>Galeri</b>'de, diğerleri <b>İndirilenler</b>'de.</span></p>` : ''}
    ${n && t.laptop ? `<p class="hint">${icon('folder')}<span>Kabul edersen dosyalar laptopta <b>Gelen Dosyalar</b> klasörüne kaydedilir.</span></p>` : ''}
    ${n ? `<label class="ak-trust"><input type="checkbox" id="akTrustCk"><span>${esc(t.from_name)} cihazından gelenleri hep kabul et</span></label>` : ''}
    ${n ? `<button class="ak-block" data-a="b" type="button">${icon('x')}Bu cihazı engelle</button>` : ''}
    <div class="actions">${n ? `<button class="btn ghost" data-a="0">Reddet</button><button class="btn" data-a="1">${icon('check')}Kabul et</button>`
      : `<button class="btn ghost" data-a="c">${icon('doc')}Kopyala</button><button class="btn" data-a="k">Tamam</button>`}</div></div>`;
  akDlg.hidden = false; document.body.classList.add('noscroll');
  const close = () => { akDlg.hidden = true; akDlg.innerHTML = ''; AK.showing = null; akSeen(t.id); if ($('#sheet').hidden) document.body.classList.remove('noscroll'); setTimeout(akNextPrompt, 250); };
  akDlg.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'c'){ toast(await copyText(t.text) ? 'Kopyalandı' : 'Kopyalanamadı; yazıyı basılı tutup seç', 2200, 'check'); return; }
    if (a === 'k'){ close(); return; }
    if (a === 'b'){
      if (!await ask({title: `${t.from_name} engellensin mi?`, msg: 'Bu cihazdan gelen gönderimler bundan sonra sana gösterilmeden reddedilir. Aktar sayfasından kaldırabilirsin.', ok: 'Engelle', danger: true})) return;
      if (!t.laptop){ AK.block.set(t.from, t.from_name); AK.trust['delete'](t.from); akSaveTrust(); }
      try{ await api('/api/aktar/answer', {json: {k: AK.key, id: t.id, accept: false, block: !!t.laptop}}); }catch(e){}
      close(); toast(`${t.from_name} engellendi`, 2600, 'check'); return;
    }
    b.disabled = true;
    const trust = a === '1' && !!(akDlg.querySelector('#akTrustCk') || {}).checked;
    if (trust && !t.laptop){ AK.trust.set(t.from, t.from_name); akSaveTrust(); }
    try{
      const v = await api('/api/aktar/answer', {json: {k: AK.key, id: t.id, accept: a === '1', trust: trust && t.laptop}});
      if (v && v.id) AK.trs.set(v.id, v);
      close(); akRefresh();
      if (a === '1'){ if (t.laptop) toast('Kabul edildi; Gelen Dosyalar klasörüne kaydediliyor', 3000, 'check'); else if (route().head !== 'aktar') location.hash = '#/aktar'; }
    }catch(err){ close(); toast(err.message, 3500, 'alert'); }
  };
  const f = akDlg.querySelector('[data-a="1"],[data-a="k"]'); if (f) f.focus();
}

// ---------- Gönderme ----------
function akAddFiles(list){
  const files = [...list].filter(f => f && f.size >= 0); if (!files.length) return;
  files.forEach(f => AK.sel.push({file: f})); akDrawSel();
  toast(`${files.length} dosya seçildi; şimdi cihaza dokun`, 2200, 'check');
}
function akAddText(){
  openSheet(`<h3>Yazı gönder</h3><p class="lead" style="margin:2px 0 12px">Mesaj, not ya da bağlantı. Karşı tarafta kopyalanabilir.</p>
    <textarea class="inp" id="akTx" maxlength="20000" rows="5" placeholder="Göndermek istediğin yazı…"></textarea>
    <div class="actions"><button class="btn ghost" id="akTxNo">Vazgeç</button><button class="btn" id="akTxOk">${icon('plus')}Ekle</button></div>`);
  const ta = $('#akTx'); setTimeout(() => ta.focus(), 60);
  $('#akTxNo').onclick = closeSheet;
  $('#akTxOk').onclick = () => { const v = ta.value.trim(); if (!v) return ta.focus(); AK.sel.push({text: v}); closeSheet(); akDrawSel(); };
}
async function akSend(to){
  if (!AK.sel.length){ toast('Önce ne göndereceğini seç (fotoğraf, dosya ya da yazı)', 2800, 'info'); const p = $('#akPick'); if (p) p.scrollIntoView({behavior: 'smooth', block: 'center'}); return; }
  const files = AK.sel.filter(s => s.file).map(s => s.file), text = AK.sel.filter(s => s.text).map(s => s.text).join('\n\n');
  const lib = AK.sel.filter(s => s.lib).map(s => s.lib);
  try{
    const r = await api('/api/aktar/offer', {json: {k: AK.key, to, text, lib, files: files.map(f => ({name: f.webkitRelativePath || f.name, size: f.size, type: f.type}))}});
    if (files.length) AK.out.set(r.id, files);
    AK.sel = []; AK.pick.clear(); AK.multi = false; akDrawSel(); akDrawDevs();
    const t = AK.trs.get(r.id); if (t) akKick(t);
    toast(files.length || lib.length ? (to.length > 1 ? `${to.length} cihaza gönderildi; kabul etmeleri bekleniyor` : 'Gönderildi; kabul etmesi bekleniyor') : 'Mesaj gönderildi', 2800, 'send');
  }catch(e){ toast(e.message, 3800, 'alert'); }
}
// akKick: bir alıcı kabul edince gönderen tarayıcı dosyaları portala yüklemeye başlar (bir kez yüklenir, herkes oradan alır).
function akKick(t){
  if (!t || t.role !== 'out' || !AK.out.has(t.id) || AK.up.has(t.id) || t.state === 'iptal' || t.state === 'hata') return;
  if (!(t.recv || []).some(r => ['kabul', 'gonderiliyor', 'bitti'].includes(r.state))) return;
  if ((t.files || []).every(f => f.done)){ AK.out.delete(t.id); return; }
  akUpload(t.id);
}
const akWaitVisible = () => document.visibilityState === 'visible' ? Promise.resolve() : new Promise(r => { const f = () => { if (document.visibilityState === 'visible'){ document.removeEventListener('visibilitychange', f); r(); } }; document.addEventListener('visibilitychange', f); });
function akPut(id, i, file, off){
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.onload = () => x.status === 200 ? res() : rej(Object.assign(new Error(x.responseText.trim() || ('Hata ' + x.status)), {fatal: x.status !== 409 && x.status < 500}));
    x.onerror = () => rej(new Error('Bağlantı koptu'));
    x.open('PUT', `/api/aktar/up?id=${id}&f=${i}&off=${off}`); x.setRequestHeader('X-Gp-Key', AK.key); x.send(off ? file.slice(off) : file);
  });
}
// akUpload: dosyaları sırayla yükler. Bağlantı koparsa (ekran kilidi, Wi-Fi) bekleyip kaldığı yerden sürdürür.
async function akUpload(id){
  const files = AK.out.get(id); if (!files) return;
  AK.up.add(id); delete AK.err[id];
  try{
    for (let i = 0; i < files.length; i++){
      for (let tries = 0; ; tries++){
        const t = AK.trs.get(id); if (!t || t.state === 'iptal') return;
        if (t.files[i] && t.files[i].done) break;
        let off = 0;
        try{
          if (tries){ const st = await fetch(`/api/aktar/up?id=${id}&f=${i}`, {headers: {'X-Gp-Key': AK.key}, cache: 'no-store'}).then(r => r.json()); if (st.done) break; off = st.got || 0; }
          await akPut(id, i, files[i], off); delete AK.err[id]; break;
        }catch(e){
          if (e.fatal || tries >= 8) throw e;
          AK.err[id] = 'Bağlantı koptu; ' + (document.visibilityState === 'visible' ? 'yeniden deneniyor…' : 'ekran açılınca kaldığı yerden sürecek'); akRefresh();
          await akWaitVisible(); await new Promise(r => setTimeout(r, [1500, 2500, 4000, 6000, 9000][Math.min(tries, 4)]));
        }
      }
    }
    AK.out.delete(id);
  }catch(e){ AK.err[id] = e.message; toast('Gönderim durdu: ' + e.message, 3800, 'alert'); }
  finally{ AK.up.delete(id); akRefresh(); }
}

// ---------- Sayfa ----------
function renderAktar(){
  view.innerHTML = pageHead('swap', 'Aktar', '', 'Bu ağdaki telefon ve bilgisayarlara fotoğraf, video, dosya ya da yazı gönder. İnternet kullanmaz, uygulama gerekmez.') +
    `<div class="card ak-me" id="akMe"></div>
    <div class="sh"><h2>Ne göndereceksin?</h2></div><div id="akPick"></div>
    <div class="sh"><h2>Kime?</h2><button id="akScan">${icon('refresh')} Yenile</button></div><div id="akDevs"></div>
    <div id="akTrs"></div>`;
  akDrawMe(); akDrawSel(); akDrawDevs(); akDrawTrs();
  if (AK.local) api('/api/aktar/settings').then(r => { AK.set = r; AK.ls = r.ls; akDrawMe(); }).catch(() => {});
  $('#akScan').onclick = async () => { const b = $('#akScan'); b.classList.add('spin'); try{ await api('/api/aktar/scan', {method: 'POST'}); }catch(e){} setTimeout(() => b.classList.remove('spin'), 900); toast('Yakındaki cihazlar aranıyor', 1800, 'wifi'); };
  if (AK.ls && AK.ls.on) api('/api/aktar/scan', {method: 'POST'}).catch(() => {});
}
function akDrawMe(){
  const el = $('#akMe'); if (!el) return;
  const ls = AK.ls || {};
  el.innerHTML = `<div class="ak-me-row"><span class="ak-av big" style="--h:${hue(AK.name)}">${akIcon(AK.kind)}</span>
    <div class="ak-me-t"><small>Bu cihazın adı</small><b>${esc(AK.name)}</b><span class="ak-st ${AK.ok ? 'on' : ''}"><i></i>${AK.ok ? 'Görünürsün' : 'Bağlanıyor…'}</span></div>
    <button class="btn sm ghost" id="akRen" aria-label="Adı değiştir">${icon('edit')}<span>Değiştir</span></button></div>
    ${AK.local
      ? (ls.on ? `<p class="hint">${icon('info')}<span><b>LocalSend uyumu açık.</b> LocalSend uygulaması olan telefonlar bu laptopu <b>Anchorbox</b> olarak görür; gönderdikleri dosyalar onayınla <b>Gelen Dosyalar</b> klasörüne gelir.</span></p>`
               : `<div class="warn">${icon('alert')}<span>${esc(ls.note || 'LocalSend uyumu kapalı.')}</span></div>`) +
        `<div class="actions" style="margin:10px 0 0"><button class="btn sm ghost" id="akInbox">${icon('folder')}Gelen Dosyalar klasörünü aç</button></div>`
      : isIOS ? `<p class="hint">${icon('info')}<span>Bu sayfa açıkken başka cihazlar sana gönderebilir. iPhone'da <b>kilitliyken de</b> dosya almak için: internet varken App Store'dan <b>LocalSend</b>'i kur; laptop orada <b>Anchorbox</b> olarak görünür ve onunla dosya alıp gönderebilirsin.</span></p>`
      : APP ? `<p class="hint">${icon('info')}<span>Uygulama arka planda bağlı kalır: ekran kilitliyken de gelen dosyalar için bildirim alırsın. Galeriden <b>Paylaş → Anchorbox</b> ile de gönderebilirsin.</span></p>`
      : `${isAndroid ? `<a class="btn sm" href="/app.apk" style="margin:12px 0 2px">${icon('download')}Android uygulamasını indir</a>` : ''}<p class="hint">${icon('info')}<span>Bu sayfa açıkken başka cihazlar sana gönderebilir. Ekran kilitlenir ya da tarayıcı kapanırsa listeden çıkarsın.${isAndroid ? ' Android uygulamasıyla kilitliyken de bildirim gelir.' : ''}${ls.on ? ' Telefonunda <b>LocalSend</b> varsa laptopa oradan da gönderebilirsin (<b>Anchorbox</b> adıyla görünür).' : ''}</span></p>`}`;
  if (AK.local){
    el.insertAdjacentHTML('beforeend', `<div class="ak-row"><label class="sw"><input type="checkbox" id="akLs" ${ls.on ? 'checked' : ''}><i></i></label><span>LocalSend uyumu<small>Laptopta LocalSend uygulamasını kullanacaksan kapat</small></span></div>`);
    $('#akLs').onchange = async e => { const c = e.target; c.disabled = true;
      try{ const r = await api('/api/aktar/settings', {json: {ls_off: !c.checked}}); AK.ls = r.ls; AK.set = r; toast(r.ls.on ? 'LocalSend uyumu açık' : 'LocalSend uyumu kapalı', 2400, 'check'); }
      catch(err){ toast(err.message, 3000, 'alert'); } akDrawMe(); };
  }
  if (!AK.local){
    el.insertAdjacentHTML('beforeend', `<div class="ak-row"><label class="sw"><input type="checkbox" id="akVis" ${AK.hide ? '' : 'checked'}><i></i></label><span>Başkalarına görün<small>Kapatırsan diğer cihazların listesinde görünmezsin; sen yine gönderebilirsin</small></span></div>`);
    $('#akVis').onchange = e => { AK.hide = !e.target.checked; store.set('gp_akhide', AK.hide); if (AK.es){ AK.es.close(); AK.es = null; } akStart(); toast(AK.hide ? 'Gizli moddasın: listelerde görünmüyorsun' : 'Artık diğer cihazlar seni görüyor', 2600, 'check'); };
  }
  const tn = AK.local ? ((AK.set && AK.set.trusted) || []).length + ((AK.set && AK.set.blocked) || []).length : AK.trust.size + AK.block.size;
  el.insertAdjacentHTML('beforeend', `<button class="ak-trustbtn" id="akTrusted">${icon('check')}Güvenilen ve engellenen cihazlar<span>${tn || 'yok'}</span>${icon('chev')}</button>`);
  $('#akTrusted').onclick = akTrustSheet;
  $('#akRen').onclick = akRename;
  const ib = $('#akInbox'); if (ib) ib.onclick = () => api('/api/aktar/inbox', {method: 'POST'}).catch(e => toast(e.message, 3000, 'alert'));
}
async function akTrustSheet(){
  let trust, block;
  if (AK.local){ try{ AK.set = await api('/api/aktar/settings'); }catch(e){} trust = (AK.set && AK.set.trusted) || []; block = (AK.set && AK.set.blocked) || []; }
  else { trust = [...AK.trust].map(([id, name]) => ({id, name})); block = [...AK.block].map(([id, name]) => ({id, name})); }
  const row = (t, kind) => `<div class="ak-tli"><span class="ak-av" style="--h:${hue(t.name)}">${icon('phone')}</span><b>${esc(t.name)}</b><button class="btn sm ghost" data-del="${kind}" data-id="${esc(t.id)}">Kaldır</button></div>`;
  openSheet(`<h3>Güvenilen ve engellenen cihazlar</h3>
    <p class="lead" style="margin:2px 0 8px"><b>Otomatik kabul:</b> bu cihazlardan gelenler sorulmadan alınır${AK.local ? ' ve Gelen Dosyalar\'a kaydedilir' : ''}.</p>
    ${trust.length ? `<div class="ak-tl">${trust.map(t => row(t, 'trust')).join('')}</div>` : `<p class="hint">${icon('info')}<span>Yok. Gelen dosya penceresindeki kutuyla eklenir.</span></p>`}
    <p class="lead" style="margin:16px 0 8px"><b>Engellenen:</b> bu cihazlardan gelenler sana gösterilmeden reddedilir.</p>
    ${block.length ? `<div class="ak-tl">${block.map(t => row(t, 'block')).join('')}</div>` : `<p class="hint">${icon('info')}<span>Yok. Gelen dosya penceresindeki "Bu cihazı engelle" ile eklenir.</span></p>`}
    <button class="btn ghost block" id="akTlOk" style="margin-top:14px">Tamam</button>`);
  $('#akTlOk').onclick = closeSheet;
  $$('[data-del]').forEach(b => b.onclick = async () => {
    const id = b.dataset.id, kind = b.dataset.del;
    if (AK.local){ try{ AK.set = await api('/api/aktar/settings', {json: kind === 'trust' ? {trust_del: id} : {block_del: id}}); }catch(e){} }
    else { (kind === 'trust' ? AK.trust : AK.block)['delete'](id); akSaveTrust(); }
    b.closest('.ak-tli').remove(); akDrawMe();
  });
}
function akRename(){
  openSheet(`<h3>Cihaz adı</h3><p class="lead" style="margin:2px 0 12px">Diğer cihazların listesinde böyle görünürsün.</p>
    <input class="inp" id="akNm" maxlength="32" value="${esc(AK.name)}" autocomplete="off">
    <div class="actions"><button class="btn ghost" id="akNmNo">Vazgeç</button><button class="btn" id="akNmOk">Kaydet</button></div>`);
  const i = $('#akNm'); setTimeout(() => { i.focus(); i.select(); }, 60);
  $('#akNmNo').onclick = closeSheet;
  const save = async () => { const v = i.value.trim().slice(0, 32); if (!v) return i.focus(); AK.name = v; store.set('gp_aname', v); if (APP) APP.setName(v); closeSheet(); akDrawMe();
    try{ await api('/api/aktar/rename', {json: {k: AK.key, name: v}}); }catch(e){} };
  $('#akNmOk').onclick = save; i.onkeydown = e => { if (e.key === 'Enter') save(); };
}
function akDrawSel(){
  const el = $('#akPick'); if (!el) return;
  const n = AK.sel.length, size = AK.sel.reduce((a, s) => a + (s.file ? s.file.size : s.lib ? (s.size || 0) : 0), 0);
  const folder = !isIOS && !isAndroid && 'webkitdirectory' in document.createElement('input');
  el.innerHTML = `<div class="up-opts ak-opts ${folder ? 'four' : ''}">
      <label class="uo"><span class="ib">${icon('camera')}</span>Fotoğraf<small>Foto ve videolar</small><input type="file" id="akFg" accept="image/*,video/*" multiple></label>
      <label class="uo"><span class="ib">${icon('doc')}</span>Dosya<small>Belge, PDF, diğer</small><input type="file" id="akFa" multiple></label>
      ${folder ? `<label class="uo"><span class="ib">${icon('folder')}</span>Klasör<small>İçindekilerle birlikte</small><input type="file" id="akFd" webkitdirectory multiple></label>` : ''}
      <button class="uo" id="akTxt" type="button"><span class="ib">${icon('edit')}</span>Yazı<small>Mesaj, bağlantı</small></button>
    </div>
    <div class="drop ak-drop">${icon('upload')}<b>Dosyaları buraya sürükle</b><span>ya da yukarıdan seç · yapıştır (Ctrl+V) da olur</span></div>
    ${n ? `<div class="ak-sel"><div class="ak-selh"><b>${n} öğe seçildi${size ? ' · ' + fmtSize(size) : ''}</b><button class="btn sm ghost" id="akClr">Temizle</button></div>
      <div class="ak-chips">${AK.sel.map((s, i) => (s.file || s.lib)
        ? `<span class="ak-chip ${s.lib ? 'lib' : ''}"><span class="fi ${extClass((akSelName(s).split('.').pop() || '').slice(0, 4))}">${esc((akSelName(s).split('.').pop() || '?').slice(0, 4))}</span><span class="nm">${esc(akSelName(s))}</span>${s.lib ? '<small>kütüphane</small>' : ''}<button aria-label="Kaldır" data-rm="${i}">${icon('x')}</button></span>`
        : `<span class="ak-chip tx">${icon('edit')}<span class="nm">${esc(s.text.slice(0, 60))}</span><button aria-label="Kaldır" data-rm="${i}">${icon('x')}</button></span>`).join('')}</div>
      <p class="ak-go">${icon('chev')}Şimdi aşağıdan bir cihaza dokun</p></div>` : ''}`;
  ['akFg', 'akFa', 'akFd'].forEach(id => { const i = $('#' + id); if (i) i.onchange = () => { akAddFiles(i.files); i.value = ''; }; });
  $('#akTxt').onclick = akAddText;
  const c = $('#akClr'); if (c) c.onclick = () => { AK.sel = []; akDrawSel(); };
  $$('[data-rm]', el).forEach(b => b.onclick = () => { AK.sel.splice(+b.dataset.rm, 1); akDrawSel(); });
}
function akDrawDevs(){
  const el = $('#akDevs'); if (!el) return;
  const devs = [...AK.devs].sort((a, b) => (a.via === 'laptop' ? -1 : 0) - (b.via === 'laptop' ? -1 : 0) || a.name.localeCompare(b.name, 'tr'));
  const card = d => `<button class="ak-dev ${AK.pick.has(d.id) ? 'on' : ''}" data-dev="${esc(d.id)}" type="button">
      <span class="ak-av" style="--h:${hue(d.name)}">${akIcon(d.kind)}${d.via === 'localsend' ? '<em>LS</em>' : ''}</span>
      <span class="ak-dn"><b>${esc(d.name)}</b><small>${akVia(d)}</small></span>${AK.multi ? `<span class="ak-ck">${icon('check')}</span>` : icon('send', 'ak-snd')}</button>`;
  el.innerHTML = (devs.length ? `<div class="ak-devs">${devs.map(card).join('')}</div>`
      : `<div class="ak-none">${icon('wifi')}<div><b>Başka cihaz görünmüyor</b><span>Diğer telefonlarda portalı aç (QR kodu okut); açık oldukları sürece burada görünürler.${AK.ls && AK.ls.on ? ' LocalSend açık cihazlar da Yenile ile bulunur.' : ''}</span></div><button class="btn sm ghost" id="akQr">${icon('qr')}QR kod</button></div>`) +
    (devs.length > 1 ? `<div class="ak-multi"><label class="sw"><input type="checkbox" id="akMulti" ${AK.multi ? 'checked' : ''}><i></i></label><span>Birden fazla cihaza gönder</span>
      ${AK.multi ? `<button class="btn sm" id="akGo" ${AK.pick.size ? '' : 'disabled'}>${icon('send')}Gönder${AK.pick.size ? ` (${AK.pick.size})` : ''}</button>` : ''}</div>` : '');
  $$('[data-dev]', el).forEach(b => b.onclick = () => {
    const id = b.dataset.dev;
    if (AK.multi){ AK.pick.has(id) ? AK.pick.delete(id) : AK.pick.add(id); akDrawDevs(); return; }
    akSend([id]);
  });
  const m = $('#akMulti'); if (m) m.onchange = () => { AK.multi = m.checked; AK.pick.clear(); akDrawDevs(); };
  const g = $('#akGo'); if (g) g.onclick = () => akSend([...AK.pick]);
  const q = $('#akQr'); if (q) q.onclick = openQR;
}
const AK_ST_OUT = {bekliyor: 'Kabul bekleniyor', aktariliyor: 'Gönderiliyor', tamam: 'Gönderildi', iptal: 'İptal edildi', hata: 'Hata'};
const AK_RC = {bekliyor: 'bekliyor', kabul: 'kabul etti', gonderiliyor: 'alıyor', bitti: 'aldı ✓', red: 'reddetti', iptal: 'iptal', hata: 'hata'};
function akInState(t){
  const s = t.my.state;
  if (s === 'bekliyor') return ['Cevabını bekliyor', 'tr'];
  if (s === 'red') return ['Reddettin', 'bad'];
  if (t.state === 'hata') return ['Hata', 'bad'];
  if (s === 'iptal' || t.state === 'iptal') return ['İptal edildi', 'bad'];
  if (!(t.files || []).length) return ['Mesaj', 'done'];
  if (t.laptop) return s === 'bitti' ? ['Kaydedildi', 'done'] : ['Geliyor', 'fix'];
  return t.state === 'tamam' ? ['Hazır', 'done'] : ['Geliyor', 'fix'];
}
function akCardSig(t){ return JSON.stringify([t.state, t.my && t.my.state, t.my && t.my.token, (t.recv || []).map(r => r.state + r.note), (t.files || []).map(f => (f.done ? 1 : 0) + (f.saved || '')), AK.out.has(t.id), AK.up.has(t.id), AK.err[t.id] || '']); }
function akCard(t){
  const out = t.role === 'out', files = t.files || [], total = akTotal(t), got = akGot(t);
  const pct = total ? Math.min(100, 100 * got / total) : 100;
  const active = files.length && ['bekliyor', 'aktariliyor'].includes(t.state) && !files.every(f => f.done);
  const dead = ['iptal', 'hata'].includes(t.state) || (!out && ['red', 'iptal'].includes(t.my.state)) || (out && (t.recv || []).every(r => ['red', 'iptal', 'hata'].includes(r.state)) && !files.some(f => f.got));
  const [lbl, cls] = out ? [AK_ST_OUT[t.state] || t.state, t.state === 'tamam' ? 'done' : t.state === 'iptal' || t.state === 'hata' ? 'bad' : 'tr'] : akInState(t);
  const who = out ? ((t.recv || []).length === 1 ? t.recv[0].name : `${(t.recv || []).length} cihaz`) : t.from_name;
  const canGet = !out && t.my.token && !t.laptop;
  const fileRow = (f, i) => {
    const ext = (f.name.split('.').pop() || '?').slice(0, 4), fp = f.size ? Math.min(100, 100 * f.got / f.size) : (f.done ? 100 : 0);
    const inl = /\.(jpe?g|png|gif|webp|mp4|m4v|webm|mov|mp3|m4a|wav|pdf|txt)$/i.test(f.name);
    let act = '';
    if (canGet && APP) act = f.done ? `<span class="ak-ok">${icon('check')}Telefona kaydedildi</span>` : '';
    else if (canGet && t.state !== 'iptal') act = `${inl ? `<a class="btn sm ghost" href="${akDl(t, i, 1)}" target="_blank" rel="noopener">Aç</a>` : ''}<a class="btn sm" href="${akDl(t, i)}" download="${esc(f.name)}">${icon('download')}Kaydet</a>`;
    else if (!out && t.laptop && f.saved) act = `<span class="ak-ok">${icon('check')}Gelen Dosyalar</span>`;
    return `<div class="ak-f ${f.done ? 'ok' : ''}"><span class="fi ${extClass(ext)}">${esc(ext)}</span><div class="ak-ft"><b>${esc(f.name)}</b>
      <div class="ak-fb"><i data-fb="${i}" style="width:${fp.toFixed(1)}%"></i></div><span class="ak-fs" data-fs="${i}">${f.done ? fmtSize(f.size) : `${fmtSize(f.got) || '0 B'} / ${fmtSize(f.size)}`}</span></div>${act ? `<div class="ak-fa">${act}</div>` : ''}</div>`;
  };
  const sp = AK.spd[t.id] && AK.spd[t.id].v;
  let acts = '';
  if (!out && t.my.state === 'bekliyor') acts = `<button class="btn sm ghost" data-ans="0" data-id="${t.id}">Reddet</button><button class="btn sm" data-ans="1" data-id="${t.id}">${icon('check')}Kabul et</button>`;
  else {
    if (canGet && !APP && files.length > 1 && files.every(f => f.done)) acts += `<a class="btn sm ghost" href="/api/aktar/zip?id=${t.id}&t=${t.my.token}" download>${icon('download')}Hepsini indir (ZIP)</a>`;
    if (!out && t.laptop && files.some(f => f.saved)) acts += `<button class="btn sm ghost" data-inbox="1">${icon('folder')}Klasörü aç</button>`;
    if (out && AK.err[t.id] && AK.out.has(t.id)) acts += `<button class="btn sm" data-retry="${t.id}">${icon('refresh')}Tekrar dene</button>`;
    if (out && active) acts += `<button class="btn sm danger" data-cancel="${t.id}">İptal</button>`;
    else acts += `<button class="btn sm ghost" data-cancel="${t.id}" aria-label="Listeden kaldır">${icon('x')}Kaldır</button>`;
  }
  return `<div class="ak-tr ${out ? 'out' : 'in'}" data-tr="${t.id}" data-sig='${esc(akCardSig(t))}'>
    <div class="ak-trh"><span class="ak-dir">${icon(out ? 'upload' : 'download')}</span><div class="ak-trt"><b>${out ? 'Giden → ' : 'Gelen ← '}${esc(who)}</b>
      <small>${ago(t.created)}${files.length ? ` · ${files.length} dosya · ${fmtSize(total)}` : ''}${t.text && files.length ? ' · yazı' : ''}</small></div><span class="pill ${cls}">${esc(lbl)}</span></div>
    ${out && (t.recv || []).length ? `<div class="ak-rcs">${t.recv.map(r => `<span class="ak-rc s-${r.state}" title="${esc(r.note || '')}">${akIcon(r.kind)}${esc(r.name)}: ${esc(r.state === 'hata' && r.note ? r.note : AK_RC[r.state] || r.state)}</span>`).join('')}</div>` : ''}
    ${files.length && !dead && (active || pct < 100) ? `<div class="ak-bar"><i data-bar style="width:${pct.toFixed(1)}%"></i></div><div class="ak-pct" data-pct>%${Math.floor(pct)}${sp ? ' · ' + fmtSize(sp) + '/sn' : ''}</div>` : ''}
    ${t.note && t.state !== 'tamam' && (out || t.state === 'hata' || (t.state === 'iptal' && t.my.state !== 'red')) ? `<p class="ak-note">${esc(t.note)}</p>` : ''}
    ${out && AK.err[t.id] ? `<p class="ak-note">${esc(AK.err[t.id])}</p>` : ''}
    ${t.text ? `<div class="ak-text">${akLinkify(t.text)}</div><button class="ak-copy" data-copy="${t.id}">${icon('doc')}Kopyala</button>` : ''}
    ${files.length ? (dead ? `<p class="ak-names">${esc(files.map(f => f.name).join(', '))}</p>` : `<div class="ak-fs-list">${files.map(fileRow).join('')}</div>`) : ''}
    <div class="actions ak-acts">${acts}</div></div>`;
}
function akDrawTrs(){
  const el = $('#akTrs'); if (!el) return;
  const list = [...AK.trs.values()].filter(t => !(t.role === 'in' && t.my && t.my.hidden)).sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1));
  if (!list.length){ el.innerHTML = ''; el.dataset.ids = ''; return; }
  const ids = list.map(t => t.id).join(',');
  if (el.dataset.ids !== ids){
    el.dataset.ids = ids;
    el.innerHTML = `<div class="sh"><h2>Aktarımlar</h2><span class="cnt">son 24 saat · laptopta saklanır</span></div><div class="ak-trs">${list.map(akCard).join('')}</div>`;
  } else {
    // yapı değişmediyse yalnızca ilerleme çubukları güncellenir (dokunulan düğme kaybolmasın)
    list.forEach(t => {
      const c = el.querySelector(`[data-tr="${t.id}"]`); if (!c) return;
      if (c.dataset.sig !== akCardSig(t)){ c.outerHTML = akCard(t); return; }
      const total = akTotal(t), pct = total ? Math.min(100, 100 * akGot(t) / total) : 100, sp = AK.spd[t.id] && AK.spd[t.id].v;
      const b = c.querySelector('[data-bar]'); if (b) b.style.width = pct.toFixed(1) + '%';
      const p = c.querySelector('[data-pct]'); if (p) p.textContent = `%${Math.floor(pct)}${sp ? ' · ' + fmtSize(sp) + '/sn' : ''}`;
      (t.files || []).forEach((f, i) => { const fb = c.querySelector(`[data-fb="${i}"]`), fs = c.querySelector(`[data-fs="${i}"]`);
        if (fb) fb.style.width = (f.size ? Math.min(100, 100 * f.got / f.size) : 100).toFixed(1) + '%';
        if (fs) fs.textContent = f.done ? fmtSize(f.size) : `${fmtSize(f.got) || '0 B'} / ${fmtSize(f.size)}`; });
    });
  }
}
// aktarım kartlarındaki düğmeler (kart yeniden çizilse de çalışsın diye tek dinleyici)
document.addEventListener('click', async e => {
  const b = e.target.closest('#akTrs [data-ans], #akTrs [data-cancel], #akTrs [data-copy], #akTrs [data-retry], #akTrs [data-inbox]'); if (!b) return;
  if (b.dataset.copy){ const t = AK.trs.get(b.dataset.copy); if (t) toast(await copyText(t.text) ? 'Kopyalandı' : 'Kopyalanamadı; yazıyı basılı tutup seç', 2200, 'check'); return; }
  if (b.dataset.inbox){ api('/api/aktar/inbox', {method: 'POST'}).catch(err => toast(err.message, 3000, 'alert')); return; }
  if (b.dataset.retry){ akUpload(b.dataset.retry); return; }
  b.disabled = true;
  try{
    if (b.dataset.ans !== undefined){
      const v = await api('/api/aktar/answer', {json: {k: AK.key, id: b.dataset.id, accept: b.dataset.ans === '1'}});
      if (v && v.id) AK.trs.set(v.id, v); akSeen(b.dataset.id);
    } else {
      const id = b.dataset.cancel, t = AK.trs.get(id);
      if (t && t.role === 'out' && ['bekliyor', 'aktariliyor'].includes(t.state) && !(await ask({title: 'Aktarım iptal edilsin mi?', msg: 'Alıcılar dosyaları alamaz.', ok: 'İptal et', cancel: 'Vazgeç', danger: true}))){ b.disabled = false; return; }
      await api('/api/aktar/cancel', {json: {k: AK.key, id}});
      AK.out.delete(id);
      if (t && (t.role === 'in' || !['bekliyor', 'aktariliyor'].includes(t.state))) AK.trs.delete(id);
    }
    akRefresh();
  }catch(err){ b.disabled = false; toast(err.message, 3500, 'alert'); }
});
// sürükle-bırak ve yapıştırma (yalnızca Aktar sayfasındayken)
document.addEventListener('dragover', e => { if (route().head !== 'aktar') return; e.preventDefault(); const d = $('.ak-drop'); if (d) d.classList.add('over'); });
document.addEventListener('dragleave', e => { if (route().head === 'aktar' && !e.relatedTarget){ const d = $('.ak-drop'); if (d) d.classList.remove('over'); } });
document.addEventListener('drop', e => { if (route().head !== 'aktar') return; e.preventDefault(); const d = $('.ak-drop'); if (d) d.classList.remove('over'); if (e.dataTransfer && e.dataTransfer.files.length) akAddFiles(e.dataTransfer.files); });
document.addEventListener('paste', e => {
  if (route().head !== 'aktar' || /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) || !e.clipboardData) return;
  if (e.clipboardData.files.length){ e.preventDefault(); akAddFiles(e.clipboardData.files); return; }
  const s = e.clipboardData.getData('text'); if (s && s.trim()){ e.preventDefault(); AK.sel.push({text: s.trim()}); akDrawSel(); toast('Yazı eklendi; şimdi cihaza dokun', 2000, 'check'); }
});
// kütüphanedeki bir dosyayı (film, belge…) Aktar'a ekler: yüklemeye gerek yok, portal dosyayı yerinden gönderir
document.addEventListener('click', e => {
  const b = e.target.closest('[data-aksend]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const lib = b.dataset.aksend;
  if (!AK.sel.some(s => s.lib === lib)) AK.sel.push({lib, name: b.dataset.akname || lib.split('/').pop(), size: +b.dataset.aksize || 0});
  if (route().head !== 'aktar') location.hash = '#/aktar'; else akDrawSel();
  toast('Gönderilecekler listesine eklendi; şimdi cihaza dokun', 2600, 'send');
}, true);

// Android uygulamasının daha yeni sürümü portala konduysa bir kez sorar
function appUpdateCheck(){
  if (!APP || !S.info || !S.info.apk || appUpdateCheck.done) return;
  const cur = APP.versionCode ? APP.versionCode() : 1;
  if (!(S.info.apk.code > cur)) return;
  appUpdateCheck.done = true;
  ask({title: 'Uygulamanın yeni sürümü var', msg: `Sürüm ${S.info.apk.name}. İndir'e bas; inince gelen bildirime dokunup "Güncelle" de. Ayarların ve indirdiklerin korunur.`, ok: 'İndir', cancel: 'Sonra'})
    .then(ok => { if (ok) location.href = '/app.apk'; });
}
