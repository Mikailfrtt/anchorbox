// ---------- Yönlendirme ----------
const dec = s => { try{ return decodeURIComponent(s); }catch(e){ return s; } }; // bozuk %-dizisi sayfayı bozmasın
function route(){
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/');
  return { head: dec(parts[0]||''), arg: parts.slice(1).map(dec).join('/') };
}
const TITLES = {'':'Anchorbox', filmler:'Filmler', diziler:'Diziler', dizi:'Dizi', izle:'Oynatıcı', muzik:'Müzik', album:'Albüm', fotograflar:'Fotoğraflar', foto:'Albüm',
  kitaplar:'Kitaplar', belgeler:'Belgeler', araclar:'Araçlar', pano:'Pano', aktar:'Aktar', yukle:'Yükle', yuklenenler:'Yüklenenler', donustur:'Dönüştür', ayarlar:'Ayarlar', eglence:'Eğlence', kendim:'Kendim için', oku:'Kitap', salon:'Salon ekranı', telsiz:'Telsiz', gemi:'Gemi'};
const DETAIL = new Set(['dizi','izle','album','foto','oku']);
function setTitle(t){ $('#ttl').textContent = t; document.title = (t && t !== 'Anchorbox' ? t + ' · ' : '') + 'Anchorbox'; }
function activeKey(head, arg){
  switch(head){
    case 'dizi': return 'diziler';
    case 'izle': return arg.startsWith('dizi/') ? 'diziler' : 'filmler';
    case 'album': return 'muzik';
    case 'foto': return 'fotograflar';
    case 'oku': return 'kendim';
    default: return head;
  }
}
function parentHash(head, arg){
  if (head === 'dizi') return '#/diziler';
  if (head === 'izle'){
    if (arg.startsWith('dizi/')){ const hit = S.byPath.get(arg.slice(5)); return hit && hit.show ? '#/dizi/' + encodeURIComponent(hit.show.name) : '#/diziler'; }
    return '#/filmler';
  }
  if (head === 'album') return '#/muzik';
  if (head === 'foto') return '#/fotograflar';
  if (head === 'eglence' && arg) return arg.startsWith('oyun/') ? '#/eglence/oyunlar' : '#/eglence';
  if (head === 'kendim' && arg) return arg.startsWith('antrenman/') ? '#/kendim/antrenman' : '#/kendim';
  if (head === 'oku') return '#/kendim/oku';
  return '#/';
}
function goBack(){ const {head, arg} = route(); if (S.hist.length > 1) history.back(); else location.hash = parentHash(head, arg); }

// ---------- Gezinme öğeleri ----------
function navItems(){
  const L = S.lib, info = S.info || {}, n = f => L ? f(L) : null, locked = !!(L && L.docs_locked);
  return [
    {g:'Kütüphane', k:'', t:'Ana Sayfa', ic:'home'},
    {k:'filmler', t:'Filmler', ic:'film', n:n(l => l.films.length)},
    {k:'diziler', t:'Diziler', ic:'tv', n:n(l => l.series.length)},
    {k:'muzik', t:'Müzik', ic:'music', n:n(l => l.music.reduce((a,b) => a + b.tracks.length, 0))},
    {k:'fotograflar', t:'Fotoğraflar', ic:'camera', n:n(l => l.photos.reduce((a,b) => a + b.photos.length, 0))},
    {k:'kitaplar', t:'Kitaplar', ic:'book', n:n(l => l.books.length)},
    {g:'Belgeler', k:'belgeler', t:'Belgeler', ic:'doc', n:locked ? null : n(l => l.docs.length), lock:locked},
    {k:'araclar', t:'Araçlar', ic:'gauge', n:locked ? null : n(l => l.tools.length), lock:locked},
    {g:'Gemi', k:'gemi', t:'Gemi', ic:'anchor'},
    {g:'Paylaşım', k:'aktar', t:'Aktar', ic:'swap', n:AK.pend || null},
    {k:'telsiz', t:'Telsiz', ic:'radio'},
    {k:'pano', t:'Pano', ic:'chat', on:!!info.board_on},
    {k:'yukle', t:'Yükle', ic:'upload', on:!!info.uploads_on},
    {k:'yuklenenler', t:'Yüklenenler', ic:'inbox', n:n(l => l.uploads.length)},
    {g:'Eğlence', k:'eglence', t:'Eğlence', ic:'star'},
    {k:'kendim', t:'Kendim için', ic:'user'},
    {g:'Laptop', k:'donustur', t:'Dönüştür', ic:'convert', on:isLocal},
    {k:'ayarlar', t:'Ayarlar', ic:'gear', on:isLocal}
  ].filter(i => i.on === undefined || i.on);
}
function drawSide(key){
  let html = `<a class="sb-brand" href="#/"><span class="mark">${icon('anchor')}</span><span>Anchorbox<small><span class="pulse"></span>Çevrimdışı çalışıyor</small></span></a>`;
  let lastG = null;
  navItems().forEach(i => {
    if (i.g && i.g !== lastG){ html += `<div class="sg">${i.g}</div>`; lastG = i.g; }
    html += `<a class="ni ${key === i.k ? 'on' : ''}" href="#/${i.k}" ${key === i.k ? 'aria-current="page"' : ''}>${icon(i.ic)}<span>${i.t}</span>${i.lock ? icon('lock','lk') : (i.n != null ? `<span class="n">${i.n}</span>` : '')}</a>`;
  });
  html += `<div class="sb-foot"><button class="ni" id="sbQr">${icon('qr')}<span>Telefonla bağlan</span></button>
    <a class="ni" href="#/salon">${icon('tv')}<span>Salon ekranı</span></a>
    <button class="ni" id="sbPrefs">${icon('gear')}<span>Tercihler</span><span class="n">${esc(themeLabel())}</span></button>
    <div class="sb-ver">Sürüm ${esc((S.info && S.info.version) || '')} · internet gerekmez</div></div>`;
  $('#side').innerHTML = html;
  $('#sbQr').onclick = openQR; $('#sbPrefs').onclick = openPrefs;
}
function drawBnav(key){
  const tabs = [['', 'Ana Sayfa', 'home'], ['filmler', 'İzle', 'film'], ['muzik', 'Müzik', 'music'], ['aktar', 'Aktar', 'swap']];
  const more = !['', 'filmler', 'diziler', 'muzik', 'aktar'].includes(key);
  $('#bnav').innerHTML = tabs.map(([k, l, ic]) => {
    const on = k === 'filmler' ? (key === 'filmler' || key === 'diziler') : key === k;
    return `<a class="bn ${on ? 'on' : ''}" href="#/${k}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${l}</span>${k === 'aktar' && AK.pend && key !== 'aktar' ? '<i class="dot" aria-label="Bekleyen aktarım"></i>' : ''}</a>`;
  }).join('') + `<button class="bn ${more ? 'on' : ''}" id="bnMore" aria-haspopup="dialog">${icon('menu')}<span>Daha Fazla</span></button>`;
  $('#bnMore').onclick = openMenu;
}
function drawChrome(){
  const {head, arg} = route(), key = activeKey(head, arg), detail = DETAIL.has(head) || ((head === 'eglence' || head === 'kendim') && !!arg);
  drawSide(key); drawBnav(key);
  $('#backBtn').hidden = !detail;
  const home = head === '' && !S.q;
  $('#top').classList.toggle('home', home);
  $('#brand').hidden = detail || !(head === '' && !S.q);
  $('#brand').classList.toggle('compact', !home);
  $('#ttl').parentElement.classList.toggle('tt-on', head === 'izle' || !!S.q);
  $('#searchBtn').innerHTML = $('#top').classList.contains('searching') ? 'Vazgeç' : icon('search');
  document.body.classList.toggle('hasmini', !$('#mini').hidden);
}
$('#brand').innerHTML = `<span class="mark">${icon('anchor')}</span><span class="bt">Anchor<b>box</b></span>`;
$('#backBtn').innerHTML = icon('back'); $('#backBtn').onclick = goBack;
$('#searchIc').innerHTML = icon('search'); $('#qClr').innerHTML = icon('x');
$('#qrBtn').innerHTML = icon('qr');
// aynı sekmeye tekrar dokununca en üste kaydır (uygulama alışkanlığı)
document.addEventListener('click', e => {
  const a = e.target.closest('#bnav a, #side a'); if (!a) return;
  if (a.getAttribute('href') === (location.hash || '#/')){ e.preventDefault(); window.scrollTo({top: 0, behavior: 'smooth'}); }
  else if (navigator.vibrate && isAndroid) navigator.vibrate(6);
});

// ---------- Ana çizim ----------
function render(){
  if (S.saveCur){ try{ S.saveCur(); }catch(e){} S.saveCur = null; }
  clearTimers();
  const {head, arg} = route();
  const k = head + '/' + arg + '|' + (S.q ? 1 : 0);
  const changed = k !== S.key; S.key = k;
  setTitle(S.q ? 'Arama' : (TITLES[head] || 'Anchorbox'));
  drawChrome();
  if (changed){ view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); }
  if (S.info && !acc().general) return renderLogin('g');
  if (S.info && !AK.es) akStart();
  if (!S.lib){ view.innerHTML = skeleton(); return; }
  if (S.q) return renderSearch();
  if (S.recentOn && store.get('gp_recent', []).length) return renderRecent();
  switch(head){
    case '': return renderHome();
    case 'filmler': return renderFilms();
    case 'diziler': return renderShows();
    case 'dizi': return renderShow(arg);
    case 'izle': return renderPlayer(arg);
    case 'muzik': return renderMusic();
    case 'album': return renderAlbum(+arg);
    case 'fotograflar': return renderPhotos();
    case 'foto': return renderPhotoAlbum(+arg);
    case 'kitaplar': return renderFiles(S.lib.books, 'Kitaplar', 'book', D('books'), 'E-kitap (EPUB, PDF, MOBI) dosyaları.');
    case 'belgeler': return S.lib.docs_locked ? renderLogin('d', 'Belgeler') : renderFiles(S.lib.docs, 'Belgeler', 'doc', D('docs'), "Manueller, P&ID'ler, sertifikalar, Excel dosyaları… Alt klasörlerle düzenleyebilirsin.");
    case 'araclar': return S.lib.docs_locked ? renderLogin('d', 'Araçlar') : renderTools();
    case 'pano': return renderBoard();
    case 'aktar': return renderAktar();
    case 'yuklenenler': return renderFiles(S.lib.uploads, 'Yüklenenler', 'inbox', D('uploads'), 'Telefonlardan Yükle sekmesiyle gönderilen dosyalar.', isLocal);
    case 'yukle': return renderUpload();
    case 'eglence': return renderEg(arg);
    case 'salon': return renderSalon();
    case 'telsiz': return renderTelsiz();
    case 'gemi': return renderGemi(arg);
    case 'kendim': return renderKendim(arg);
    case 'oku': return renderReader(arg);
    case 'donustur': return isLocal ? renderConvert() : notFound();
    case 'ayarlar': return isLocal ? renderSettings() : notFound();
    default: return notFound();
  }
}
function notFound(){ view.innerHTML = emptyBox('anchor', 'Sayfa bulunamadı', 'Aradığın sayfa yok ya da taşınmış olabilir.', '<a class="btn" href="#/">Ana sayfaya dön</a>'); }
window.addEventListener('hashchange', () => {
  const h = location.hash || '#/';
  const back = S.hist.length >= 2 && S.hist[S.hist.length - 2] === h;
  if (back) S.hist.pop(); else S.hist.push(h);
  S.restoreY = back ? (S.scroll[h] || 0) : 0;
  S.recentOn = false;
  if (S.q){ S.q = ''; $('#q').value = ''; $('#qClr').hidden = true; }
  $('#top').classList.remove('searching');
  closeSheet(); if (!$('#lb').hidden) closeLB();
  render();
  if (back && S.restoreY) window.scrollTo(0, S.restoreY); else window.scrollTo(0, 0);
  S.restoreY = 0;
});
// kaydırma konumu + üst çubuktaki başlığın belirmesi
let scT = 0;
window.addEventListener('scroll', () => {
  if (scT) return;
  scT = setTimeout(() => { scT = 0; S.scroll[location.hash || '#/'] = window.scrollY; $('#top').classList.toggle('scrolled', window.scrollY > 56); }, 60);
}, {passive: true});

// ---------- Arama ----------
(function(){
  const q = $('#q'), top = $('#top');
  q.addEventListener('input', () => {
    $('#qClr').hidden = !q.value;
    clearTimeout(q._t); q._t = setTimeout(() => { S.q = q.value.trim(); render(); }, 170);
    clearTimeout(q._r); q._r = setTimeout(() => addRecent(q.value.trim()), 1500);
  });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') addRecent(q.value.trim()); });
  q.addEventListener('focus', () => { if (!q.value && !S.recentOn && store.get('gp_recent', []).length){ S.recentOn = true; render(); } });
  q.addEventListener('blur', () => setTimeout(() => { if (S.recentOn && !q.value && !top.classList.contains('searching')){ S.recentOn = false; render(); } }, 200));
  $('#qClr').onclick = () => { q.value = ''; S.q = ''; $('#qClr').hidden = true; render(); q.focus(); };
  $('#searchBtn').onclick = () => {
    const on = top.classList.toggle('searching');
    if (on) q.focus(); else { q.value = ''; S.q = ''; S.recentOn = false; $('#qClr').hidden = true; render(); }
    $('#searchBtn').innerHTML = on ? 'Vazgeç' : icon('search');
  };
  q.addEventListener('keydown', e => { if (e.key === 'Escape'){ q.value = ''; S.q = ''; $('#qClr').hidden = true; q.blur(); top.classList.remove('searching'); render(); } });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)){ e.preventDefault(); if (window.innerWidth < 960) top.classList.add('searching'); q.focus(); }
  });
})();

function addRecent(t){
  if (!t || t.length < 2) return;
  const r = store.get('gp_recent', []).filter(x => x.toLocaleLowerCase('tr') !== t.toLocaleLowerCase('tr'));
  r.unshift(t); store.set('gp_recent', r.slice(0, 8));
}
function renderRecent(){
  const r = store.get('gp_recent', []);
  view.innerHTML = `<div class="sh" style="margin-top:8px"><h2>Son aramalar</h2><button type="button" id="rcClr">Temizle</button></div>
    <div class="group">${r.map(t => `<button type="button" class="cell" data-rq="${esc(t)}">${icon('search', 'chev')}<span class="ct"><b>${esc(t)}</b></span></button>`).join('')}</div>`;
  $$('[data-rq]').forEach(b => b.onmousedown = e => e.preventDefault());
  $$('[data-rq]').forEach(b => b.onclick = () => { const q = $('#q'); q.value = b.dataset.rq; $('#qClr').hidden = false; S.q = b.dataset.rq; addRecent(S.q); render(); });
  $('#rcClr').onmousedown = e => e.preventDefault();
  $('#rcClr').onclick = () => { store.set('gp_recent', []); S.recentOn = false; render(); };
}

// ---------- Yenile ----------
async function refreshAll(){
  toast('Kütüphane yenileniyor…', 1500, 'refresh');
  await refreshInfo(); await loadLib(true); render(); toast('Kütüphane yenilendi', 2000, 'check');
}

// ---------- QR, tema, menü, kurulum rehberi ----------
function qrSVG(text){ try{ const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({cellSize:4, margin:1, scalable:true}); }catch(e){ return ''; } }
function connectURL(){ if (!isLocal) return location.origin; const a = S.info && S.info.addrs && S.info.addrs[0]; return a ? a.url : ''; }
async function openQR(){
  closeSheet(); await refreshInfo();
  const draw = () => {
    const url = connectURL();
    openSheet(`<div class="qr-wrap"><h3>Telefonla bağlan</h3>
      ${url ? `<div class="qrbox">${qrSVG(url + '/')}</div><div class="url">${esc(url)}</div>
        <p class="lead" style="margin:0">Telefon aynı Wi-Fi'de ya da hotspot'ta olsun, kamerayla okut.${isLocal ? '' : ' Bu ekranı arkadaşına da okutabilirsin.'}${acc().need_pin ? ' Portal şifreli; şifreyi de söylemen gerekir.' : ''}</p>${stableNote()}`
      : `<p class="lead">Laptop şu an bir ağa bağlı değil. Wi-Fi'ye ya da telefonun hotspot'una bağlan; bu pencere kendiliğinden güncellenir.</p>`}
      <button class="btn ghost block" id="qrOk">Tamam</button></div>`, () => clearInterval(openQR._t));
    $('#qrOk').onclick = closeSheet;
  };
  draw();
  clearInterval(openQR._t);
  openQR._t = setInterval(async () => { const b = connectURL(); await refreshInfo(); if (!$('#sheet').hidden && connectURL() !== b){ draw(); } }, 5000);
}
// Sabit ad (mDNS): laptopun IP'si değişse de çalışan adres. iPhone .local adlarını her zaman çözer; Android'de sürüme bağlı.
function stableURL(){ return S.info && S.info.mdns ? `http://${S.info.mdns}:${S.info.port}` : ''; }
function stableNote(){ const u = stableURL(); return u ? `<p class="hint" style="text-align:left">${icon('anchor')}<span>Sabit adres: <b>${esc(u)}</b> · laptopun IP'si değişse de çalışır (iPhone'da kesin, Android'de sürüme bağlı).</span></p>` : ''; }
// Tema: Otomatik (sistem) · Açık · Koyu · Gece. Tercih gp_theme'de; otomatikte anahtar silinir.
const THEMES = [['auto', 'Otomatik'], ['light', 'Açık'], ['dark', 'Koyu'], ['night', 'Gece']];
function themePref(){ return document.documentElement.dataset.pref || 'auto'; }
function themeNow(){ return document.documentElement.dataset.theme; }
function themeLabel(){ return (THEMES.find(t => t[0] === themePref()) || THEMES[0])[1]; }
function applyTheme(){
  const p = themePref(), t = p === 'auto' ? (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p;
  document.documentElement.dataset.theme = t;
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'light' ? '#F2F3F6' : t === 'night' ? '#0E0607' : '#0C1017';
}
function setTheme(p){
  document.documentElement.dataset.pref = p;
  try{ if (p === 'auto') localStorage.removeItem('gp_theme'); else localStorage.setItem('gp_theme', p); }catch(e){}
  applyTheme(); drawChrome();
}
if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (themePref() === 'auto') applyTheme(); });
function themeSeg(){ return `<div class="seg-c wide" role="radiogroup" aria-label="Görünüm">${THEMES.map(([k, l]) => `<button type="button" role="radio" aria-checked="${themePref() === k}" class="${themePref() === k ? 'on' : ''}" data-theme-p="${k}">${l}</button>`).join('')}</div>`; }
function bindThemeSeg(root){ $$('[data-theme-p]', root).forEach(b => b.onclick = () => { setTheme(b.dataset.themeP); $$('[data-theme-p]', root).forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); }); }); }
// Tercihler: görünüm, dil, eşitleme, yenileme (laptop yan menüsü ve "Daha Fazla")
function openPrefs(){
  const w = openSheet(`<h3>Tercihler</h3>
    <p class="gh" style="margin-top:16px">Görünüm</p>${themeSeg()}
    <p class="gf">Gece modu, gece vardiyası için kırmızı tonlu ve düşük parlaklıktadır. Seçim yalnızca bu cihazda geçerli.</p>
    <p class="gh">Genel</p>
    <div class="group">
      <button class="cell ic-l" id="pfLang"><span class="ib" style="--c:var(--blue)">${icon('info')}</span><span class="ct"><b>Dil / Language</b></span><span class="v">${LANG === 'en' ? 'English' : 'Türkçe'}</span>${icon('chev', 'chev')}</button>
      <button class="cell ic-l" id="pfSync"><span class="ib" style="--c:var(--green)">${icon('clock')}</span><span class="ct"><b>Kaldığın yeri eşitle</b></span><span class="v">${S.prof ? esc(S.prof) : 'Kapalı'}</span>${icon('chev', 'chev')}</button>
      <button class="cell ic-l" id="pfRefresh"><span class="ib" style="--c:var(--label-3)">${icon('refresh')}</span><span class="ct"><b>Kütüphaneyi yenile</b></span></button>
    </div>
    <p class="gf" style="text-align:center;margin-top:20px">Anchorbox ${esc((S.info && S.info.version) || '')} · internet gerekmez</p>`);
  bindThemeSeg(w);
  $('#pfLang').onclick = () => setLang(LANG === 'en' ? 'tr' : 'en');
  $('#pfSync').onclick = openSync;
  $('#pfRefresh').onclick = () => { closeSheet(); refreshAll(); };
}
// "Daha Fazla" (telefon): gruplanmış liste
function openMenu(){
  const items = navItems();
  const cell = (i, c) => `<a class="cell ic-l" href="#/${i.k}"><span class="ib" style="--c:${c}">${icon(i.ic)}</span><span class="ct"><b>${i.t}</b></span>${i.lock ? icon('lock', 'chev') : (i.n != null ? `<span class="v">${i.n}</span>` : '')}${icon('chev', 'chev')}</a>`;
  const pick = (keys, c) => items.filter(i => keys.includes(i.k)).map(i => cell(i, c)).join('');
  const grp = (title, html) => html ? `<p class="gh">${title}</p><div class="group">${html}</div>` : '';
  const w = openSheet(`<h3>Daha Fazla</h3>
    ${grp('Kütüphane', pick(['fotograflar', 'diziler', 'kitaplar'], 'var(--orange)'))}
    ${grp('Belgeler', pick(['belgeler', 'araclar'], 'var(--blue)'))}
    ${grp('Gemi', pick(['gemi'], 'var(--tint)'))}
    ${grp('Eğlence ve kendim', pick(['eglence'], '#E5484D') + pick(['kendim'], '#30A46C'))}
    ${grp('Paylaşım', pick(['telsiz', 'pano', 'yukle', 'yuklenenler'], 'var(--green)'))}
    ${grp('Laptop', pick(['donustur', 'ayarlar'], 'var(--label-3)'))}
    <p class="gh">Bu cihaz</p><div class="group">
      <button class="cell ic-l" id="mlQr"><span class="ib" style="--c:var(--tint)">${icon('qr')}</span><span class="ct"><b>Başka telefonu bağla</b><small>QR kodu göster</small></span>${icon('chev', 'chev')}</button>
      ${APP ? `<button class="cell ic-l" id="mlOffline"><span class="ib" style="--c:var(--blue)">${icon('download')}</span><span class="ct"><b>İndirdiklerim</b><small>Çevrimdışı izle</small></span>${icon('chev', 'chev')}</button>` : ''}
      ${isAndroid && !APP ? `<a class="cell ic-l" href="/app.apk"><span class="ib" style="--c:var(--green)">${icon('phone')}</span><span class="ct"><b>Android uygulaması</b><small>Bildirim, Paylaş menüsü, galeriye kaydet</small></span>${icon('download', 'chev')}</a>` : ''}
      ${!standalone() && !APP ? `<button class="cell ic-l" id="mlInstall"><span class="ib" style="--c:var(--label-3)">${icon('share')}</span><span class="ct"><b>Ana ekrana ekle</b></span>${icon('chev', 'chev')}</button>` : ''}
      <button class="cell ic-l" id="mlPrefs"><span class="ib" style="--c:var(--label-3)">${icon('gear')}</span><span class="ct"><b>Tercihler</b><small>Görünüm, dil, eşitleme</small></span><span class="v">${esc(themeLabel())}</span>${icon('chev', 'chev')}</button>
    </div>
    <p class="gf" style="text-align:center;margin-top:20px">Anchorbox ${esc((S.info && S.info.version) || '')} · internet gerekmez</p>`);
  w.onclick = e => { if (e.target === w || e.target.closest('a.cell[href^="#/"]')) closeSheet(); };
  $('#mlQr').onclick = openQR;
  $('#mlPrefs').onclick = openPrefs;
  const mo = $('#mlOffline'); if (mo) mo.onclick = () => { closeSheet(); APP.offline(); };
  const mi = $('#mlInstall'); if (mi) mi.onclick = openInstall;
}
function openInstall(){
  closeSheet();
  const steps = isIOS
    ? [`Safari'de portal açıkken alttaki <b>Paylaş</b> düğmesine dokun ${icon('share')}`, `Listeyi kaydırıp <b>Ana Ekrana Ekle</b>'yi seç`, `Sağ üstteki <b>Ekle</b>'ye dokun`]
    : isAndroid
      ? [`Chrome'da sağ üstteki <b>⋮</b> menüsünü aç`, `<b>Ana ekrana ekle</b> (ya da <b>Uygulamayı yükle</b>) seçeneğine dokun`, `<b>Ekle</b>'ye dokun`]
      : [`Telefonunda bu adresi aç (QR kodla)`, `Tarayıcının menüsünden <b>Ana ekrana ekle</b>'yi seç`];
  const su = stableURL();
  if (su && location.hostname !== (S.info && S.info.mdns) && !isLocal) steps.unshift(`Önce bu sabit adresi aç, kısayolu ondan ekle: <b>${esc(su)}</b> (laptopun IP'si değişse de kısayol bozulmaz; açılmazsa bu adımı atla)`);
  if (isAndroid && !APP) steps.unshift(`En iyisi: <a href="/app.apk" style="color:var(--gold2);font-weight:700">Android uygulamasını indir</a> ve kur (ekran kilitliyken bildirim, Paylaş menüsü, dosyaları galeriye kaydetme). Kurulumda "bilinmeyen kaynaklara izin ver" sorulursa izin ver.`);
  openSheet(`<h3>Ana ekrana ekle</h3><p class="lead" style="margin-top:4px">Portal bir uygulama gibi tam ekran açılır, adres çubuğu görünmez.</p>
    <ol class="steps">${steps.map(s => `<li><span>${s}</span></li>`).join('')}</ol>
    <p class="hint" style="margin-top:16px">${icon('info')}<span>Portal internete değil yerel ağa bağlı olduğu için tarayıcılar onu mağaza uygulaması gibi "yüklemez"; ana ekran kısayolu en sağlam yoldur. ${isAndroid ? "Android'de kısayol adres çubuğuyla açılabilir; bu tarayıcının HTTPS kuralı. " : ''}Kısayol IP adresiyle eklendiyse ve laptopun IP'si değişirse QR'ı yeniden okut.</span></p>
    <button class="btn ghost block" id="instOk" style="margin-top:14px">Tamam</button>`);
  $('#instOk').onclick = closeSheet;
}

// ---------- Çek-yenile (telefon) ----------
(function(){
  const el = $('#ptr'); let y0 = null, x0 = 0, dy = 0, on = false;
  const skip = () => ['izle','pano','yukle','donustur','ayarlar','aktar','eglence','kendim','oku','salon','telsiz','gemi'].includes(route().head) || document.body.classList.contains('noscroll') || !$('#np').hidden || !$('#lb').hidden;
  const reset = () => { on = false; y0 = null; el.classList.remove('pull', 'spin'); el.style.height = '0px'; el.innerHTML = ''; };
  window.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || window.scrollY > 0 || skip() || e.target.closest('.row, .chip-row, input, textarea')){ y0 = null; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0;
  }, {passive: true});
  window.addEventListener('touchmove', e => {
    if (y0 === null) return;
    dy = e.touches[0].clientY - y0;
    if (dy > 12 && Math.abs(e.touches[0].clientX - x0) < dy && window.scrollY <= 0){
      on = true; const h = Math.min(64, dy * .5);
      el.classList.add('pull'); el.style.height = h + 'px';
      el.innerHTML = icon('refresh'); const ic = el.firstChild; if (ic) ic.style.transform = `rotate(${dy * 3}deg)`;
      if (h >= 56) el.style.color = 'var(--gold2)'; else el.style.color = '';
    } else if (dy < -4){ reset(); }
  }, {passive: true});
  window.addEventListener('touchend', async () => {
    if (!on){ y0 = null; return; }
    if (dy * .5 >= 56){
      el.classList.remove('pull'); el.classList.add('spin'); el.style.height = '48px';
      try{ await refreshInfo(); await loadLib(true); render(); toast('Kütüphane yenilendi', 2000, 'check'); }catch(e){}
    }
    reset(); el.style.color = '';
  }, {passive: true});
})();
