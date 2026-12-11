// ---------- Pano ----------
async function renderBoard(){
  const name = store.get('gp_name', '');
  view.innerHTML = pageHead('chat', 'Pano', '', 'Duyurular ve mesajlar. Bu ağdaki herkes görür, internet gerekmez.', isLocal ? `<button class="btn sm gray" id="bclear">Temizle</button>` : '') +
    `<div id="pinned" class="pinned"></div><div class="posts" id="posts"><div class="sk sk-h" style="width:60%"></div><div class="sk" style="height:64px"></div><div class="sk" style="height:64px;width:80%"></div></div>
    <form class="compose" id="bf"><div class="who">${icon('edit')}<span>Yazan:</span><input id="bn" maxlength="40" placeholder="Adın" value="${esc(name)}" aria-label="Adın"></div>
      <div class="crow"><textarea class="inp" id="bt" maxlength="1000" rows="1" placeholder="Bir mesaj yaz…" aria-label="Mesaj"></textarea><button class="btn send" aria-label="Gönder">${icon('send')}</button></div></form>`;
  let sig = null, first = true;
  const draw = (posts, toBottom) => {
    const s = posts.map(p => p.id + ':' + (p.pinned ? 1 : 0)).join(',');
    if (s === sig && !toBottom) return; sig = s;
    const pinEl = $('#pinned'), el = $('#posts'); if (!el) return;
    const nearBottom = window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 160;
    const acts = p => isLocal ? `<div class="ba"><button class="btn sm ghost" data-pin="${p.id}" data-on="${p.pinned ? 1 : 0}">${icon('pin')} ${p.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}</button><button class="btn sm danger" data-pdel="${p.id}">Sil</button></div>` : '';
    const lapTag = p => p.laptop && p.name !== 'Laptop' ? '<span class="tag">Laptop</span>' : '';
    pinEl.innerHTML = posts.filter(p => p.pinned).map(p => `<div class="pinmsg"><div class="bh">${icon('pin')}<b>${esc(p.name)}</b>${lapTag(p)}<span style="color:var(--tx3);font-weight:500">${ago(p.time)}</span></div><div class="tx">${esc(p.text)}</div>${acts(p)}</div>`).join('');
    const rest = posts.filter(p => !p.pinned).reverse();
    el.innerHTML = rest.length ? rest.map(p => `<div class="msg"><div class="av" style="--h:${hue(p.name)}">${esc(initial(p.name))}</div><div class="bub ${p.laptop ? 'lap' : ''}"><div class="bh"><b>${esc(p.name)}</b>${lapTag(p)}<span>${ago(p.time)}</span></div><div class="tx">${esc(p.text)}</div>${acts(p)}</div></div>`).join('')
      : (posts.some(p => p.pinned) ? '' : emptyBox('chat', 'Pano boş', 'İlk mesajı sen yaz.'));
    $$('[data-pin]', view).forEach(b => b.onclick = async () => draw((await api('/api/admin/board', {json: {action: b.dataset.on === '1' ? 'unpin' : 'pin', id: +b.dataset.pin}})).posts, false));
    $$('[data-pdel]', view).forEach(b => b.onclick = () => {
      const box = b.closest('.msg, .pinmsg'); if (box) box.hidden = true;
      later('Mesaj silindi', async () => { try{ draw((await api('/api/admin/board', {json: {action: 'delete', id: +b.dataset.pdel}})).posts, false); }catch(e){ if (box) box.hidden = false; toast(e.message, 3000, 'alert'); } }, () => { if (box) box.hidden = false; });
    });
    if (first || toBottom || nearBottom){ first = false; setTimeout(() => window.scrollTo({top: document.documentElement.scrollHeight, behavior: toBottom ? 'smooth' : 'auto'}), 30); }
  };
  const load = async () => { try{ draw((await api('/api/board')).posts || [], false); }catch(e){ const el = $('#posts'); if (el) el.innerHTML = emptyBox('chat', 'Pano açılamadı', esc(e.message)); } };
  const bt = $('#bt'), grow = () => { bt.style.height = 'auto'; bt.style.height = Math.min(140, bt.scrollHeight) + 'px'; };
  bt.addEventListener('input', grow);
  bt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(hover:hover)').matches){ e.preventDefault(); $('#bf').requestSubmit(); } });
  $('#bf').onsubmit = async e => {
    e.preventDefault();
    const n = $('#bn').value.trim(), t = bt.value.trim(); if (!t) return;
    store.set('gp_name', n);
    try{ const r = await api('/api/board', {json: {name: n, text: t}}); bt.value = ''; grow(); draw(r.posts, true); }catch(err){ toast(err.message, 3000, 'alert'); }
  };
  const bc = $('#bclear'); if (bc) bc.onclick = async () => {
    if (!await ask({title: 'Pano temizlensin mi?', msg: 'Sabitlenmemiş tüm mesajlar silinecek.', ok: 'Temizle', danger: true})) return;
    const ms = $$('#posts .msg'); ms.forEach(m => m.hidden = true);
    later('Pano temizlendi', async () => { try{ draw((await api('/api/admin/board', {json: {action: 'clear'}})).posts, false); }catch(e){ ms.forEach(m => m.hidden = false); toast(e.message, 3000, 'alert'); } }, () => ms.forEach(m => m.hidden = false));
  };
  await load();
  every(8000, load);
}

// ---------- Yükleme ----------
function renderUpload(){
  const max = S.info.upload_max_mb;
  view.innerHTML = pageHead('upload', 'Yükle', '', `Telefonundaki film, fotoğraf, belge… laptopa gönder. İnternet kullanmaz.${!isLocal && max ? ` Dosya başına en fazla <b>${max >= 1024 ? (max / 1024).toFixed(max % 1024 ? 1 : 0) + ' GB' : max + ' MB'}</b>.` : ''}`) +
    `<div class="seg-c wide" role="radiogroup" aria-label="Nereye yüklensin" style="margin-bottom:20px"><label><input type="radio" name="dest" value="" checked><span>Yüklenenler</span></label><label><input type="radio" name="dest" value="foto"><span>Fotoğraflar (Paylaşılanlar)</span></label></div>
    <div class="up-opts">
      <label class="uo cam"><span class="ib">${icon('camera')}</span>Kamera<small>Çek ve gönder</small><input type="file" id="fCam" accept="image/*,video/*" capture="environment"></label>
      <label class="uo"><span class="ib">${icon('film')}</span>Galeri<small>Foto ve videolar</small><input type="file" id="fGal" accept="image/*,video/*" multiple></label>
      <label class="uo"><span class="ib">${icon('doc')}</span>Dosya<small>Belge, PDF, diğer</small><input type="file" id="fAny" multiple></label>
    </div>
    <div class="drop" id="drop">${icon('upload')}<b>Dosyaları buraya sürükle</b><span>ya da yukarıdan seç</span></div>
    <div class="ul" id="ulist"></div>`;
  const pick = i => { i.onchange = () => { uploadAll([...i.files]); i.value = ''; }; };
  ['fCam', 'fGal', 'fAny'].forEach(id => pick($('#' + id)));
  const drop = $('#drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); uploadAll([...e.dataTransfer.files]); });
}
async function uploadAll(files){
  if (!files.length) return;
  const dest = (document.querySelector('input[name=dest]:checked') || {}).value || '';
  const ul = $('#ulist');
  const items = files.map(f => { const d = document.createElement('div'); d.className = 'uitem';
    const ext = (f.name.split('.').pop() || '?').slice(0, 4);
    d.innerHTML = `<span class="fi ${extClass(ext)}">${esc(ext)}</span><div class="ut"><b>${esc(f.name)}</b><div class="ub"><i></i></div><span class="us">${fmtSize(f.size)} · sırada</span></div>`; ul.prepend(d); return {f, d}; });
  let ok = 0;
  for (const {f, d} of items){
    // HEIC/HEIF tarayıcılarda (özellikle Android) gösterilemez; Fotoğraflar albümünde görünmez.
    // Bu yüzden Yüklenenler'e gönderilir; iPhone'da Ayarlar > Kamera > Biçimler > "En Uyumlu" seçilirse JPEG çekilir.
    const heic = /\.(heic|heif)$/i.test(f.name);
    const dst = (dest === 'foto' && heic) ? '' : dest;
    try{ await uploadOne(f, d, dst); d.classList.add('ok'); d.querySelector('.us').textContent = (dst !== dest) ? 'Tamam ✓ (HEIC: Yüklenenler\'e kaydedildi)' : 'Tamam ✓'; ok++; }
    catch(e){ d.classList.add('err'); d.querySelector('.us').textContent = 'Hata: ' + e.message; }
  }
  await loadLib('quick'); drawChrome();
  toast(`${ok}/${items.length} dosya yüklendi`, 2600, ok === items.length ? 'check' : 'alert');
}
function uploadOne(f, d, dest){
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest(); const fd = new FormData(); fd.append('file', f, f.name);
    const bar = d.querySelector('.ub i'), st = d.querySelector('.us'); const t0 = Date.now();
    x.upload.onprogress = e => { if (e.lengthComputable){ bar.style.width = (100 * e.loaded / e.total).toFixed(1) + '%';
      const sp = e.loaded / Math.max(1, (Date.now() - t0) / 1000); st.textContent = `%${Math.round(100 * e.loaded / e.total)} · ${fmtSize(sp)}/sn`; } };
    x.onload = () => x.status === 200 ? (bar.style.width = '100%', res()) : rej(new Error(x.responseText.trim() || x.status));
    x.onerror = () => rej(new Error('bağlantı koptu'));
    x.open('POST', '/api/upload' + (dest ? '?to=' + dest : '')); x.send(fd);
  });
}
