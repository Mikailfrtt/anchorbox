// ---------- Kendim için: kitap okuyucu, günlük, limana gönder, Vikipedi, kelime kartları, vardiya-uyku, antrenman ----------
const KND = [
  ['oku', 'Kitap oku', 'bookopen', '#C28B1E', 'EPUB kitaplar, kaldığın sayfa'],
  ['wiki', 'Vikipedi', 'globe', '#3E63DD', 'İnternetsiz ansiklopedi'],
  ['gunluk', 'Günlük', 'notebook', '#30A46C', 'Yalnızca sen görürsün'],
  ['giden', 'Limana gönder', 'send', '#0091FF', 'Mesaj ve fotoğrafları biriktir'],
  ['kelime', 'Kelime kartları', 'cards', '#8E4EC6', 'Her gün birkaç kelime'],
  ['vardiya', 'Vardiya ve uyku', 'moon', '#6E56CF', 'Sonraki nöbet, uyku düzeni'],
  ['antrenman', 'Antrenman', 'dumbbell', '#E5484D', 'Kamarada ekipmansız'],
  ['yedek', 'Fotoğraf yedeği', 'cloud', '#0D9488', 'Telefondaki fotoğraflar laptopa']
];
function renderKendim(arg){
  const [sub, ...rest] = (arg || '').split('/');
  setTitle(sub ? ((KND.find(e => e[0] === sub) || [])[1] || 'Kendim için') : 'Kendim için');
  switch(sub){
    case '': return kHub();
    case 'oku': return kBooks();
    case 'wiki': return kWiki();
    case 'gunluk': return kJournal();
    case 'giden': return kOutbox();
    case 'kelime': return kWords();
    case 'vardiya': return kWatch();
    case 'antrenman': return kWorkout(rest[0]);
    case 'yedek': return kBackup();
    default: notFound();
  }
}
function kHub(){
  const w = kWatchNext();
  view.innerHTML = pageHead('user', 'Kendim için', '', 'Kendine ayırdığın zaman için: oku, öğren, yaz, hareket et. Hepsi internetsiz.') +
    (w ? `<div class="eg-lives"><a class="eg-live gold" href="#/kendim/vardiya">${icon('moon')}<span><b>${esc(w.title)}</b><small>${esc(w.sub)}</small></span></a></div>` : '') +
    `<div class="eg-hub">${KND.map(([k, t, ic, c, d]) => `<a class="eg-tile" href="#/kendim/${k}" style="--c:${c}"><span class="ib">${icon(ic)}</span><b>${t}</b><small>${d}</small></a>`).join('')}</div>`;
}
const benURL = (p, q) => `/api/ben${p || ''}?k=${AK.key}${q || ''}`;
async function benPost(act, body){ try{ return await api(benURL(), {json: Object.assign({act, k: AK.key}, body || {})}); }catch(e){ toast(e.message, 3000, 'alert'); throw e; } }

// ---------- Kitap okuyucu (EPUB) ----------
const RD = store.get('gp_read', {});
function kBooks(){
  const L = S.lib.books.filter(f => (f.ext || '').toLowerCase() === 'epub');
  const other = S.lib.books.length - L.length;
  view.innerHTML = pageHead('bookopen', 'Kitap oku', L.length ? `${L.length} kitap` : '') +
    (L.length ? `<div class="group">${[...L].sort((a, b) => ((RD[b.path] || {}).ts || 0) - ((RD[a.path] || {}).ts || 0)).map(f => { const r = RD[f.path];
      return `<a class="cell ic-l" href="#/oku/${encodeURIComponent(f.path)}"><span class="ib" style="--c:#C28B1E">${icon('bookopen')}</span><span class="ct"><b>${esc(f.name.replace(/\.epub$/i, ''))}</b><small>${r ? `Bölüm ${r.ch + 1}${r.n ? ' / ' + r.n : ''} · kaldığın yerden devam` : fmtSize(f.size)}</small></span>${icon('chev', 'chev')}</a>`; }).join('')}</div>`
      : emptyBox('bookopen', 'EPUB kitap yok', folderHint(D('books'), 'Moby Dick.epub'))) +
    (other ? `<p class="hint">${icon('info')}<span>${other} kitap PDF ya da başka biçimde; onlar <a href="#/kitaplar" style="color:var(--tint)">Kitaplar</a>'dan telefonun kendi uygulamasıyla açılır.</span></p>` : '');
}
async function renderReader(p){
  const f = S.lib.books.find(b => b.path === p);
  setTitle(f ? f.name.replace(/\.epub$/i, '') : 'Kitap');
  view.innerHTML = skeleton();
  let meta;
  try{ meta = await api('/epub/' + enc(p) + '/!/'); }catch(e){ view.innerHTML = emptyBox('bookopen', 'Kitap açılamadı', esc(e.message), '<a class="btn" href="#/kendim/oku">Kitaplara dön</a>'); return; }
  if (route().head !== 'oku') return;
  const st = Object.assign({ch: 0, y: 0, fs: store.get('gp_readfs', 19)}, RD[p] || {});
  st.ch = Math.min(st.ch, meta.spine.length - 1);
  view.innerHTML = `<div class="rd"><div class="rd-top"><div><b>${esc(meta.title || (f && f.name) || '')}</b><small>${esc(meta.author || '')}</small></div>
      <button class="ibtn sm gray" id="rdS" aria-label="Yazıyı küçült">A−</button><button class="ibtn sm gray" id="rdB" aria-label="Yazıyı büyüt">A+</button></div>
    <iframe id="rdF" class="rd-f" sandbox="allow-same-origin" title="Kitap"></iframe>
    <div class="rd-bar"><button class="btn sm gray" id="rdP">${icon('left')} Önceki</button><span id="rdN"></span><button class="btn sm gray" id="rdX">Sonraki ${icon('right')}</button></div></div>`;
  const fr = $('#rdF');
  const save = () => { try{ const d = fr.contentDocument; st.y = d ? (d.scrollingElement || d.documentElement).scrollTop : 0; }catch(e){}
    RD[p] = {ch: st.ch, y: st.y, n: meta.spine.length, ts: Date.now()}; store.set('gp_read', RD); };
  const style = () => { try{ const d = fr.contentDocument; if (!d || !d.head) return;
    const t = themeNow(), bg = t === 'light' ? '#FFFFFF' : t === 'night' ? '#120708' : '#12161D', fg = t === 'light' ? '#1C1D20' : t === 'night' ? '#E8CFC8' : '#E6E8EC';
    let s = d.getElementById('anchorbox-rd'); if (!s){ s = d.createElement('style'); s.id = 'anchorbox-rd'; d.head.appendChild(s); }
    s.textContent = `html{background:${bg}!important}body{background:${bg}!important;color:${fg}!important;font:${st.fs}px/1.6 Georgia,"Iowan Old Style","Times New Roman",serif!important;max-width:36em;margin:0 auto!important;padding:24px 20px 80px!important}
      a{color:${t === 'light' ? '#94600A' : '#E9B44C'}!important}img,svg{max-width:100%!important;height:auto!important}p{text-align:justify;hyphens:auto}`;
  }catch(e){} };
  const load = (y) => { fr.src = '/epub/' + enc(p) + '/!/' + meta.spine[st.ch].split('/').map(encodeURIComponent).join('/');
    fr.onload = () => { style(); try{ const d = fr.contentDocument; (d.scrollingElement || d.documentElement).scrollTop = y || 0;
      d.addEventListener('scroll', () => { clearTimeout(save._t); save._t = setTimeout(save, 600); }, {passive: true});
      d.addEventListener('keydown', key); }catch(e){} fr.style.height = ''; };
    $('#rdN').textContent = `${st.ch + 1} / ${meta.spine.length}`; $('#rdP').disabled = st.ch === 0; $('#rdX').disabled = st.ch >= meta.spine.length - 1; save(); };
  const go = d => { const n = st.ch + d; if (n < 0 || n >= meta.spine.length) return; st.ch = n; st.y = 0; load(0); };
  const key = e => { if (e.key === 'ArrowRight' && e.altKey === false && e.target.tagName !== 'INPUT') go(1); else if (e.key === 'ArrowLeft') go(-1); };
  $('#rdP').onclick = () => go(-1); $('#rdX').onclick = () => go(1);
  $('#rdS').onclick = () => { st.fs = Math.max(14, st.fs - 1); store.set('gp_readfs', st.fs); style(); };
  $('#rdB').onclick = () => { st.fs = Math.min(30, st.fs + 1); store.set('gp_readfs', st.fs); style(); };
  document.addEventListener('keydown', key); S.ios.push({disconnect: () => document.removeEventListener('keydown', key)});
  S.saveCur = save;
  load(st.y);
}

// ---------- Vikipedi (Kiwix) ----------
async function kWiki(){
  view.innerHTML = pageHead('globe', 'Vikipedi', '', 'Tüm Vikipedi telefonunda, internetsiz. Limanda bir kez indirilir, aylarca kullanılır.') + `<div id="wk">${skeleton()}</div>`;
  let w; try{ w = await api('/api/wiki'); }catch(e){ $('#wk').innerHTML = emptyBox('globe', 'Vikipedi durumu alınamadı', esc(e.message)); return; }
  const url = `http://${location.hostname}:${w.port}/`;
  const steps = LANG === 'en' ? [
    'While you have internet, download <b>kiwix-tools</b> for Windows from <b>kiwix.org</b> (free, open source).',
    'From <b>library.kiwix.org</b>, download the encyclopedia you want, for example English Wikipedia (<code>wikipedia_en_all_maxi</code>, tens of GB) or a smaller one (<code>nopic</code> = no pictures, <code>mini</code> = summaries).',
    'In the portal folder, create a folder named <code>Wikipedia</code> and put the <code>.zim</code> file and the kiwix-tools folder into it.',
    'Restart Anchorbox, or press <b>Scan again</b> on this page on the laptop.'
  ] : [
    'İnternet varken <b>kiwix.org</b> sitesinden Windows için <b>kiwix-tools</b> paketini indir (ücretsiz, açık kaynak).',
    '<b>library.kiwix.org</b> sitesinden istediğin ansiklopediyi indir: örneğin Türkçe Vikipedi (<code>wikipedia_tr_all_maxi</code>, birkaç GB). Daha küçük sürümler de var (<code>nopic</code>: resimsiz).',
    `Portal klasöründe <code>Vikipedi</code> adlı bir klasör aç; indirdiğin <code>.zim</code> dosyasını ve kiwix-tools klasörünü içine koy.`,
    'Anchorbox\'u yeniden başlat ya da laptopta bu sayfadaki <b>Yeniden tara</b> düğmesine bas.'
  ];
  $('#wk').innerHTML = w.up
    ? `<div class="card eg-now"><span class="ib" style="--c:#3E63DD">${icon('globe')}</span><div><b>Vikipedi hazır</b><small>${w.zims.map(esc).join(', ')}</small></div><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${icon('globe')} Aç</a></div>
       <p class="hint">${icon('info')}<span>Ayrı bir sekmede açılır. Ana ekrana ayrıca eklemek istersen adresi: <code>${esc(url)}</code></span></p>`
    : `${w.dir && w.zims.length && w.exe ? `<div class="warn">${icon('alert')}<span>Dosyalar bulundu ama başlatılamadı${w.err ? ': ' + esc(w.err) : ''}.</span></div>` : ''}
       <div class="sh"><h2>Kurulum (bir kez)</h2></div><ol class="steps">${steps.map(s => `<li><span>${s}</span></li>`).join('')}</ol>
       <div class="group" style="margin-top:20px"><div class="cell"><span class="ct"><b>Vikipedi klasörü</b></span><span class="v">${w.dir ? 'var' : 'yok'}</span></div>
         <div class="cell"><span class="ct"><b>ZIM dosyası</b></span><span class="v">${w.zims.length || 'yok'}</span></div><div class="cell"><span class="ct"><b>kiwix-serve</b></span><span class="v">${w.exe ? 'var' : 'yok'}</span></div></div>
       ${isLocal ? `<div class="actions"><button class="btn" id="wkScan">${icon('refresh')} Yeniden tara</button></div>` : `<p class="hint">${icon('info')}<span>Kurulumu laptoptaki kişi yapar; hazır olunca bu sayfada "Aç" düğmesi çıkar.</span></p>`}`;
  const sc = $('#wkScan'); if (sc) sc.onclick = async () => { sc.disabled = true; try{ await api('/api/wiki', {method: 'POST'}); }catch(e){ toast(e.message, 3000, 'alert'); } kWiki(); };
}

// ---------- Günlük ----------
const MOODS = ['😀', '🙂', '😐', '😔', '😴', '😡'];
async function kJournal(){
  view.innerHTML = pageHead('notebook', 'Günlük', '', null, `<button class="btn sm" id="jNew">${icon('plus')} Yaz</button>`) +
    `<p class="lt-d">${icon('lock', 'inl')} Yalnızca bu cihazdan okunur. Laptopta saklanır; telefon kaybolsa da gitmez, ama başka telefondan açılamaz.</p><div id="jl">${skeleton()}</div>`;
  let d;
  const draw = () => {
    const G = d.gunluk || [];
    if (!G.length){ $('#jl').innerHTML = emptyBox('notebook', 'Günlük boş', 'Bugün nasıl geçti? İki satır yaz; dönüşte bu seferi baştan okursun.'); return; }
    let m = '';
    $('#jl').innerHTML = G.map(e => { const dt = new Date(e.day + 'T12:00'), mo = dt.toLocaleDateString('tr-TR', {month: 'long', year: 'numeric'});
      const h = mo !== m ? `<p class="gh">${mo}</p>` : ''; m = mo;
      return h + `<div class="card jr" data-id="${e.id}"><div class="jr-h"><span class="jr-m">${esc(e.mood || '📝')}</span><b>${dt.toLocaleDateString('tr-TR', {weekday: 'long', day: 'numeric', month: 'long'})}</b>
        <button class="ibtn sm gray" data-je="${e.id}" aria-label="Düzenle">${icon('edit')}</button></div><p class="jr-t">${esc(e.text)}</p></div>`; }).join('') +
      `<div class="actions"><button class="btn sm gray" id="jExp">${icon('download')} Metin olarak indir</button></div>`;
    $$('[data-je]').forEach(b => b.onclick = () => edit(G.find(x => x.id === +b.dataset.je)));
    $('#jExp').onclick = () => { const t = [...G].reverse().map(e => `${e.day} ${e.mood || ''}\n${e.text}\n`).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], {type: 'text/plain;charset=utf-8'})); a.download = 'gunluk.txt'; a.click(); };
  };
  const edit = e => {
    const t = new Date(), day = e ? e.day : `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
    openSheet(`<h3>${e ? 'Notu düzenle' : 'Bugün'}</h3><form id="jf" class="eg-form"><input class="inp" id="jd" type="date" value="${day}">
      <div class="jr-moods">${MOODS.map(x => `<button type="button" class="${(e ? e.mood : '') === x ? 'on' : ''}" data-mood="${x}">${x}</button>`).join('')}</div>
      <textarea class="inp" id="jt" rows="7" maxlength="5000" placeholder="Bugün neler oldu?">${e ? esc(e.text) : ''}</textarea>
      <button class="btn block">Kaydet</button>${e ? `<button type="button" class="btn plain danger block" id="jDel">Sil</button>` : ''}</form>`);
    let mood = e ? e.mood : '';
    $$('[data-mood]').forEach(b => b.onclick = () => { mood = b.dataset.mood; $$('[data-mood]').forEach(x => x.classList.toggle('on', x === b)); });
    $('#jf').onsubmit = async ev => { ev.preventDefault(); try{ d = await benPost('g.add', {id: e ? e.id : 0, day: $('#jd').value, mood, text: $('#jt').value}); closeSheet(); draw(); toast('Kaydedildi', 1600, 'check'); }catch(err){} };
    const del = $('#jDel'); if (del) del.onclick = async () => { if (await ask({title: 'Not silinsin mi?', msg: 'Bu günlük notu kalıcı olarak silinecek.', ok: 'Sil', danger: true})){ d = await benPost('g.del', {id: e.id}); closeSheet(); draw(); } };
  };
  $('#jNew').onclick = () => edit(null);
  try{ d = await api(benURL()); }catch(e){ $('#jl').innerHTML = emptyBox('notebook', 'Günlük açılamadı', esc(e.message)); return; }
  draw();
}

// ---------- Limana varınca gönder ----------
async function kOutbox(){
  view.innerHTML = pageHead('send', 'Limana gönder', '', null, `<button class="btn sm" id="oNew">${icon('plus')} Yeni</button>`) +
    `<p class="lt-d">Ailene ve arkadaşlarına mesaj, fotoğraf ve video biriktir. Telefonun internete kavuşunca "Paylaş" ile WhatsApp, e-posta ya da istediğin uygulamadan tek seferde gönder.</p><div id="ol">${skeleton()}</div>`;
  let d;
  const draw = () => {
    const O = [...(d.giden || [])].sort((a, b) => (a.sent - b.sent) || (b.time - a.time));
    $('#ol').innerHTML = O.length ? O.map(m => `<div class="card ob ${m.sent ? 'sent' : ''}"><div class="jr-h"><b>${esc(m.to || 'Alıcı yok')}</b><small>${ago(m.time)}${m.sent ? ' · gönderildi' : ''}</small>
        <button class="ibtn sm gray" data-oe="${m.id}" aria-label="Düzenle">${icon('edit')}</button></div>${m.text ? `<p class="jr-t">${esc(m.text)}</p>` : ''}
        ${m.files.length ? `<div class="ob-f">${m.files.map(f => `<span class="ak-chip"><span class="fi ${extClass(f.name.split('.').pop())}">${esc((f.name.split('.').pop() || '?').slice(0, 4))}</span><span class="nm">${esc(f.name)}</span><button data-fd="${f.id}" aria-label="Çıkar">${icon('x')}</button></span>`).join('')}</div>` : ''}
        <div class="eg-acts"><label class="btn sm gray">${icon('plus')} Dosya<input type="file" multiple hidden data-oup="${m.id}"></label>
          <button class="btn sm gray" data-os="${m.id}">${m.sent ? 'Gönderilmedi say' : 'Gönderildi say'}</button><button class="btn sm" data-osh="${m.id}">${icon('share')} Paylaş</button></div>
        <div class="ob-p" id="op${m.id}"></div></div>`).join('')
      : emptyBox('send', 'Giden kutusu boş', 'Mesajını şimdi yaz, fotoğraflarını ekle; limana varınca tek dokunuşla gönderirsin.');
    $$('[data-oe]').forEach(b => b.onclick = () => edit(O.find(x => x.id === +b.dataset.oe)));
    $$('[data-os]').forEach(b => b.onclick = async () => { d = await benPost('o.sent', {id: +b.dataset.os}); draw(); });
    $$('[data-fd]').forEach(b => b.onclick = async () => { d = await benPost('o.fdel', {id: +b.dataset.fd}); draw(); });
    $$('[data-oup]').forEach(i => i.onchange = () => upload(+i.dataset.oup, [...i.files]));
    $$('[data-osh]').forEach(b => b.onclick = () => share(O.find(x => x.id === +b.dataset.osh), b));
  };
  const upload = async (id, files) => {
    const box = $('#op' + id);
    for (const f of files){
      box.innerHTML = `<div class="uitem"><span class="ut"><b>${esc(f.name)}</b><span class="ub"><i id="opb"></i></span></span></div>`;
      await new Promise(res => { const x = new XMLHttpRequest(); x.open('POST', benURL('/up', `&id=${id}&name=${encodeURIComponent(f.name)}`));
        x.upload.onprogress = e => { const b = $('#opb'); if (b && e.total) b.style.width = (100 * e.loaded / e.total) + '%'; };
        x.onload = () => { if (x.status !== 200) toast(srvMsg(x.responseText.trim()) || 'Yüklenemedi', 3000, 'alert'); res(); }; x.onerror = () => { toast('Bağlantı koptu', 3000, 'alert'); res(); }; x.send(f); });
    }
    d = await api(benURL()); draw();
  };
  const share = async (m, b) => {
    const text = [m.text].filter(Boolean).join('\n');
    try{
      b.disabled = true;
      const files = [];
      for (const f of m.files){ const r = await fetch(benURL('/f', `&f=${f.id}`)); const bl = await r.blob(); files.push(new File([bl], f.name, {type: bl.type || 'application/octet-stream'})); }
      if (navigator.canShare && navigator.canShare({files, text})){ await navigator.share({files, text, title: m.to}); }
      else if (navigator.share && !files.length){ await navigator.share({text, title: m.to}); }
      else { files.forEach(f => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); }); if (text) copyText(text);
        toast(files.length ? 'Dosyalar indirildi, mesaj panoya kopyalandı' : 'Mesaj panoya kopyalandı', 3000, 'check'); }
      if (!m.sent && await ask({title: 'Gönderildi olarak işaretlensin mi?', msg: 'Paylaşım tamamlandıysa işaretle; dosyalar sen silene kadar burada kalır.', ok: 'İşaretle'})){ d = await benPost('o.sent', {id: m.id}); draw(); }
    }catch(e){ if (e.name !== 'AbortError') toast('Paylaşılamadı: ' + e.message, 3000, 'alert'); }
    finally{ b.disabled = false; }
  };
  const edit = m => {
    openSheet(`<h3>${m ? 'Mesajı düzenle' : 'Yeni mesaj'}</h3><form id="of" class="eg-form"><label>Kime<input class="inp" id="oto" maxlength="80" placeholder="Annem" value="${m ? esc(m.to) : ''}"></label>
      <textarea class="inp" id="otx" rows="6" maxlength="10000" placeholder="Mesajın…">${m ? esc(m.text) : ''}</textarea><button class="btn block">${m ? 'Kaydet' : 'Oluştur'}</button>
      ${m ? `<button type="button" class="btn plain danger block" id="oDel">Mesajı ve dosyalarını sil</button>` : '<p class="hint">Dosyaları kaydettikten sonra ekleyebilirsin.</p>'}</form>`);
    $('#of').onsubmit = async e => { e.preventDefault(); try{ d = await benPost(m ? 'o.edit' : 'o.add', {id: m ? m.id : 0, to: $('#oto').value, text: $('#otx').value}); closeSheet(); draw(); }catch(err){} };
    const del = $('#oDel'); if (del) del.onclick = async () => { if (await ask({title: 'Mesaj silinsin mi?', msg: 'Mesaj ve eklenen dosyalar kalıcı olarak silinecek.', ok: 'Sil', danger: true})){ d = await benPost('o.del', {id: m.id}); closeSheet(); draw(); } };
  };
  $('#oNew').onclick = () => edit(null);
  try{ d = await api(benURL()); }catch(e){ $('#ol').innerHTML = emptyBox('send', 'Giden kutusu açılamadı', esc(e.message)); return; }
  draw();
}

// ---------- Kelime kartları (aralıklı tekrar, bu cihazda) ----------
async function kWords(){
  let data; try{ data = await api('/static/kelime.json'); }catch(e){ view.innerHTML = emptyBox('cards', 'Kelimeler yüklenemedi', esc(e.message)); return; }
  const own = store.get('gp_kown', []);
  const decks = [...data.decks.map(x => ({id: x.id, title: x.title[LANG] || x.title.tr, w: x.w})), {id: 'kendi', title: 'Kendi kelimelerim', w: own}];
  let deck = store.get('gp_kdeck', 'deniz'); if (!decks.find(x => x.id === deck)) deck = decks[0].id;
  let rev = store.get('gp_krev', false);
  const P = store.get('gp_kprog', {}); // "deste|kelime" → {b: kutu 0-5, due: gün}
  const today = Math.floor(Date.now() / 86400000), GAP = [0, 1, 2, 4, 8, 16];
  const queue = () => { const D0 = decks.find(x => x.id === deck); return D0.w.filter(([a]) => { const p = P[deck + '|' + a]; return !p || p.due <= today; }); };
  const stats = () => { const D0 = decks.find(x => x.id === deck); const known = D0.w.filter(([a]) => (P[deck + '|' + a] || {}).b >= 3).length; return `${known} / ${D0.w.length} öğrenildi`; };
  let cur = null, shown = false;
  const draw = () => {
    const q = queue(); cur = q.length ? q[Math.floor(Math.random() * Math.min(q.length, 5))] : null; shown = false;
    view.innerHTML = pageHead('cards', 'Kelime kartları', stats(), null, `<button class="btn sm gray" id="kAdd">${icon('plus')} Kelime ekle</button>`) +
      `<div class="chip-row" style="margin-bottom:8px">${decks.map(x => `<button type="button" class="cp ${deck === x.id ? 'on' : ''}" data-dk="${x.id}">${esc(x.title)}</button>`).join('')}</div>
      <label class="kw-rev"><input type="checkbox" id="kRev" ${rev ? 'checked' : ''}> Türkçeden İngilizceye sor</label>
      ${cur ? `<button class="kw-card" id="kCard"><small>${q.length} kart bugün</small><b>${esc(rev ? cur[1] : cur[0])}</b><span id="kAns" class="kw-ans">Cevabı görmek için dokun</span></button>
        <div class="kw-btns" id="kBtns" hidden><button class="btn gray" id="kNo">Bilemedim</button><button class="btn" id="kYes">Bildim</button></div>`
      : emptyBox('check', 'Bugünlük bitti', decks.find(x => x.id === deck).w.length ? 'Yarın yeni tekrar kartları gelecek. Başka bir deste de seçebilirsin.' : 'Bu destede kelime yok. "Kelime ekle" ile kendi kelimelerini yaz.')}`;
    $$('[data-dk]').forEach(b => b.onclick = () => { deck = b.dataset.dk; store.set('gp_kdeck', deck); draw(); });
    $('#kRev').onchange = e => { rev = e.target.checked; store.set('gp_krev', rev); draw(); };
    const c = $('#kCard'); if (c) c.onclick = () => { if (shown) return; shown = true; $('#kAns').textContent = rev ? cur[0] : cur[1]; $('#kAns').classList.add('on'); $('#kBtns').hidden = false; };
    const mark = ok => { const k = deck + '|' + cur[0], p = P[k] || {b: 0}; p.b = ok ? Math.min(5, p.b + 1) : 0; p.due = today + (ok ? GAP[p.b] : 0) + (ok ? 0 : 0); if (!ok) p.due = today; P[k] = p; store.set('gp_kprog', P); if (!ok) toast('Bugün yine sorulacak', 1200); draw(); };
    const y = $('#kYes'), n = $('#kNo'); if (y){ y.onclick = () => mark(true); n.onclick = () => mark(false); }
    $('#kAdd').onclick = () => {
      openSheet(`<h3>Kelime ekle</h3><form id="kf" class="eg-form"><label>İngilizce<input class="inp" id="ka" maxlength="80" required></label><label>Türkçe<input class="inp" id="kb" maxlength="80" required></label><button class="btn block">Ekle</button></form>
        ${own.length ? `<p class="gh">Kendi kelimelerin (${own.length})</p><div class="group">${own.map((w, i) => `<div class="cell"><span class="ct"><b>${esc(w[0])}</b><small>${esc(w[1])}</small></span><button class="ibtn sm gray" data-kd="${i}" aria-label="Sil">${icon('trash')}</button></div>`).join('')}</div>` : ''}`);
      $('#kf').onsubmit = e => { e.preventDefault(); own.push([$('#ka').value.trim(), $('#kb').value.trim()]); store.set('gp_kown', own); decks[decks.length - 1].w = own; toast('Eklendi', 1200, 'check'); $('#ka').value = $('#kb').value = ''; $('#ka').focus(); };
      $$('[data-kd]').forEach(b => b.onclick = () => { own.splice(+b.dataset.kd, 1); store.set('gp_kown', own); closeSheet(); draw(); });
    };
  };
  draw();
}

// ---------- Vardiya ve uyku (bu cihazda) ----------
function kWatchNext(){
  const W = store.get('gp_watch', []); if (!W.length) return null;
  const now = new Date(), m = now.getHours() * 60 + now.getMinutes();
  for (const w of W){ const s = w[0] * 60, e = w[1] * 60; const on = s < e ? (m >= s && m < e) : (m >= s || m < e);
    if (on){ const left = ((e - m) + 1440) % 1440; return {title: 'Şu an nöbettesin', sub: `${pad(w[0])}:00–${pad(w[1])}:00 · bitmesine ${Math.floor(left / 60)} sa ${left % 60} dk`, on: true}; } }
  let best = 1e9, bw = null; W.forEach(w => { const d = ((w[0] * 60 - m) + 1440) % 1440; if (d < best){ best = d; bw = w; } });
  return {title: `Sonraki nöbet ${pad(bw[0])}:00`, sub: `${Math.floor(best / 60)} sa ${best % 60} dk sonra`, at: best};
}
function kWatch(){
  const sleep = store.get('gp_sleep', []); // [{s,e}] ms
  const draw = () => {
    const W = store.get('gp_watch', []), nx = kWatchNext(), open = sleep.length && !sleep[sleep.length - 1].e;
    const days = [...Array(7)].map((_, i) => { const d0 = new Date(); d0.setHours(0, 0, 0, 0); d0.setDate(d0.getDate() - 6 + i); const a = d0.getTime(), b = a + 86400000;
      const h = sleep.reduce((t, x) => t + Math.max(0, Math.min(b, x.e || Date.now()) - Math.max(a, x.s)), 0) / 3600000; return {d: d0, h}; });
    const avg = days.reduce((t, x) => t + x.h, 0) / 7;
    view.innerHTML = pageHead('moon', 'Vardiya ve uyku', '', 'Nöbet saatlerini gir; sonraki nöbete ne kadar kaldığını gör. Uyku düzenini kaydet. Bilgiler yalnızca bu cihazda.') +
      (nx ? `<div class="card kw-next ${nx.on ? 'on' : ''}"><small>${nx.on ? 'Nöbet' : 'Sıradaki'}</small><b>${esc(nx.title)}</b><span>${esc(nx.sub)}</span></div>` : '') +
      `<p class="gh">Nöbet saatlerim</p><div class="group">${W.map((w, i) => `<div class="cell"><span class="ct"><b>${pad(w[0])}:00 – ${pad(w[1])}:00</b></span><button class="ibtn sm gray" data-wd="${i}" aria-label="Kaldır">${icon('trash')}</button></div>`).join('')}
        <form class="cell kw-add" id="wf"><select class="inp" id="ws">${[...Array(24).keys()].map(h => `<option value="${h}" ${h === 0 ? 'selected' : ''}>${pad(h)}:00</option>`).join('')}</select><span>–</span>
          <select class="inp" id="we">${[...Array(24).keys()].map(h => `<option value="${h}" ${h === 4 ? 'selected' : ''}>${pad(h)}:00</option>`).join('')}</select><button class="btn sm">Ekle</button></form></div>
      <p class="gf">Örnek: 00–04 ve 12–16 nöbetçisiysen iki satır ekle.</p>
      <p class="gh">Uyku</p><div class="card"><div class="kw-sleep"><button class="btn ${open ? 'gray' : ''}" id="sl">${icon(open ? 'clock' : 'moon')} ${open ? 'Uyandım' : 'Uyuyorum'}</button>
        <div><b>${open ? 'Uyuyorsun · ' + fmtDur((Date.now() - sleep[sleep.length - 1].s) / 1000) : 'Son 7 gün ortalama ' + avg.toFixed(1) + ' saat'}</b><small>${avg < 6 ? 'Az uyuyorsun; nöbetler arasında kısa uykular da sayılır.' : 'Güzel gidiyor.'}</small></div></div>
        <div class="kw-bars">${days.map(x => `<div><i style="height:${Math.min(100, x.h / 10 * 100)}%"></i><b>${x.h ? x.h.toFixed(1) : ''}</b><small>${x.d.toLocaleDateString('tr-TR', {weekday: 'short'})}</small></div>`).join('')}</div></div>`;
    $('#wf').onsubmit = e => { e.preventDefault(); const s = +$('#ws').value, en = +$('#we').value; if (s === en) return toast('Başlangıç ve bitiş aynı olamaz', 2000, 'alert'); W.push([s, en]); store.set('gp_watch', W); draw(); };
    $$('[data-wd]').forEach(b => b.onclick = () => { W.splice(+b.dataset.wd, 1); store.set('gp_watch', W); draw(); });
    $('#sl').onclick = () => { if (open) sleep[sleep.length - 1].e = Date.now(); else sleep.push({s: Date.now()}); while (sleep.length > 120) sleep.shift(); store.set('gp_sleep', sleep); draw(); };
  };
  draw();
  every(30000, () => { if ($('#sheet').hidden) draw(); });
}

// ---------- Fotoğraf yedeği (Android uygulaması yeni fotoğrafları laptopa kopyalar) ----------
function kBackup(){
  const has = APP && typeof APP.bkState === 'function';
  const draw = () => {
    if (!has){
      view.innerHTML = pageHead('cloud', 'Fotoğraf yedeği', '', 'Telefonundaki yeni fotoğraflar, portalın Wi-Fi’ına girince laptopa kendiliğinden kopyalanır. Telefon dolarsa gönül rahatlığıyla silersin.') +
        `<div class="card kb-off">${icon('phone')}<div><b>Android uygulaması gerekli</b><p>Tarayıcı telefonun galerisine kendiliğinden erişemez. ${isAndroid ? 'Uygulamayı kurup bu sayfayı oradan aç.' : 'iPhone için şimdilik yok; fotoğrafları Aktar ya da Yükle ile gönderebilirsin.'}</p>${isAndroid ? `<a class="btn" href="/app.apk">${icon('download')} Uygulamayı indir</a>` : ''}</div></div>`;
      return;
    }
    let st = {}; try{ st = JSON.parse(APP.bkState()) || {}; }catch(e){}
    const last = st.last ? new Date(st.last).toLocaleString('tr-TR', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
    view.innerHTML = pageHead('cloud', 'Fotoğraf yedeği', '', 'Telefonundaki yeni fotoğraflar, portalın Wi-Fi’ına girince laptopa kendiliğinden kopyalanır. Telefon dolarsa gönül rahatlığıyla silersin.') +
      `<div class="card kb-st ${st.on ? 'on' : ''}"><span class="ib">${icon(st.running ? 'refresh' : st.on ? 'check' : 'cloud')}</span><div><b>${st.running ? `Yedekleniyor · ${st.done || 0}/${st.total || 0}` : st.on ? 'Yedek açık' : 'Yedek kapalı'}</b>
        <small>${st.err ? esc(st.err) : st.on ? (last ? `Son yedek ${last} · toplam ${st.count || 0} fotoğraf` : 'Henüz yedek alınmadı') : 'Açınca yeni fotoğraflar kendiliğinden laptopa gider'}</small></div></div>
      ${st.running ? `<div class="kb-bar"><i style="width:${st.total ? Math.round((st.done || 0) / st.total * 100) : 0}%"></i></div>` : ''}
      <div class="group"><label class="cell"><span class="ct">Otomatik yedek<small>Uygulama açıkken ve arka planda yarım saatte bir bakar</small></span><span class="sw"><input type="checkbox" id="kbOn" ${st.on ? 'checked' : ''}><i></i></span></label>
        <label class="cell"><span class="ct">Videoları da yedekle<small>Videolar büyüktür; laptopta yer kaplar</small></span><span class="sw"><input type="checkbox" id="kbV" ${st.video ? 'checked' : ''}><i></i></span></label></div>
      ${st.on ? `<button class="btn" id="kbNow" ${st.running ? 'disabled' : ''}>${icon('refresh')} Şimdi yedekle</button>` : ''}
      <p class="gf">Laptopta <b>${esc(st.folder || 'Telefon Yedekleri')}</b> klasöründe, cihaz adı ve aya göre klasörlenir. Aynı fotoğraf iki kez gönderilmez. Telefondan hiçbir şey silinmez.</p>`;
    $('#kbOn').onchange = e => {
      if (!e.target.checked){ APP.bkSet(false, ''); return draw(); }
      openSheet(`<h3>Hangi fotoğraflar?</h3><div class="group">
        <button class="cell" data-bk="new"><span class="ct"><b>Bundan sonra çekilenler</b><small>Eskiler gönderilmez</small></span></button>
        <button class="cell" data-bk="30"><span class="ct"><b>Son 30 gün ve sonrası</b></span></button>
        <button class="cell" data-bk="all"><span class="ct"><b>Telefondaki tüm fotoğraflar</b><small>İlk yedek uzun sürebilir</small></span></button></div>`, () => draw());
      $$('[data-bk]').forEach(b => b.onclick = () => { APP.bkSet(true, b.dataset.bk); closeSheet(); setTimeout(draw, 300); });
    };
    $('#kbV').onchange = e => { APP.bkVideo(e.target.checked); };
    const nb = $('#kbNow'); if (nb) nb.onclick = () => { APP.bkNow(); setTimeout(draw, 400); };
  };
  draw();
  if (has) every(1500, () => { if ($('#sheet').hidden) draw(); });
}

// ---------- Antrenman (zamanlayıcı, bu cihazda kayıt) ----------
const WORK = [
  ['sabah', 'Sabah 10 dakika', 'Tüm vücut, ısınma', [['Yerinde koşu', 40], ['Dinlen', 20], ['Squat', 40], ['Dinlen', 20], ['Şınav', 40], ['Dinlen', 20], ['Jumping jack', 40], ['Dinlen', 20], ['Plank', 40], ['Dinlen', 20], ['Lunge', 40], ['Dinlen', 20], ['Mekik', 40], ['Dinlen', 20], ['Yerinde koşu', 40], ['Esneme', 60]]],
  ['guc', 'Kamara güç', 'Ekipmansız kuvvet, 3 tur', [...Array(3)].flatMap(() => [['Şınav', 45], ['Dinlen', 15], ['Squat', 45], ['Dinlen', 15], ['Plank', 45], ['Dinlen', 15], ['Glute bridge', 45], ['Dinlen', 30]])],
  ['esneme', 'Esneme ve sırt', 'Uzun vardiya sonrası', [['Boyun esnetme', 45], ['Omuz çevirme', 45], ['Kedi-inek', 60], ['Çocuk pozu', 60], ['Kalça esnetme (sağ)', 45], ['Kalça esnetme (sol)', 45], ['Arka bacak esnetme', 60], ['Derin nefes', 60]]]
];
function kWorkout(id){
  const log = store.get('gp_work', []);
  if (!id){
    const wk = log.filter(x => x.t > Date.now() - 7 * 86400000);
    let streak = 0; for (let i = 0; ; i++){ const d0 = new Date(); d0.setHours(0, 0, 0, 0); d0.setDate(d0.getDate() - i); if (log.some(x => x.t >= d0.getTime() && x.t < d0.getTime() + 86400000)) streak++; else if (i) break; else continue; if (i > 400) break; }
    view.innerHTML = pageHead('dumbbell', 'Antrenman', `Bu hafta ${wk.length} antrenman · ${Math.round(wk.reduce((t, x) => t + x.m, 0))} dakika${streak > 1 ? ` · ${streak} gün üst üste 🔥` : ''}`) +
      `<div class="group">${WORK.map(([k, t, d, steps]) => `<a class="cell ic-l" href="#/kendim/antrenman/${k}"><span class="ib" style="--c:#E5484D">${icon('dumbbell')}</span><span class="ct"><b>${t}</b><small>${d} · ${Math.round(steps.reduce((a, s) => a + s[1], 0) / 60)} dk</small></span>${icon('chev', 'chev')}</a>`).join('')}</div>
      ${log.length ? `<p class="gh">Son antrenmanlar</p><div class="group">${log.slice(-6).reverse().map(x => `<div class="cell"><span class="ct"><b>${esc((WORK.find(w => w[0] === x.p) || [0, x.p])[1])}</b><small>${ago(x.t / 1000)}</small></span><span class="v">${Math.round(x.m)} dk</span></div>`).join('')}</div>` : ''}`;
    return;
  }
  const W = WORK.find(w => w[0] === id); if (!W) return notFound();
  setTitle(W[1]);
  const steps = W[3]; let i = 0, left = steps[0][1], run = false, t0 = 0;
  let ac = null; const beep = (f, ms) => { try{ ac = ac || new (window.AudioContext || window.webkitAudioContext)(); const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.connect(g); g.connect(ac.destination); g.gain.setValueAtTime(.2, ac.currentTime); o.start(); o.stop(ac.currentTime + ms / 1000); }catch(e){} };
  const draw = () => { const s = steps[i], nx = steps[i + 1], rest = s[0] === 'Dinlen', total = steps.reduce((a, x) => a + x[1], 0), done = steps.slice(0, i).reduce((a, x) => a + x[1], 0) + (s[1] - left);
    view.innerHTML = `<div class="wo ${rest ? 'rest' : ''}"><small>${i + 1} / ${steps.length}</small><h2>${esc(s[0])}</h2><div class="wo-t">${left}</div>
      <div class="eg-timer"><i style="width:${(100 * done / total).toFixed(1)}%"></i></div><p class="wo-n">${nx ? 'Sonra: ' + esc(nx[0]) : 'Son hareket'}</p>
      <div class="wo-b"><button class="ibtn gray" id="wP" aria-label="Önceki">${icon('prev')}</button><button class="btn wo-go" id="wG">${icon(run ? 'pause' : 'play')} ${run ? 'Duraklat' : (t0 ? 'Devam' : 'Başla')}</button><button class="ibtn gray" id="wN" aria-label="Sonraki">${icon('next')}</button></div></div>`;
    $('#wG').onclick = () => { run = !run; if (run && !t0) t0 = Date.now(); if (run) beep(880, 120); draw(); };
    $('#wP').onclick = () => { if (i > 0){ i--; left = steps[i][1]; draw(); } };
    $('#wN').onclick = () => next(); };
  const finish = () => { run = false; log.push({p: id, t: Date.now(), m: (Date.now() - t0) / 60000}); while (log.length > 500) log.shift(); store.set('gp_work', log); beep(660, 200); setTimeout(() => beep(990, 300), 250);
    view.innerHTML = emptyBox('check', 'Tebrikler! 💪', `${W[1]} tamamlandı.`, `<a class="btn" href="#/kendim/antrenman">Antrenmanlara dön</a>`); };
  const next = () => { if (i >= steps.length - 1) return finish(); i++; left = steps[i][1]; beep(steps[i][0] === 'Dinlen' ? 440 : 880, 180); if (navigator.vibrate) navigator.vibrate(120); draw(); };
  every(1000, () => { if (!run) return; left--; if (left <= 3 && left > 0) beep(600, 80); if (left <= 0) next(); else { const t = $('.wo-t'); if (t) t.textContent = left; const b = $('.wo .eg-timer i'); if (b){ const total = steps.reduce((a, x) => a + x[1], 0), done = steps.slice(0, i).reduce((a, x) => a + x[1], 0) + (steps[i][1] - left); b.style.width = (100 * done / total).toFixed(1) + '%'; } } });
  draw();
}
