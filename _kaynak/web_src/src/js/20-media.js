// ---------- Giriş ekranı ----------
function renderLogin(kind, what){
  const title = kind === 'g' ? 'Portal şifreli' : `${what} şifreli`;
  const sub = kind === 'g' ? 'Devam etmek için portal şifresini gir. Şifreyi laptopu açan kişiden öğrenebilirsin.' : 'Bu bölüm ayrı bir şifreyle korunuyor.';
  setTitle(kind === 'g' ? 'Giriş' : what);
  view.innerHTML = `<div class="lockwrap"><div class="card lock"><div class="lk-ic">${icon('lock')}</div><h2>${title}</h2><p class="lead">${sub}</p>
    <form id="lf" autocomplete="off"><div class="pinrow"><input class="inp" id="lp" type="password" autocomplete="current-password" autocapitalize="off" placeholder="••••••" autofocus>
    <button type="button" class="ibtn" id="lpEye" aria-label="Şifreyi göster">${icon('eye')}</button></div>
    <div class="err" id="le" role="alert"></div><button class="btn block">Gir</button></form></div></div>`;
  $('#lpEye').onclick = () => { const i = $('#lp'), show = i.type === 'password'; i.type = show ? 'text' : 'password'; $('#lpEye').innerHTML = icon(show ? 'eyeoff' : 'eye'); i.focus(); };
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    try{ await api('/api/login', {json:{kind, pin: $('#lp').value}}); await refreshInfo(); await loadLib(true); render(); }
    catch(err){ $('#le').textContent = err.message; $('#lp').select(); }
  };
}

// ---------- Kartlar ----------
function playHref(hit){ return `#/izle/${hit.kind}/${encodeURIComponent(hit.item.path)}`; }
function filmCard(v){
  return `<a class="pc" href="#/izle/film/${encodeURIComponent(v.path)}"><div class="pc-poster">${posterHTML(v.poster, v.title)}${progBar(v.path)}${doneBadge(v.path)}<div class="pc-play"><span>${icon('play')}</span></div></div>
    <div class="pc-t">${esc(v.title)}</div><div class="pc-s">${esc([v.year, fmtSize(v.size)].filter(Boolean).join(' · '))}</div></a>`;
}
function showCard(s){
  const done = s.episodes.filter(e => (prog(e.path)||{}).done).length;
  return `<a class="pc" href="#/dizi/${encodeURIComponent(s.name)}"><div class="pc-poster">${posterHTML(s.poster, s.name)}${done && done === s.episodes.length ? `<div class="pc-badge">${icon('check')}</div>` : ''}</div>
    <div class="pc-t">${esc(s.name)}</div><div class="pc-s">${s.episodes.length} bölüm${done ? ` · ${done} izlendi` : ''}</div></a>`;
}
const cssUrl = u => "url('" + u.replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29') + "')";

// ---------- Ana sayfa ----------
function continueList(){
  const A = progAll(); const out = []; const seenShow = new Set();
  const entries = Object.entries(A).sort((a, b) => b[1].ts - a[1].ts);
  for (const [path, p] of entries){
    const hit = S.byPath.get(path); if (!hit) continue;
    if (hit.kind === 'dizi'){
      if (seenShow.has(hit.show.name)) continue;
      seenShow.add(hit.show.name);
      if (p.done){
        const nx = hit.show.episodes[hit.idx + 1];
        if (nx && !(A[nx.path]||{}).done) out.push({hit: S.byPath.get(nx.path), p: {t:0, d:0, ts:p.ts}, nextUp:true});
        continue;
      }
    } else if (p.done) continue;
    if (p.t > 15) out.push({hit, p});
    if (out.length >= 12) break;
  }
  return out;
}
function contInfo(c){
  const {hit, p} = c, it = hit.item, show = hit.show;
  const title = hit.kind === 'dizi' ? show.name : it.title;
  const sub = hit.kind === 'dizi' ? [epLabel(it), epName(it)].filter(Boolean).join(' · ') : (it.year || '');
  const poster = hit.kind === 'dizi' ? (it.poster || show.poster) : it.poster;
  const pct = p.d ? Math.min(100, 100 * p.t / p.d) : 0;
  return {title, sub, poster, pct, href: playHref(hit)};
}
function featHTML(c, kicker, label){
  const f = contInfo(c);
  const bg = f.poster ? `<div class="feat-bg" style="background-image:${esc(cssUrl(thumbURL(f.poster)))}"></div>` : `<div class="feat-bg ph" style="--h:${hue(f.title)}"></div>`;
  return `<a class="feat" href="${f.href}">${bg}<div class="feat-in"><div class="feat-poster">${posterHTML(f.poster, f.title)}</div><div class="feat-t">
    <div class="feat-k">${icon('play')} ${kicker}</div><div class="feat-h">${esc(f.title)}</div><div class="feat-s">${esc(f.sub)}${c.p.d ? ` · ${fmtTime(c.p.t)} / ${fmtTime(c.p.d)}` : ''}</div>
    ${f.pct ? `<div class="feat-bar"><i style="width:${f.pct.toFixed(1)}%"></i></div>` : '<div style="height:14px"></div>'}
    <span class="btn">${icon('play')} ${label}</span></div></div></a>`;
}
function greeting(){
  const h = new Date().getHours(), n = store.get('gp_name', '');
  const g = h < 5 ? 'İyi geceler' : h < 12 ? 'Günaydın' : h < 18 ? 'İyi günler' : 'İyi akşamlar';
  return n ? `${g}, <em>${esc(n)}</em>` : g;
}
function connectCard(){
  const url = connectURL();
  const others = (S.info && S.info.addrs || []).slice(1);
  const pinNote = acc().need_pin ? `<p class="hint">${icon('lock')}<span>Portal şifreli. Şifreyi arkadaşlarına söylemeyi unutma.</span></p>` : '';
  if (!url) return `<div class="card"><h3>${icon('wifi')}Ağa bağlı değil</h3><p class="lead" style="margin:6px 0 0">Wi-Fi'ye ya da telefonun hotspot'una bağlan; bağlantı adresi burada kendiliğinden belirir.</p></div>`;
  return `<div class="card connect"><div class="qrbox">${qrSVG(url + '/')}</div><div class="grow"><h3>${icon('phone')}Telefonla bağlan</h3>
    <div class="url">${esc(url)}</div>${stableNote()}
    ${others.length ? `<p class="hint" style="margin-top:0">Diğer adresler: ${others.map(a => esc(a.url) + ' (' + esc(a.iface) + ')').join(', ')}</p>` : ''}
    <ol class="steps"><li><span>Telefon laptopla aynı Wi-Fi'ye ya da hotspot'a bağlı olsun</span></li><li><span>Kamerayla QR'ı okut</span></li><li><span>Menü → <b>Ana ekrana ekle</b>, bir dahakine tek dokunuş</span></li></ol>${pinNote}</div></div>`;
}
function renderHome(){
  const L = S.lib;
  const eps = L.series.reduce((a, s) => a + s.episodes.length, 0);
  const tracks = L.music.reduce((a, b) => a + b.tracks.length, 0);
  const photos = L.photos.reduce((a, b) => a + b.photos.length, 0);
  const tiles = [
    ['filmler','film', L.films.length, 'Film'], ['diziler','tv', L.series.length, `Dizi · ${eps} bölüm`],
    ['muzik','music', tracks, 'Şarkı'], ['fotograflar','camera', photos, 'Fotoğraf'], ['kitaplar','book', L.books.length, 'Kitap'],
    ['belgeler','doc', L.docs_locked ? '🔒' : L.docs.length, 'Belge'], ['araclar','gauge', L.docs_locked ? '🔒' : L.tools.length, 'Araç']
  ];
  const cont = continueList();
  const recent = [...L.films.map(f => ({hit: S.byPath.get(f.path), m: f.mtime})), ...L.series.map(s => ({show: s, m: s.mtime}))].sort((a, b) => b.m - a.m);
  const total = L.films.length + eps + tracks + photos + L.books.length + L.docs.length + L.tools.length + L.uploads.length;
  const missing = (L.missing_sources || []).length ? `<div class="warn">${icon('alert')}<div>Bağlı olmayan ek klasör: ${L.missing_sources.map(esc).join(', ')}. SSD takılı mı?</div></div>` : '';
  // sol kutu: kaldığın yer, yoksa en yeni film
  let lead = '';
  if (cont.length) lead = featHTML(cont[0], cont[0].nextUp ? 'Sıradaki bölüm' : 'Kaldığın yerden devam et', cont[0].nextUp ? 'Başla' : 'Devam et');
  else { const nf = recent.find(r => r.hit); if (nf) lead = featHTML({hit: nf.hit, p: {t: 0, d: 0}}, 'Yeni eklendi', 'İzle'); }
  const tip = (!standalone() && (isIOS || isAndroid) && !store.get('gp_tip', false))
    ? `<div class="tip" id="tipCard"><span class="ib">${icon('share')}</span><div><b>Uygulama gibi kullan</b><p>Menü → <b>Ana ekrana ekle</b> ile portal tam ekran açılır.</p><button class="btn sm ghost" id="tipGo" style="margin-top:8px">Nasıl yapılır?</button></div><button class="ibtn sm x" id="tipX" aria-label="Kapat">${icon('x')}</button></div>` : '';
  view.innerHTML = `${missing}<div class="greet"><h1>${greeting()}</h1><p>${total ? `${L.films.length} film, ${eps} bölüm, ${tracks} şarkı ve ${photos} fotoğraf hazır` : 'Portal çalışıyor'}</p></div>
    <div id="homeGemi"></div><div id="homeEg"></div>
    <div class="home-top">${lead}${isLocal ? connectCard() : ''}</div>
    <div class="sh"><h2>Kütüphane</h2></div>
    <div class="tiles">${tiles.map(([k, ic, n, l]) => `<a class="tile" href="#/${k}"><span class="ib">${icon(ic)}</span><div><b>${n}</b><span>${l}</span></div></a>`).join('')}</div>
    <div id="homeNote"></div>
    ${cont.length > 1 ? `<div class="sh"><h2>Devam et</h2></div><div class="row">${cont.slice(1).map(c => { const f = contInfo(c);
      return `<a class="pc" href="${f.href}"><div class="pc-poster">${posterHTML(f.poster, f.title)}<div class="pc-prog"><i style="width:${f.pct.toFixed(1)}%"></i></div><div class="pc-play"><span>${icon('play')}</span></div></div><div class="pc-t">${esc(f.title)}</div><div class="pc-s">${esc(f.sub)}</div></a>`; }).join('')}</div>` : ''}
    ${recent.length ? `<div class="sh"><h2>Son eklenenler</h2><a href="#/filmler">Tümü</a></div><div class="row">${recent.slice(0, 14).map(r => r.show ? showCard(r.show) : filmCard(r.hit.item)).join('')}</div>` : ''}
    ${L.music.length ? `<div class="sh"><h2>Albümler</h2><a href="#/muzik">Tümü</a></div><div class="row sqr">${L.music.slice(0, 12).map((a, i) => `<a class="pc" href="#/album/${i}"><div class="pc-poster sq">${posterHTML(a.cover, a.name)}</div><div class="pc-t">${esc(a.name)}</div><div class="pc-s">${a.tracks.length} şarkı</div></a>`).join('')}</div>` : ''}
    ${L.photos.length ? `<div class="sh"><h2>Fotoğraf albümleri</h2><a href="#/fotograflar">Tümü</a></div><div class="row sqr">${L.photos.slice(0, 12).map((a, i) => `<a class="pc" href="#/foto/${i}"><div class="pc-poster sq"><div class="ph" style="--h:${hue(a.name)}"><span>${esc(a.name)}</span></div><img class="im" loading="lazy" decoding="async" alt="" src="${thumbURL(a.photos[0].path)}"></div><div class="pc-t">${esc(a.name)}</div><div class="pc-s">${a.photos.length} fotoğraf</div></a>`).join('')}</div>` : ''}
    ${tip ? `<div style="margin-top:22px">${tip}</div>` : ''}
    ${total === 0 ? `<div class="card" style="margin-top:22px"><h3>${icon('folder')}Portal boş, hadi dolduralım</h3>
      <p class="lead" style="margin:6px 0 10px">Laptoptaki portal klasörünün içinde şu klasörler var. Dosyaları içine at, sonra yenile düğmesine bas:</p>
      <p class="lead">🎬 <code>${D('films')}</code> → <code>Film Adı (2019).mp4</code><br>📺 <code>${D('series')}</code> → <code>Dizi Adı/Season 01/Dizi Adı S01E01.mp4</code><br>🎵 <code>${D('music')}</code> → albüm başına bir klasör<br>📷 <code>${D('photos')}</code> → albüm başına bir klasör<br>📚 <code>${D('books')}</code>, 📄 <code>${D('docs')}</code>, ⚙️ <code>${D('tools')}</code> (HTML araçların)</p>
      <p class="lead" style="margin:0">Başka bir diskteki (SSD) klasörleri <a href="#/ayarlar" style="color:var(--gold2)">Ayarlar</a>'dan ekleyebilirsin.</p></div>` : ''}`;
  egLoad().then(() => { const el = $('#homeEg'); if (el) el.innerHTML = egLive(); });
  gmLoad().then(() => { const el = $('#homeGemi'); if (el) el.innerHTML = gmHome(); });
  const tg = $('#tipGo'); if (tg) tg.onclick = openInstall;
  const tx = $('#tipX'); if (tx) tx.onclick = () => { store.set('gp_tip', true); $('#tipCard').parentElement.remove(); };
  // sabitlenmiş duyuru (varsa)
  if (S.info && S.info.board_on) api('/api/board').then(b => {
    const pin = (b.posts || []).find(p => p.pinned), el = $('#homeNote'); if (!pin || !el) return;
    el.innerHTML = `<div class="sh"><h2>Duyuru</h2><a href="#/pano">Pano</a></div><a class="note" href="#/pano">${icon('pin')}<div><b>${esc(pin.name)}${pin.laptop && pin.name !== 'Laptop' ? ' · Laptop' : ''}</b><p>${esc(pin.text)}</p><small>${ago(pin.time)}</small></div></a>`;
  }).catch(() => {});
  if (isLocal) every(8000, async () => { const before = connectURL(); await refreshInfo(); if (connectURL() !== before && route().head === '' && !S.q) render(); });
}

// ---------- Filmler / Diziler ----------
function mediaTabs(cur){ return `<div class="seg-c" role="tablist"><a href="#/filmler" class="${cur === 'f' ? 'on' : ''}" role="tab">Filmler</a><a href="#/diziler" class="${cur === 'd' ? 'on' : ''}" role="tab">Diziler</a></div>`; }
function renderFilms(){
  const L = S.lib.films;
  if (!L.length){ view.innerHTML = pageHead('film', 'Filmler') + emptyBox('film', 'Henüz film yok', folderHint(D('films'), 'Esaretin Bedeli (1994).mp4')); return; }
  const sort = store.get('gp_fsort', 'az'), flt = store.get('gp_ffilter', 'all');
  const st = f => { const p = prog(f.path); return p && p.done ? 'done' : p && p.t > 15 ? 'cont' : 'new'; };
  const list = [...L].filter(f => flt === 'all' || (flt === 'new' ? st(f) === 'new' : st(f) === 'cont'))
    .sort(sort === 'new' ? (a, b) => b.mtime - a.mtime : sort === 'year' ? (a, b) => (b.year || 0) - (a.year || 0) : () => 0);
  const nCont = L.filter(f => st(f) === 'cont').length, nNew = L.filter(f => st(f) === 'new').length;
  view.innerHTML = pageHead('film', 'Filmler', `${L.length} film`, null, mediaTabs('f')) +
    `<div class="chip-row" style="margin:-4px calc(-1 * var(--gut)) 12px" role="radiogroup" aria-label="Süz">${[['all', 'Tümü', L.length], ['new', 'İzlenmedi', nNew], ['cont', 'Devam eden', nCont]].map(([k, l, n]) => `<button type="button" class="cp ${flt === k ? 'on' : ''}" role="radio" aria-checked="${flt === k}" data-flt="${k}">${l}<span class="cnt" style="color:inherit;opacity:.7">${n}</span></button>`).join('')}</div>` +
    `<div class="seg-c wide" style="margin-bottom:20px;max-width:420px" role="radiogroup" aria-label="Sırala">${[['az', 'A–Z'], ['new', 'Yeni eklenen'], ['year', 'Yıl']].map(([k, l]) => `<button type="button" class="${sort === k ? 'on' : ''}" data-sort="${k}">${l}</button>`).join('')}</div>
    <div class="grid" id="fgrid"></div>${list.length ? '' : emptyBox(flt === 'cont' ? 'play' : 'check', flt === 'cont' ? 'Yarıda kalan film yok' : 'Hepsini izlemişsin', flt === 'cont' ? 'İzlemeye başlayıp bıraktığın filmler burada görünür.' : 'İzlenmemiş film kalmadı.')}`;
  chunked($('#fgrid'), list, filmCard);
  $$('[data-flt]').forEach(b => b.onclick = () => { store.set('gp_ffilter', b.dataset.flt); renderFilms(); });
  $$('[data-sort]').forEach(b => b.onclick = () => { store.set('gp_fsort', b.dataset.sort); renderFilms(); });
}
function renderShows(){
  const L = S.lib.series;
  if (!L.length){ view.innerHTML = pageHead('tv', 'Diziler', '', null, mediaTabs('d')) + emptyBox('tv', 'Henüz dizi yok', folderHint(D('series'), 'Dizi Adı/Season 01/Dizi Adı S01E01.mp4')); return; }
  view.innerHTML = pageHead('tv', 'Diziler', `${L.length} dizi`, null, mediaTabs('d')) + `<div class="grid" id="sgrid"></div>`;
  chunked($('#sgrid'), L, showCard);
}
function renderShow(name){
  const s = S.lib.series.find(x => x.name === name);
  if (!s){ view.innerHTML = emptyBox('tv', 'Dizi bulunamadı', 'Silinmiş ya da taşınmış olabilir.', '<a class="btn" href="#/diziler">Dizilere dön</a>'); return; }
  setTitle(s.name);
  const A = progAll();
  const nextEp = s.episodes.find(e => !(A[e.path]||{}).done) || s.episodes[0];
  const started = s.episodes.some(e => A[e.path]);
  const seasons = new Map();
  s.episodes.forEach(e => { const k = e.season || 0; if (!seasons.has(k)) seasons.set(k, []); seasons.get(k).push(e); });
  let cur = S.season[name]; if (!seasons.has(cur)) cur = nextEp.season || 0; if (!seasons.has(cur)) cur = [...seasons.keys()][0];
  const bg = s.poster ? `<div class="dhero-bg" style="background-image:${esc(cssUrl(thumbURL(s.poster)))}"></div>` : `<div class="dhero-bg ph" style="background:hsl(${hue(s.name)} 40% 24%)"></div>`;
  const epHTML = () => (seasons.get(cur) || []).map(e => {
    const p = A[e.path], pct = p && p.d && !p.done ? Math.min(100, 100 * p.t / p.d) : 0;
    return `<a class="ep" href="#/izle/dizi/${encodeURIComponent(e.path)}"><span class="no">${esc(epLabel(e) || '•')}</span>
      <div class="et"><b>${esc(epName(e))}</b><span>${esc([e.ext.toUpperCase(), fmtSize(e.size), e.subs && e.subs.length ? 'Altyazılı' : ''].filter(Boolean).join(' · '))}</span></div>
      <span class="st">${p && p.done ? icon('check') : (pct > 1 ? `<span class="st pl">${icon('play')}</span>` : '')}</span>${pct > 1 ? `<div class="mini"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}</a>`;
  }).join('');
  view.innerHTML = `<div class="dhero">${bg}<div class="dhero-in"><div class="pc-poster">${posterHTML(s.poster, s.name, true)}</div><div style="min-width:0">
      <h1>${esc(s.name)}</h1><p class="sub">${s.episodes.length} bölüm${seasons.size > 1 ? ` · ${seasons.size} sezon` : ''}</p>
      <div class="actions"><a class="btn" href="#/izle/dizi/${encodeURIComponent(nextEp.path)}">${icon('play')} ${started ? 'Devam et' : 'Başla'} · ${esc(epLabel(nextEp) || epName(nextEp))}</a></div></div></div></div>
    ${seasons.size > 1 ? `<div class="chip-row" style="margin-top:18px" id="seasons">${[...seasons.keys()].map(k => `<button class="cp ${k === cur ? 'on' : ''}" data-s="${k}">${k ? 'Sezon ' + k : 'Bölümler'}</button>`).join('')}</div>` : ''}
    <div class="sh"><h2>${seasons.size > 1 ? (cur ? 'Sezon ' + cur : 'Bölümler') : 'Bölümler'}</h2><span class="cnt">${(seasons.get(cur) || []).length} bölüm</span></div>
    <div class="eps" id="eps">${epHTML()}</div>`;
  $$('[data-s]').forEach(b => b.onclick = () => { S.season[name] = +b.dataset.s; renderShow(name); });
}

// ---------- Oynatıcı ----------
function vlcLink(item, title){
  const full = location.origin + fileURL(item.path);
  if (isIOS) return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(full)}`;
  let s = `intent://${location.host}${fileURL(item.path)}#Intent;scheme=http;type=video/*;package=org.videolan.vlc;S.title=${encodeURIComponent(title)}`;
  if (item.subs && item.subs.length) s += `;S.subtitles_location=${encodeURIComponent(location.origin + fileURL(item.subs[0].path))}`;
  return s + ';end';
}
function renderPlayer(arg){
  const kind = arg.split('/')[0]; const path = arg.slice(kind.length + 1);
  const hit = S.byPath.get(path);
  if (!hit){ view.innerHTML = emptyBox('film', 'Dosya bulunamadı', 'Silinmiş, taşınmış ya da dönüştürülmüş olabilir.', '<a class="btn" href="#/">Ana sayfa</a>'); return; }
  const it = hit.item, show = hit.show;
  const title = show ? show.name : it.title;
  setTitle(title);
  const sub = show ? [epLabel(it), epName(it)].filter(Boolean).join(' · ') : [it.year, it.ext.toUpperCase(), fmtSize(it.size)].filter(Boolean).join(' · ');
  const next = show ? show.episodes[hit.idx + 1] : null;
  const prev = show ? show.episodes[hit.idx - 1] : null;
  const href = e => `#/izle/dizi/${encodeURIComponent(e.path)}`;
  const subLang = l => { l = String(l||'').toLowerCase(); if (/^(tr|tur|altyaz)/.test(l) || l.includes(/*nt*/'türk') || l.includes('turk')) return 'tr'; if (/^(en|eng)/.test(l) || l.includes('english') || l.includes('ingiliz')) return 'en'; return 'und'; };
  const tracks = (it.subs||[]).map((s, i) => `<track kind="subtitles" src="/vtt/${enc(s.path)}" srclang="${subLang(s.label)}" label="${esc(s.label)}"${i === 0 ? ' default' : ''}>`).join('');
  const risky = !['mp4','m4v','webm'].includes(it.ext);
  const vlcBtn = (isAndroid || isIOS) ? `<a class="btn vlc" href="${esc(vlcLink(it, title))}">${icon('vlc')} VLC'de aç</a>` : '';
  const canPip = !!(document.pictureInPictureEnabled);
  const rate = store.get('gp_rate', 1);
  const seasonEps = show ? show.episodes.filter(e => (e.season || 0) === (it.season || 0)) : [];
  const A = progAll();
  view.innerHTML = `<div class="watch"><div class="wmain" style="display:grid;gap:16px">
      <div class="stage"><video id="vid" controls playsinline preload="metadata" src="${fileURL(it.path)}">${tracks}</video></div>
      <div class="tools-row">
        <button class="tb" id="tRew" aria-label="10 saniye geri">${icon('rew')}<span>10 sn</span></button>
        <button class="tb" id="tFwd" aria-label="10 saniye ileri">${icon('fwd')}<span>10 sn</span></button>
        <button class="tb" id="tRate" aria-label="Oynatma hızı">${icon('speed')}<span id="tRateL">${rate}×</span></button>
        ${canPip ? `<button class="tb" id="tPip" aria-label="Küçük pencere">${icon('pip')}</button>` : ''}
        ${vlcBtn.replace('class="btn vlc"', 'class="btn vlc sm"')}
        <button class="tb" id="tDone" aria-pressed="${!!(prog(it.path) || {}).done}">${icon('check')}<span id="tDoneL">${(prog(it.path) || {}).done ? 'İzlendi' : 'İzlendi say'}</span></button>
        <button class="tb" id="tParty">${icon('popcorn')}<span id="tPartyL">Film gecesi başlat</span></button>
        <a class="tb" href="${fileURL(it.path)}?dl=1">${icon('download')}<span>İndir</span></a>
        <button class="tb" data-aksend="${esc(it.path)}" data-akname="${esc(it.path.split('/').pop())}" data-aksize="${it.size || 0}" aria-label="Aktar ile başka cihaza gönder">${icon('send')}<span>Gönder</span></button>
      </div>
      <div id="partyBar" class="eg-pbar" hidden></div>
      <div id="vmsg" class="vmsg" hidden></div>
      <div id="resume" class="resume" hidden></div>
      <div class="wt"><h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p></div>
      ${(prev || next) ? `<div style="display:grid;gap:10px">${next ? `<a class="nextup" href="${href(next)}"><div><div class="k">Sıradaki bölüm</div><b>${esc([epLabel(next), epName(next)].filter(Boolean).join(' · '))}</b></div><span style="margin-left:auto;color:var(--tint)">${icon('next')}</span></a>` : ''}${prev ? `<a class="nextup" href="${href(prev)}"><div><div class="k">Önceki bölüm</div><b>${esc([epLabel(prev), epName(prev)].filter(Boolean).join(' · '))}</b></div><span style="margin-left:auto;color:var(--label-3)">${icon('prev')}</span></a>` : ''}</div>` : ''}
      ${it.subs && it.subs.length ? `<p class="hint">${icon('cc')}<span>${it.subs.length} altyazı: ${it.subs.map(s => esc(s.label)).join(', ')}. Oynatıcının menüsünden açıp kapatabilirsin.</span></p>` : ''}
      ${risky ? `<p class="hint">${icon('vlc')}<span>${it.ext.toUpperCase()} dosyalarında bazen tarayıcıda ses ya da görüntü çıkmaz. ${vlcBtn ? "Öyle olursa <b>VLC'de aç</b> düğmesini kullan." : ''}${isLocal ? ' Kalıcı çözüm: <a href="#/donustur" style="color:var(--gold2)">Dönüştür</a>.' : ''}</span></p>` : ''}
    </div>
    ${seasonEps.length > 1 ? `<div class="wside"><div class="sh" style="margin-top:0"><h2>${it.season ? 'Sezon ' + it.season : 'Bölümler'}</h2></div><div class="eps">${seasonEps.map(e => { const p = A[e.path]; return `<a class="ep" href="${href(e)}" ${e.path === it.path ? 'aria-current="true"' : ''}><span class="no">${esc(epLabel(e) || '•')}</span><div class="et"><b>${esc(epName(e))}</b></div><span class="st">${p && p.done ? icon('check') : ''}</span></a>`; }).join('')}</div></div>` : ''}</div>`;
  const vid = $('#vid');
  try{ $('#audio').pause(); }catch(e){}
  vid.playbackRate = rate;
  const save = () => {
    if (!vid.duration || !isFinite(vid.duration) || vid.currentTime < 1) return;
    progSet(it.path, {t: vid.currentTime, d: vid.duration, done: vid.currentTime > vid.duration * 0.93});
  };
  S.saveCur = save;
  let last = 0;
  vid.addEventListener('timeupdate', () => { const n = Date.now(); if (n - last > 4000){ last = n; save(); } });
  vid.addEventListener('pause', save);
  vid.addEventListener('ratechange', () => { store.set('gp_rate', vid.playbackRate); const l = $('#tRateL'); if (l) l.textContent = vid.playbackRate + '×'; });
  vid.addEventListener('loadedmetadata', () => {
    const p = prog(it.path);
    if (p && !p.done && p.t > 15 && p.t < vid.duration - 20){
      vid.currentTime = p.t;
      const r = $('#resume'); r.hidden = false;
      r.innerHTML = `${icon('play')} <span>${fmtTime(p.t)}'den devam ediliyor</span> <button type="button" id="fromStart">Baştan başla</button>`;
      $('#fromStart').onclick = () => { vid.currentTime = 0; r.hidden = true; vid.play().catch(() => {}); };
    }
    if (vid.videoWidth === 0 && vid.duration) showVmsg('Görüntü bu tarayıcıda çözülemiyor (büyük ihtimalle HEVC/x265). Ses gelse bile görüntü gelmeyebilir.');
    if (S.autoplay){ S.autoplay = false; vid.play().catch(() => {}); }
  });
  vid.addEventListener('error', () => showVmsg('Bu dosya tarayıcıda oynatılamıyor.'));
  vid.addEventListener('ended', () => {
    progSet(it.path, {t: vid.duration, d: vid.duration, done: true});
    if (next){ toast('Sıradaki bölüm açılıyor…', 1800, 'next'); S.autoplay = true; setTimeout(() => { if (location.hash.indexOf(encodeURIComponent(it.path)) >= 0) location.hash = href(next); }, 1500); }
  });
  function showVmsg(msg){
    const m = $('#vmsg'); m.hidden = false;
    m.innerHTML = `<b>${msg}</b>${vlcBtn ? `Telefonunda VLC varsa oradan sorunsuz oynar: <div class="actions" style="margin:12px 0 0">${vlcBtn}</div>` : "Dosyayı VLC ile açmayı dene."}${isLocal ? '<br>Kalıcı çözüm için <a class="lnk" href="#/donustur">Dönüştür</a> sayfasını kullan.' : ''}`;
  }
  const seek = d => { if (isFinite(vid.duration)) vid.currentTime = Math.max(0, Math.min(vid.duration, vid.currentTime + d)); };
  $('#tRew').onclick = () => seek(-10); $('#tFwd').onclick = () => seek(10);
  $('#tDone').onclick = () => {
    const on = !(prog(it.path) || {}).done, d = vid.duration || (prog(it.path) || {}).d || 0;
    progSet(it.path, on ? {done: true, t: d, d} : {done: false, t: 0});
    $('#tDone').setAttribute('aria-pressed', on); $('#tDoneL').textContent = on ? 'İzlendi' : 'İzlendi say';
    toast(on ? 'İzlendi olarak işaretlendi' : 'İzlenmedi olarak işaretlendi', 1800, 'check');
  };
  $('#tRate').onclick = () => { const r = [1, 1.25, 1.5, 2, .75]; vid.playbackRate = r[(r.indexOf(vid.playbackRate) + 1) % r.length] || 1; };
  const pip = $('#tPip'); if (pip) pip.onclick = async () => { try{ if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await vid.requestPictureInPicture(); }catch(e){ toast('Küçük pencere açılamadı'); } };
  // klavye kısayolları (laptop): boşluk/K oynat-durdur, ←/→ ±10 sn (J/L), F tam ekran, M sessiz
  const onKey = e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k'){ e.preventDefault(); vid.paused ? vid.play().catch(() => {}) : vid.pause(); }
    else if (k === 'arrowleft' || k === 'j'){ e.preventDefault(); seek(-10); }
    else if (k === 'arrowright' || k === 'l'){ e.preventDefault(); seek(10); }
    else if (k === 'f'){ if (document.fullscreenElement) document.exitFullscreen(); else if (vid.requestFullscreen) vid.requestFullscreen(); else if (vid.webkitEnterFullscreen) vid.webkitEnterFullscreen(); }
    else if (k === 'm'){ vid.muted = !vid.muted; }
  };
  document.addEventListener('keydown', onKey);
  S.ios.push({disconnect: () => document.removeEventListener('keydown', onKey)});
  egPartyBind(vid, it, kind, title);
}
