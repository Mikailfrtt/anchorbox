// ---------- Müzik: çalar durumu ----------
const AP = { queue: [], order: [], pos: -1, album: '', cover: '', shuffle: false, repeat: store.get('gp_repeat', 'off') };
const audio = $('#audio');
const curTrack = () => AP.queue[AP.order[AP.pos]];
function shuffleFrom(start){
  const idx = AP.queue.map((_, k) => k).filter(k => k !== start);
  for (let i = idx.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  AP.order = [start, ...idx]; AP.pos = 0;
}
function playQueue(q, i, album, cover, shuffle){
  AP.queue = q.map(t => Object.assign({}, t, {album: t.album || album, cover: t.cover || cover}));
  AP.album = album; AP.cover = cover || ''; AP.shuffle = !!shuffle;
  if (AP.shuffle) shuffleFrom(i); else { AP.order = AP.queue.map((_, k) => k); AP.pos = i; }
  loadTrack();
}
function loadTrack(){
  const t = curTrack(); if (!t) return;
  audio.src = fileURL(t.path);
  const sp = store.get('gp_apos', {})[t.path];
  if (sp && sp > 30) audio.addEventListener('loadedmetadata', function f(){ audio.removeEventListener('loadedmetadata', f); if (audio.duration > 900 && sp < audio.duration - 30){ audio.currentTime = sp; toast(`${fmtTime(sp)}'den devam ediliyor`, 2200, 'play'); } });
  audio.play().catch(() => {});
  $('#mini').hidden = false; document.body.classList.add('hasmini');
  updateMini(); updateNP(); markPlaying(); setMedia(t);
}
function stepTrack(d, auto){
  if (!AP.queue.length) return;
  if (auto && AP.repeat === 'one'){ audio.currentTime = 0; audio.play().catch(() => {}); return; }
  if (!auto && d < 0 && audio.currentTime > 3){ audio.currentTime = 0; return; }
  let n = AP.pos + d;
  if (n >= AP.queue.length){ if (AP.repeat === 'all' || !auto){ n = 0; } else { audio.pause(); return; } }
  if (n < 0) n = AP.queue.length - 1;
  AP.pos = n; loadTrack();
}
function togglePlay(){ if (!audio.src) return; audio.paused ? audio.play().catch(() => {}) : audio.pause(); }
function stopPlayer(){
  audio.pause(); audio.removeAttribute('src'); audio.load(); AP.queue = []; AP.order = []; AP.pos = -1;
  $('#mini').hidden = true; document.body.classList.remove('hasmini'); closeNP(true); markPlaying();
  try{ if ('mediaSession' in navigator) navigator.mediaSession.metadata = null; }catch(e){}
  appMedia(true);
}
function toggleShuffle(){
  AP.shuffle = !AP.shuffle; const cur = AP.order[AP.pos];
  if (AP.shuffle) shuffleFrom(cur); else { AP.order = AP.queue.map((_, k) => k); AP.pos = cur; }
  updateNP();
}
function cycleRepeat(){ AP.repeat = AP.repeat === 'off' ? 'all' : AP.repeat === 'all' ? 'one' : 'off'; store.set('gp_repeat', AP.repeat); updateNP(); }

// ---------- Mini çalar ----------
$('#miniPlay').innerHTML = icon('play'); $('#miniNext').innerHTML = icon('next');
$('#miniPlay').onclick = togglePlay; $('#miniNext').onclick = () => stepTrack(1);
$('#miniOpen').onclick = openNP;
function coverHTML(src, title){ return posterHTML(src, title); }
function updateMini(){
  const t = curTrack(); if (!t) return;
  $('#miniTitle').textContent = t.title; $('#miniAlbum').textContent = `${t.album || ''} · ${AP.pos + 1}/${AP.queue.length}`;
  $('#miniCover').innerHTML = coverHTML(t.cover, t.album || t.title);
  $('#miniPlay').innerHTML = icon(audio.paused ? 'play' : 'pause');
}
function markPlaying(){
  const t = curTrack();
  $$('.trk').forEach(b => { const on = !!t && b.dataset.p === t.path; b.classList.toggle('on', on); b.classList.toggle('paused', on && audio.paused); });
}
function setMedia(t){
  try{
    if (!('mediaSession' in navigator)) return;
    const art = t.cover ? [{src: location.origin + thumbURL(t.cover, true), sizes: '512x512', type: 'image/jpeg'}] : [];
    navigator.mediaSession.metadata = new MediaMetadata({title: t.title, album: t.album || AP.album, artist: 'Anchorbox', artwork: art});
  }catch(e){}
}
try{
  if ('mediaSession' in navigator){
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => audio.play().catch(() => {})); ms.setActionHandler('pause', () => audio.pause());
    ms.setActionHandler('previoustrack', () => stepTrack(-1)); ms.setActionHandler('nexttrack', () => stepTrack(1));
    ms.setActionHandler('seekto', d => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
    ms.setActionHandler('seekbackward', () => { audio.currentTime = Math.max(0, audio.currentTime - 10); });
    ms.setActionHandler('seekforward', () => { audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + 10); });
  }
}catch(e){}
audio.addEventListener('play', () => { updateMini(); updateNP(); markPlaying(); appMedia(); });
audio.addEventListener('pause', () => { updateMini(); updateNP(); markPlaying(); appMedia(); });
// Android uygulaması (1.1+): müzik çalarken arka planda kesilmez; bildirim ve kilit ekranından denetlenir
function appMedia(stop){
  try{ if (!window.GPApp || typeof GPApp.media !== 'function') return; const t = stop ? null : curTrack();
    GPApp.media(!!t && !audio.paused, t ? trackName(t.title) : '', t ? (t.album || '') : ''); }catch(e){}
}
window.GPMedia = c => {
  if (c === 'play') audio.play().catch(() => {}); else if (c === 'pause') audio.pause();
  else if (c === 'next') stepTrack(1); else if (c === 'prev') stepTrack(-1); else if (c === 'stop') stopPlayer();
};
audio.addEventListener('ended', () => stepTrack(1, true));
audio.addEventListener('error', () => { if (audio.getAttribute('src')){ toast('Bu parça çalınamadı, sıradakine geçiliyor', 2200, 'alert'); setTimeout(() => stepTrack(1, true), 600); } });
audio.addEventListener('loadedmetadata', updateProgress);
let pgT = 0;
audio.addEventListener('timeupdate', () => { if (pgT) return; pgT = setTimeout(() => { pgT = 0; updateProgress(); }, 250); });
function setRange(el, v, max){ el.max = max; el.value = v; el.style.setProperty('--p', (max ? 100 * v / max : 0) + '%'); }
let aposT = 0;
function updateProgress(){
  const d = audio.duration, c = audio.currentTime || 0;
  // 15 dakikadan uzun parçalarda (sesli kitap, podcast) kaldığın yer saklanır
  if (d > 900 && Date.now() - aposT > 5000){ aposT = Date.now(); const t = curTrack(); if (t){ const A = store.get('gp_apos', {}); if (c > d - 30) delete A[t.path]; else A[t.path] = Math.floor(c); const ks = Object.keys(A); if (ks.length > 200) delete A[ks[0]]; store.set('gp_apos', A); } }
  $('#miniBar').style.width = (d && isFinite(d) ? 100 * c / d : 0) + '%';
  const s = $('#npSeek'); if (s && !s._drag){ setRange(s, c, isFinite(d) ? d : 0); $('#npCur').textContent = fmtTime(c); $('#npDur').textContent = isFinite(d) ? fmtTime(d) : '0:00'; }
  try{ if ('mediaSession' in navigator && isFinite(d) && d > 0) navigator.mediaSession.setPositionState({duration: d, playbackRate: audio.playbackRate || 1, position: Math.min(c, d)}); }catch(e){}
}

// ---------- Tam ekran "Şimdi çalıyor" ----------
function openNP(){
  const t = curTrack(); if (!t) return;
  const np = $('#np'); np.classList.remove('closing'); np.hidden = false; document.body.classList.add('noscroll');
  np.innerHTML = `<div class="np-bg" id="npBg"></div><div class="np-in">
    <div class="np-head"><button class="ibtn" id="npClose" aria-label="Küçült">${icon('down')}</button><span>Şimdi çalıyor</span><button class="ibtn" id="npStop" aria-label="Durdur ve kapat">${icon('x')}</button></div>
    <div class="np-art" id="npArt"><div class="pc-poster sq" id="npCover"></div></div>
    <div class="np-q" id="npQ" hidden></div>
    <div class="np-info"><h2 id="npTitle"></h2><p id="npAlbum"></p></div>
    <div class="np-seek"><input type="range" id="npSeek" min="0" max="0" step="0.1" value="0" aria-label="Parça konumu"><div class="np-times"><span id="npCur">0:00</span><span id="npDur">0:00</span></div></div>
    <div class="np-ctl"><button class="ibtn" id="npShuf" aria-label="Karıştır">${icon('shuffle')}</button><button class="ibtn" id="npPrev" aria-label="Önceki">${icon('prev')}</button>
      <button class="ibtn play" id="npPlay" aria-label="Oynat / durdur"></button><button class="ibtn" id="npNext" aria-label="Sonraki">${icon('next')}</button><button class="ibtn" id="npRep" aria-label="Tekrar"></button></div>
    <div class="np-foot"><button class="cp" id="npQBtn">${icon('list')} Çalma sırası</button></div></div>`;
  $('#npClose').onclick = () => closeNP(); $('#npStop').onclick = stopPlayer;
  $('#npPlay').onclick = togglePlay; $('#npPrev').onclick = () => stepTrack(-1); $('#npNext').onclick = () => stepTrack(1);
  $('#npShuf').onclick = toggleShuffle; $('#npRep').onclick = cycleRepeat;
  $('#npQBtn').onclick = () => {
    const q = $('#npQ'); q.hidden = !q.hidden; np.classList.toggle('q-open', !q.hidden);
    $('#npQBtn').classList.toggle('on', !q.hidden);
    if (!q.hidden){ drawQueue(); const on = $('.trk.on', q); if (on) on.scrollIntoView({block: 'center'}); }
  };
  const sk = $('#npSeek');
  sk.addEventListener('input', () => { sk._drag = true; sk.style.setProperty('--p', (100 * sk.value / (sk.max || 1)) + '%'); $('#npCur').textContent = fmtTime(sk.value); });
  sk.addEventListener('change', () => { audio.currentTime = +sk.value; sk._drag = false; });
  updateNP(true); updateProgress();
}
function closeNP(instant){
  const np = $('#np'); if (np.hidden) return;
  const fin = () => { np.hidden = true; np.innerHTML = ''; np.classList.remove('closing'); if ($('#sheet').hidden && $('#dlg').hidden) document.body.classList.remove('noscroll'); };
  if (instant) fin(); else { np.classList.add('closing'); setTimeout(fin, 280); }
}
function drawQueue(){
  const q = $('#npQ'); if (!q || q.hidden) return;
  q.innerHTML = `<div class="tracks">${AP.order.map((qi, pos) => { const t = AP.queue[qi];
    return `<button class="trk ${pos === AP.pos ? 'on' : ''}" data-pos="${pos}" data-p="${esc(t.path)}"><span class="tn"><span class="tn-n">${pos + 1}</span><span class="eq"><i></i><i></i><i></i></span></span><span class="tt"><b>${esc(trackName(t.title))}</b><span>${esc(t.album || '')}</span></span></button>`; }).join('')}</div>`;
  $$('.trk', q).forEach(b => b.onclick = () => { AP.pos = +b.dataset.pos; loadTrack(); });
}
function updateNP(first){
  const np = $('#np'); if (np.hidden) return;
  const t = curTrack(); if (!t) return;
  np.classList.toggle('paused', audio.paused);
  $('#npTitle').textContent = trackName(t.title); $('#npAlbum').textContent = `${t.album || ''} · ${AP.pos + 1}/${AP.queue.length}`;
  const cv = $('#npCover');
  if (cv.dataset.p !== (t.cover || '')){ cv.dataset.p = t.cover || ''; cv.innerHTML = coverHTML(t.cover, t.album || t.title); $('#npBg').style.backgroundImage = t.cover ? cssUrl(thumbURL(t.cover)) : 'none'; $('#npBg').style.backgroundColor = t.cover ? '' : `hsl(${hue(t.album || t.title)} 40% 22%)`; }
  $('#npPlay').innerHTML = icon(audio.paused ? 'play' : 'pause');
  $('#npShuf').classList.toggle('on', AP.shuffle);
  $('#npRep').innerHTML = icon(AP.repeat === 'one' ? 'repeat1' : 'repeat'); $('#npRep').classList.toggle('on', AP.repeat !== 'off');
  drawQueue(); markPlaying();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#np').hidden && $('#dlg').hidden){ closeNP(); } });

// ---------- Müzik sayfaları ----------
function trackRow(t, j, extra){
  return `<button class="trk" data-j="${j}" data-p="${esc(t.path)}"><span class="tn"><span class="tn-n">${j + 1}</span><span class="eq"><i></i><i></i><i></i></span></span><span class="tt"><b>${esc(trackName(t.title))}</b>${extra ? `<span>${esc(extra)}</span>` : ''}</span><span class="fsize">${fmtSize(t.size)}</span></button>`;
}
function renderMusic(){
  const L = S.lib.music;
  if (!L.length){ view.innerHTML = pageHead('music', 'Müzik') + emptyBox('music', 'Henüz müzik yok', folderHint(D('music'), D('music') + '/' + 'Albüm Adı/01 Şarkı.mp3')); return; }
  const n = L.reduce((a, b) => a + b.tracks.length, 0), msort = store.get('gp_msort', 'az');
  const order = L.map((a, i) => ({a, i}));
  if (msort === 'new') order.sort((x, y) => (y.a.mtime || 0) - (x.a.mtime || 0)); else order.sort((x, y) => x.a.name.localeCompare(y.a.name, 'tr'));
  view.innerHTML = pageHead('music', 'Müzik', `${L.length} albüm · ${n} şarkı`, null, `<button class="btn sm gray" id="shufAll">${icon('shuffle')} Tümünü karıştır</button>`) +
    `<div class="seg-c" style="margin-bottom:20px" role="radiogroup" aria-label="Sırala">${[['az', 'A–Z'], ['new', 'Yeni eklenen']].map(([k, l]) => `<button type="button" class="${msort === k ? 'on' : ''}" data-msort="${k}">${l}</button>`).join('')}</div>
    <div class="albums">${order.map(({a, i}) => `<a class="pc" href="#/album/${i}"><div class="pc-poster sq">${posterHTML(a.cover, a.name)}<div class="pc-play"><span>${icon('play')}</span></div></div>
      <div class="pc-t">${esc(a.name)}</div><div class="pc-s">${a.tracks.length} şarkı</div></a>`).join('')}</div>`;
  $$('[data-msort]').forEach(b => b.onclick = () => { store.set('gp_msort', b.dataset.msort); renderMusic(); });
  $('#shufAll').onclick = () => {
    const all = []; L.forEach(a => a.tracks.forEach(t => all.push(Object.assign({}, t, {album: a.name, cover: a.cover}))));
    playQueue(all, Math.floor(Math.random() * all.length), 'Tüm müzik', '', true);
  };
}
function renderAlbum(i){
  const a = S.lib.music[i];
  if (!a){ view.innerHTML = emptyBox('music', 'Albüm bulunamadı', 'Silinmiş ya da taşınmış olabilir.', '<a class="btn" href="#/muzik">Müziğe dön</a>'); return; }
  setTitle(a.name);
  view.innerHTML = `<div class="ahero"><div class="pc-poster sq">${posterHTML(a.cover, a.name, true)}</div><div style="min-width:0;width:100%"><h1>${esc(a.name)}</h1><p class="sub">${a.tracks.length} şarkı · ${fmtSize(a.tracks.reduce((x, t) => x + (t.size || 0), 0))}</p>
      <div class="actions"><button class="btn" id="playAll">${icon('play')} Çal</button><button class="btn ghost" id="shuffle">${icon('shuffle')} Karışık</button></div></div></div>
    <div class="tracks">${a.tracks.map((t, j) => trackRow(t, j)).join('')}</div>`;
  $$('.trk').forEach(b => b.onclick = () => playQueue(a.tracks, +b.dataset.j, a.name, a.cover));
  $('#playAll').onclick = () => playQueue(a.tracks, 0, a.name, a.cover);
  $('#shuffle').onclick = () => playQueue(a.tracks, Math.floor(Math.random() * a.tracks.length), a.name, a.cover, true);
  markPlaying();
}
