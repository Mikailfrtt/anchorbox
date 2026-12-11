// ---------- Fotoğraflar ----------
function renderPhotos(){
  const L = S.lib.photos;
  if (!L.length){ view.innerHTML = pageHead('camera', 'Fotoğraflar') + emptyBox('camera', 'Henüz fotoğraf yok', folderHint(D('photos'), D('photos') + '/Rotterdam 2026/DSCF0001.JPG') + (S.info.uploads_on ? '<br><br>Telefonundan da <a href="#/yukle" style="color:var(--gold2)">Yükle</a> sekmesiyle ekleyebilirsin.' : '')); return; }
  const total = L.reduce((a, b) => a + b.photos.length, 0);
  view.innerHTML = pageHead('camera', 'Fotoğraflar', `${L.length} albüm · ${total} fotoğraf`) +
    `<div class="albums">${L.map((a, i) => `<a class="pc" href="#/foto/${i}"><div class="pc-poster sq"><div class="ph" style="--h:${hue(a.name)}"><span>${esc(a.name)}</span></div><img class="im" loading="lazy" decoding="async" alt="" src="${thumbURL(a.photos[0].path)}"></div>
      <div class="pc-t">${esc(a.name)}</div><div class="pc-s">${a.photos.length} fotoğraf</div></a>`).join('')}</div>`;
}
function renderPhotoAlbum(i){
  const a = S.lib.photos[i];
  if (!a){ view.innerHTML = emptyBox('camera', 'Albüm bulunamadı', 'Silinmiş ya da taşınmış olabilir.', '<a class="btn" href="#/fotograflar">Fotoğraflara dön</a>'); return; }
  setTitle(a.name);
  const mk = p => p.mtime ? new Date(p.mtime * 1000).toLocaleDateString('tr-TR', {month: 'long', year: 'numeric'}) : '';
  const months = new Set(a.photos.map(mk));
  const list = months.size > 1 ? [...a.photos].sort((x, y) => (x.mtime || 0) - (y.mtime || 0)) : a.photos;
  view.innerHTML = pageHead('camera', esc(a.name), `${a.photos.length} fotoğraf`) + `<div class="pgrid" id="pgrid"></div>`;
  const pg = $('#pgrid');
  let last = null;
  chunked(pg, list.map((p, j) => ({p, j})), ({p, j}) => {
    const m = months.size > 1 ? mk(p) : null, head = m !== null && m !== last ? `<h3 class="pmonth">${esc(m || 'Tarihsiz')}</h3>` : '';
    last = m;
    return head + `<button data-j="${j}" title="${esc(p.name)}" aria-label="${esc(p.name)}"><img class="im" loading="lazy" decoding="async" alt="" src="${thumbURL(p.path)}"></button>`;
  }, 150);
  pg.onclick = e => { const b = e.target.closest('button[data-j]'); if (b) openLB(list, +b.dataset.j, a.name); };
}

// ---------- Görüntüleyici: yakınlaştırma, kaydırma, sürükleyip kapatma ----------
const LB = { list: [], i: 0, name: '', sc: 1, tx: 0, ty: 0 };
const lbEl = $('#lb'), lbImg = $('#lbImg'), lbStage = $('#lbStage');
$('#lbClose').innerHTML = icon('x'); $('#lbDl').innerHTML = icon('download');
$('#lbPrev').innerHTML = icon('left'); $('#lbNext').innerHTML = icon('right'); $('#lbPlay').innerHTML = icon('play');
// Slayt gösterisi: 4 sn'de bir sonraki fotoğraf; elle gezinince, yakınlaşınca ya da kapanınca durur
function lbSlide(on){
  clearInterval(LB.show); LB.show = 0;
  if (on){ LB.show = setInterval(() => { if (LB.sc === 1 && !stepLB(1)) lbSlide(false); }, 4000); }
  const b = $('#lbPlay'); b.innerHTML = icon(on ? 'pause' : 'play'); b.setAttribute('aria-label', on ? 'Slayt gösterisini durdur' : 'Slayt gösterisi');
}
$('#lbPlay').onclick = () => lbSlide(!LB.show);
const lbBox = () => ({w: lbEl.clientWidth || innerWidth, h: lbEl.clientHeight || innerHeight});
function lbApply(anim){
  lbImg.classList.toggle('anim', !!anim);
  lbImg.style.setProperty('--sc', LB.sc); lbImg.style.setProperty('--tx', LB.tx + 'px'); lbImg.style.setProperty('--ty', LB.ty + 'px');
}
function lbClamp(){
  const {w, h} = lbBox(), ar = (lbImg.naturalWidth || 3) / (lbImg.naturalHeight || 2);
  const dw = w / h > ar ? h * ar : w, dh = w / h > ar ? h : w / ar;
  const mx = Math.max(0, (dw * LB.sc - w) / 2), my = Math.max(0, (dh * LB.sc - h) / 2);
  LB.tx = Math.max(-mx, Math.min(mx, LB.tx)); LB.ty = Math.max(-my, Math.min(my, LB.ty));
}
function openLB(list, i, name){ LB.list = list; LB.i = i; LB.name = name; lbEl.hidden = false; lbEl.style.background = ''; document.body.classList.add('noscroll'); lbShow(); }
function lbShow(){
  const p = LB.list[LB.i]; if (!p) return;
  LB.sc = 1; LB.tx = 0; LB.ty = 0; lbApply(false);
  lbImg.style.animation = 'none'; void lbImg.offsetWidth; lbImg.style.animation = 'fade .22s both';
  lbImg.src = thumbURL(p.path);              // önce gridden önbellekte olan küçük hali: anında görünür
  const big = new Image(); big.onload = () => { if (LB.list[LB.i] === p) lbImg.src = big.src; }; big.src = thumbURL(p.path, true);
  $('#lbInfo').textContent = `${LB.i + 1} / ${LB.list.length} · ${p.name}${p.size ? ' · ' + fmtSize(p.size) : ''}`;
  $('#lbDl').href = fileURL(p.path) + '?dl=1'; $('#lbDl').setAttribute('download', p.name);
  $('#lbPrev').disabled = LB.i === 0; $('#lbNext').disabled = LB.i === LB.list.length - 1;
  [LB.list[LB.i + 1], LB.list[LB.i - 1]].forEach(n => { if (n){ const im = new Image(); im.src = thumbURL(n.path, true); } });
}
function stepLB(d){ const n = LB.i + d; if (n >= 0 && n < LB.list.length){ LB.i = n; lbShow(); return true; } return false; }
function closeLB(){ lbSlide(false); lbEl.hidden = true; lbImg.removeAttribute('src'); if ($('#sheet').hidden && $('#dlg').hidden && $('#np').hidden) document.body.classList.remove('noscroll'); }
$('#lbClose').onclick = closeLB; $('#lbPrev').onclick = () => { lbSlide(false); stepLB(-1); }; $('#lbNext').onclick = () => { lbSlide(false); stepLB(1); };
document.addEventListener('keydown', e => {
  if (lbEl.hidden) return;
  if (e.key === 'ArrowRight'){ lbSlide(false); stepLB(1); } else if (e.key === 'ArrowLeft'){ lbSlide(false); stepLB(-1); } else if (e.key === 'Escape') closeLB();
  else if (e.key === ' '){ e.preventDefault(); lbSlide(!LB.show); }
  else if (e.key === '+' || e.key === '=') { LB.sc = Math.min(5, LB.sc * 1.3); lbClamp(); lbApply(true); }
  else if (e.key === '-') { LB.sc = Math.max(1, LB.sc / 1.3); if (LB.sc === 1){ LB.tx = LB.ty = 0; } lbClamp(); lbApply(true); }
});
(function(){
  const ptrs = new Map(); let g = null, lastTap = {t: 0, x: 0, y: 0};
  const dist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const mid = () => { const [a, b] = [...ptrs.values()]; return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}; };
  const begin = () => {
    const first = [...ptrs.values()][0];
    g = {sc0: LB.sc, tx0: LB.tx, ty0: LB.ty, x0: first.x, y0: first.y, t0: Date.now(), moved: 0, d0: ptrs.size > 1 ? dist() : 0, m0: ptrs.size > 1 ? mid() : null, mode: ''};
  };
  lbStage.addEventListener('pointerdown', e => {
    if (e.target.closest('button, a')) return;
    try{ lbStage.setPointerCapture(e.pointerId); }catch(err){}
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY}); begin();
  });
  lbStage.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId) || !g) return;
    ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY});
    const {w, h} = lbBox();
    if (ptrs.size >= 2){                      // iki parmak: yakınlaştır
      const m = mid(); g.moved = 99; g.mode = 'pinch';
      LB.sc = Math.max(1, Math.min(5, g.sc0 * dist() / (g.d0 || 1)));
      LB.tx = g.tx0 + (m.x - g.m0.x); LB.ty = g.ty0 + (m.y - g.m0.y); lbClamp(); lbApply(false); return;
    }
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0; g.moved = Math.max(g.moved, Math.hypot(dx, dy));
    if (LB.sc > 1.02){ g.mode = 'pan'; LB.tx = g.tx0 + dx; LB.ty = g.ty0 + dy; lbClamp(); lbApply(false); return; }
    if (!g.mode && g.moved > 8) g.mode = Math.abs(dx) > Math.abs(dy) ? 'swipe' : (dy > 0 ? 'drag' : 'none');
    if (g.mode === 'swipe'){ LB.tx = dx * .9; lbApply(false); }
    else if (g.mode === 'drag'){ LB.ty = dy; LB.sc = Math.max(.7, 1 - dy / 1200); lbApply(false); lbEl.style.background = `rgba(2,5,10,${Math.max(.2, .97 - dy / 500)})`; }
  });
  const end = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (!g) return;
    if (ptrs.size > 0){ begin(); return; }    // parmaklardan biri kalktı: kalanıyla devam
    const dx = LB.tx, dy = LB.ty, dt = Date.now() - g.t0, mode = g.mode, moved = g.moved; g = null;
    if (mode === 'swipe'){
      const fast = Math.abs(dx) > 40 && dt < 260;
      if ((Math.abs(dx) > 90 || fast) && stepLB(dx < 0 ? 1 : -1)) return;
      LB.tx = 0; lbApply(true);
    } else if (mode === 'drag'){
      if (dy > 120){ closeLB(); lbEl.style.background = ''; return; }
      LB.ty = 0; LB.sc = 1; lbApply(true); lbEl.style.background = '';
    } else if (mode === 'pinch'){
      if (LB.sc < 1.05){ LB.sc = 1; LB.tx = LB.ty = 0; lbApply(true); }
    } else if (moved < 10 && dt < 300){       // dokunma: çift dokunma yakınlaştırır / uzaklaştırır
      const now = Date.now();
      if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40){
        const {w, h} = lbBox();
        if (LB.sc > 1.05){ LB.sc = 1; LB.tx = LB.ty = 0; }
        else { LB.sc = 2.6; LB.tx = (w / 2 - e.clientX) * 1.6; LB.ty = (h / 2 - e.clientY) * 1.6; lbClamp(); }
        lbApply(true); lastTap = {t: 0, x: 0, y: 0};
      } else lastTap = {t: now, x: e.clientX, y: e.clientY};
    }
  };
  lbStage.addEventListener('pointerup', end); lbStage.addEventListener('pointercancel', end);
  lbStage.addEventListener('wheel', e => {      // laptop: tekerlek / dokunmatik yüzey ile yakınlaştır
    e.preventDefault();
    const f = Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0025));
    LB.sc = Math.max(1, Math.min(5, LB.sc * f));
    if (LB.sc === 1){ LB.tx = LB.ty = 0; } else { LB.tx -= e.deltaX; LB.ty -= (e.ctrlKey ? 0 : 0); }
    lbClamp(); lbApply(false);
  }, {passive: false});
})();
