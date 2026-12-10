// ---------- Yönlendirme ----------
const dec = s => { try{ return decodeURIComponent(s); }catch(e){ return s; } }; // bozuk %-dizisi sayfayı bozmasın
function route(){
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/');
  return { head: dec(parts[0]||''), arg: parts.slice(1).map(dec).join('/') };
}
const TITLES = {'':'Anchorbox', filmler:'Filmler', diziler:'Diziler', dizi:'Dizi', izle:'Oynatıcı', muzik:'Müzik', album:'Albüm', fotograflar:'Fotoğraflar', foto:'Albüm',
  kitaplar:'Kitaplar', belgeler:'Belgeler', araclar:'Araçlar', pano:'Pano', aktar:'Aktar', yukle:'Yükle', yuklenenler:'Yüklenenler', donustur:'Dönüştür', ayarlar:'Ayarlar'};
const DETAIL = new Set(['dizi','izle','album','foto']);
function setTitle(t){ $('#ttl').textContent = t; document.title = (t && t !== 'Anchorbox' ? t + ' · ' : '') + 'Anchorbox'; }
function activeKey(head, arg){
  switch(head){
    case 'dizi': return 'diziler';
    case 'izle': return arg.startsWith('dizi/') ? 'diziler' : 'filmler';
    case 'album': return 'muzik';
    case 'foto': return 'fotograflar';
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
    {g:'İş ve belgeler', k:'belgeler', t:'Belgeler', ic:'doc', n:locked ? null : n(l => l.docs.length), lock:locked},
    {k:'araclar', t:'Araçlar', ic:'gauge', n:locked ? null : n(l => l.tools.length), lock:locked},
    {g:'Paylaşım', k:'aktar', t:'Aktar', ic:'swap', n:AK.pend || null},
    {k:'pano', t:'Pano', ic:'chat', on:!!info.board_on},
    {k:'yukle', t:'Yükle', ic:'upload', on:!!info.uploads_on},
    {k:'yuklenenler', t:'Yüklenenler', ic:'inbox', n:n(l => l.uploads.length)},
    {g:'Laptop', k:'donustur', t:'Dönüştür', ic:'convert', on:isLocal},
    {k:'ayarlar', t:'Ayarlar', ic:'gear', on:isLocal}
  ].filter(i => i.on === undefined || i.on);
}
function drawSide(key){
  let html = `<a class="sb-brand" href="#/"><span class="mark">${icon('anchor')}</span><span>Anchor<b style="color:var(--gold2)">box</b><small><span class="pulse"></span>Çevrimdışı çalışıyor</small></span></a>`;
  let lastG = null;
  navItems().forEach(i => {
    if (i.g && i.g !== lastG){ html += `<div class="sg">${i.g}</div>`; lastG = i.g; }
    html += `<a class="ni ${key === i.k ? 'on' : ''}" href="#/${i.k}" ${key === i.k ? 'aria-current="page"' : ''}>${icon(i.ic)}<span>${i.t}</span>${i.lock ? icon('lock','lk') : (i.n != null ? `<span class="n">${i.n}</span>` : '')}</a>`;
  });
  html += `<div class="sb-foot"><button class="ni" id="sbQr">${icon('qr')}<span>Telefonla bağlan</span></button>
    <button class="ni" id="sbSync">${icon('refresh')}<span>Kaldığın yeri eşitle</span>${S.prof ? `<span class="n">${esc(S.prof)}</span>` : ''}</button>
    <button class="ni" id="sbLang">${icon('info')}<span>Dil / Language</span><span class="n">${LANG === 'en' ? 'EN' : 'TR'}</span></button>
    <button class="ni" id="sbTheme">${icon('moon')}<span>Gece modu</span></button>
    <button class="ni" id="sbRefresh">${icon('refresh')}<span>Kütüphaneyi yenile</span></button>
    <div class="sb-ver">Sürüm ${esc((S.info && S.info.version) || '')} · internet gerekmez</div></div>`;
  $('#side').innerHTML = html;
  $('#sbQr').onclick = openQR; $('#sbTheme').onclick = toggleTheme; $('#sbSync').onclick = openSync; $('#sbLang').onclick = () => setLang(LANG === 'en' ? 'tr' : 'en'); $('#sbRefresh').onclick = refreshAll;
}
function drawBnav(key){
  const tabs = [['', 'Ana Sayfa', 'home'], ['filmler', 'İzle', 'film'], ['muzik', 'Müzik', 'music'], ['fotograflar', 'Fotoğraf', 'camera']];
  const more = !['', 'filmler', 'diziler', 'muzik', 'fotograflar'].includes(key);
  $('#bnav').innerHTML = tabs.map(([k, l, ic]) => {
    const on = k === 'filmler' ? (key === 'filmler' || key === 'diziler') : key === k;
    return `<a class="bn ${on ? 'on' : ''}" href="#/${k}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${l}</span></a>`;
  }).join('') + `<button class="bn ${more ? 'on' : ''}" id="bnMore" aria-label="Menü">${icon('grid')}<span>Menü</span>${AK.pend && key !== 'aktar' ? '<i class="dot"></i>' : ''}</button>`;
  $('#bnMore').onclick = openMenu;
}
function drawChrome(){
  const {head, arg} = route(), key = activeKey(head, arg), detail = DETAIL.has(head);
  drawSide(key); drawBnav(key);
  $('#backBtn').hidden = !detail;
  const home = head === '' && !S.q;
  $('#top').classList.toggle('home', home);
  $('#brand').hidden = detail;
  $('#brand').classList.toggle('compact', !home);
  $('#ttl').parentElement.classList.toggle('tt-on', head === 'izle' || !!S.q);
  $('#searchBtn').innerHTML = icon($('#top').classList.contains('searching') ? 'x' : 'search');
  document.body.classList.toggle('hasmini', !$('#mini').hidden);
}
$('#brand').innerHTML = `<span class="mark">${icon('anchor')}</span><span class="bt">Anchor<b>box</b></span>`;
$('#backBtn').innerHTML = icon('back'); $('#backBtn').onclick = goBack;
$('#searchIc').innerHTML = icon('search'); $('#qClr').innerHTML = icon('x');
$('#qrBtn').innerHTML = icon('qr'); $('#refreshBtn').innerHTML = icon('refresh');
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
  });
  $('#qClr').onclick = () => { q.value = ''; S.q = ''; $('#qClr').hidden = true; render(); q.focus(); };
  $('#searchBtn').onclick = () => {
    const on = top.classList.toggle('searching');
    if (on) q.focus(); else { q.value = ''; S.q = ''; $('#qClr').hidden = true; render(); }
    $('#searchBtn').innerHTML = icon(on ? 'x' : 'search');
  };
  q.addEventListener('keydown', e => { if (e.key === 'Escape'){ q.value = ''; S.q = ''; $('#qClr').hidden = true; q.blur(); top.classList.remove('searching'); render(); } });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)){ e.preventDefault(); if (window.innerWidth < 960) top.classList.add('searching'); q.focus(); }
  });
})();

// ---------- Yenile ----------
async function refreshAll(){
  const b = $('#refreshBtn'); b.classList.add('spin');
  try{ await refreshInfo(); await loadLib(true); render(); toast('Kütüphane yenilendi', 2200, 'check'); }
  finally{ b.classList.remove('spin'); }
}
$('#refreshBtn').onclick = refreshAll;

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
function themeNow(){ return document.documentElement.dataset.theme === 'night' ? 'night' : 'dark'; }
function setTheme(t){
  document.documentElement.dataset.theme = t;
  try{ localStorage.setItem('gp_theme', t); }catch(e){}
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'night' ? '#080304' : '#070d18';
}
function toggleTheme(){ const n = themeNow() === 'night' ? 'dark' : 'night'; setTheme(n); toast(n === 'night' ? 'Gece modu açık: göz yormayan kırmızı tonlar' : 'Gece modu kapalı', 2400, 'moon'); const s = $('#mlTheme .r'); if (s) s.textContent = n === 'night' ? 'Açık' : 'Kapalı'; }
function openMenu(){
  const keys = ['aktar', 'kitaplar', 'belgeler', 'araclar', 'pano', 'yukle', 'yuklenenler', 'donustur', 'ayarlar'];
  const items = navItems().filter(i => keys.includes(i.k));
  const tile = i => `<a class="mt ${i.k === 'donustur' || i.k === 'ayarlar' ? 'adm' : ''}" href="#/${i.k}"><span class="ib">${icon(i.ic)}</span>${i.t}${i.lock ? '<small>Şifreli</small>' : (i.n != null ? `<small>${i.n}</small>` : '')}</a>`;
  const w = openSheet(`<h3>Menü</h3><div class="menu-grid">${items.map(tile).join('')}</div>
    <div class="menu-list">
      <button class="ml" id="mlQr">${icon('phone')}Telefonla bağlan<span class="r">QR kod</span></button>
      ${APP ? `<button class="ml" id="mlOffline">${icon('download')}İndirdiklerim<span class="r">çevrimdışı</span></button>` : ''}
      ${isAndroid && !APP ? `<a class="ml" href="/app.apk">${icon('phone')}Android uygulaması<span class="r">İndir</span></a>` : ''}
      <button class="ml" id="mlLang">${icon('info')}Dil / Language<span class="r">${LANG === 'en' ? 'English' : 'Türkçe'}</span></button>
      <button class="ml" id="mlSync">${icon('refresh')}Kaldığın yeri eşitle<span class="r">${S.prof ? esc(S.prof) : 'Kapalı'}</span></button>
      <button class="ml" id="mlTheme">${icon('moon')}Gece modu<span class="r">${themeNow() === 'night' ? 'Açık' : 'Kapalı'}</span></button>
      <button class="ml" id="mlRefresh">${icon('refresh')}Kütüphaneyi yenile</button>
      ${!standalone() ? `<button class="ml" id="mlInstall">${icon('share')}Ana ekrana ekle<span class="r">Rehber</span></button>` : ''}
    </div><p class="hint" style="justify-content:center">${icon('anchor')} Sürüm ${esc((S.info && S.info.version) || '')} · internet gerekmez</p>`);
  w.onclick = e => { if (e.target === w) closeSheet(); if (e.target.closest('a.mt')) closeSheet(); };
  $('#mlQr').onclick = openQR;
  $('#mlTheme').onclick = toggleTheme;
  $('#mlSync').onclick = openSync;
  $('#mlLang').onclick = () => setLang(LANG === 'en' ? 'tr' : 'en');
  const mo = $('#mlOffline'); if (mo) mo.onclick = () => { closeSheet(); APP.offline(); };
  $('#mlRefresh').onclick = () => { closeSheet(); refreshAll(); };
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
  const skip = () => ['izle','pano','yukle','donustur','ayarlar'].includes(route().head) || document.body.classList.contains('noscroll') || !$('#np').hidden || !$('#lb').hidden;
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
