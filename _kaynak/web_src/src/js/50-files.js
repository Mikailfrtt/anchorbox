// ---------- Dosya listeleri ----------
function extClass(e){
  e = (e||'').toLowerCase();
  if (e === 'pdf') return 'pdf'; if (['xls','xlsx','xlsm','csv','ods'].includes(e)) return 'xls';
  if (['doc','docx','odt','rtf','txt','md'].includes(e)) return 'doc'; if (['epub','mobi','azw3','fb2'].includes(e)) return 'book';
  if (['html','htm'].includes(e)) return 'web'; if (['jpg','jpeg','png','webp','gif','heic'].includes(e)) return 'img';
  if (['mp4','mkv','avi','mov','webm','m4v'].includes(e)) return 'vid'; if (['mp3','m4a','flac','wav','ogg','opus','aac'].includes(e)) return 'aud';
  return '';
}
function fileRow(f, canDel){
  const epub = (f.ext || '').toLowerCase() === 'epub';
  return `<div class="fr"><a class="fmain" href="${epub ? '#/oku/' + encodeURIComponent(f.path) : fileURL(f.path)}" ${epub ? '' : 'target="_blank" rel="noopener"'}><span class="fi ${extClass(f.ext)}">${esc((f.ext || '?').slice(0, 4))}</span>
    <span class="ft"><b>${esc(f.name)}</b><span>${esc([fmtSize(f.size), dateShort(f.mtime)].filter(Boolean).join(' · '))}</span></span></a>
    <button class="fa" data-aksend="${esc(f.path)}" data-akname="${esc(f.name)}" data-aksize="${f.size || 0}" title="Başka cihaza gönder" aria-label="Aktar ile gönder">${icon('send')}</button>
    <a class="fa" href="${fileURL(f.path)}?dl=1" title="İndir" aria-label="İndir">${icon('download')}</a>
    ${canDel ? `<button class="fa del" data-del="${esc(f.path)}" title="Sil" aria-label="Sil">${icon('trash')}</button>` : ''}</div>`;
}
function renderFiles(list, title, ic, dir, hint, canDel){
  if (!list.length){
    const t = {Kitaplar: 'Henüz kitap yok', Belgeler: 'Henüz belge yok', 'Yüklenenler': 'Henüz yüklenen dosya yok'}[title] || 'Burada henüz bir şey yok';
    const act = title === 'Yüklenenler' && S.info && S.info.uploads_on && !isLocal ? `<a class="btn" href="#/yukle">${icon('upload')} Dosya yükle</a>` : '';
    view.innerHTML = pageHead(ic, title) + emptyBox(ic, t, hint + '<br>' + folderHint(dir), act); return;
  }
  let q = '', sort = store.get('gp_filesort', 'name');
  view.innerHTML = pageHead(ic, title, `${list.length} dosya`, hint) +
    `<div class="toolbar"><label class="search">${icon('search')}<input id="flq" type="search" placeholder="Bu listede ara…" autocomplete="off" aria-label="Listede ara"></label>
      <div class="seg-c" role="radiogroup" aria-label="Sırala">${[['name', 'Ada göre'], ['new', 'Yeni'], ['size', 'Boyut']].map(([k, l]) => `<button type="button" class="${sort === k ? 'on' : ''}" data-fs="${k}">${l}</button>`).join('')}</div></div>
    <div id="fl"></div>`;
  const draw = () => {
    const m = q.toLocaleLowerCase('tr');
    let L = list.filter(f => !m || f.name.toLocaleLowerCase('tr').includes(m) || (f.folder || '').toLocaleLowerCase('tr').includes(m));
    const cmp = sort === 'new' ? (a, b) => b.mtime - a.mtime : sort === 'size' ? (a, b) => b.size - a.size : () => 0;
    const groups = new Map();
    L.forEach(f => { if (!groups.has(f.folder)) groups.set(f.folder, []); groups.get(f.folder).push(f); });
    const el = $('#fl');
    if (!L.length){ el.innerHTML = emptyBox('search', 'Eşleşen dosya yok', 'Başka bir kelime dene.'); return; }
    el.innerHTML = [...groups.entries()].map(([folder, fs]) => {
      fs = [...fs].sort(cmp);
      const rows = `<div class="files">${fs.map(f => fileRow(f, canDel)).join('')}</div>`;
      return folder ? `<details class="fgroup" open><summary>${icon('folder')}${esc(folder)}<span class="cnt">${fs.length}</span>${icon('chev', 'chev')}</summary>${rows}</details>` : `<div class="fgroup">${rows}</div>`;
    }).join('');
    $$('[data-del]', el).forEach(b => b.onclick = async () => {
      const name = b.dataset.del.split('/').pop();
      if (!await ask({title: 'Dosya silinsin mi?', msg: `"${name}" laptoptan silinecek. 5 saniye içinde geri alabilirsin.`, ok: 'Sil', danger: true})) return;
      const row = b.closest('.fr'); row.hidden = true;
      later(`"${name}" silindi`, async () => { try{ await api('/api/admin/delete', {json: {path: b.dataset.del}}); await loadLib(true); if (route().head === 'yuklenenler') render(); }catch(e){ row.hidden = false; toast(e.message, 3000, 'alert'); } }, () => { row.hidden = false; });
    });
  };
  $('#flq').addEventListener('input', e => { q = e.target.value.trim(); draw(); });
  $$('[data-fs]').forEach(b => b.onclick = () => { sort = b.dataset.fs; store.set('gp_filesort', sort); $$('[data-fs]').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  draw();
}
function toolCard(t){
  return `<a class="tool" href="${fileURL(t.path)}" target="_blank" rel="noopener"><span class="ti">${icon('gauge')}</span><div style="min-width:0"><b>${esc(t.name)}</b><span>${fmtSize(t.size)}</span></div><span class="go">${icon('chev')}</span></a>`;
}
function renderTools(){
  const L = S.lib.tools;
  if (!L.length){ view.innerHTML = pageHead('gauge', 'Araçlar') + emptyBox('gauge', 'Henüz araç yok', 'Kendi HTML araçlarını (hesaplayıcılar, kontrol listeleri, referans tabloları…) buraya koy.<br><br>' + folderHint('Araçlar', 'yakit_optimizasyonu.html')); return; }
  const groups = new Map();
  L.forEach(t => { const g = t.folder || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); });
  view.innerHTML = pageHead('gauge', 'Araçlar', `${L.length} araç`, 'HTML araçların. Yeni sekmede açılır, internetsiz çalışır.') +
    [...groups.entries()].map(([g, ts]) => `${g ? `<div class="folder-h">${icon('folder')}${esc(g)}</div>` : ''}<div class="tools">${ts.map(toolCard).join('')}</div>`).join('');
}

// ---------- Arama ----------
function renderSearch(){
  const q = S.q.toLocaleLowerCase('tr');
  const m = s => String(s || '').toLocaleLowerCase('tr').includes(q);
  const L = S.lib;
  const films = L.films.filter(f => m(f.title) || m(f.year));
  const shows = L.series.filter(s => m(s.name));
  const eps = []; L.series.forEach(s => s.episodes.forEach(e => { if (m(e.title)) eps.push({s, e}); }));
  const tracks = []; L.music.forEach((a, i) => a.tracks.forEach((t, j) => { if (m(t.title) || m(a.name)) tracks.push({a, i, t, j}); }));
  const albums = L.photos.map((a, i) => ({a, i})).filter(x => m(x.a.name));
  const files = [...L.books, ...L.docs, ...L.uploads].filter(f => m(f.name) || m(f.folder));
  const tools = L.tools.filter(t => m(t.name));
  const n = films.length + shows.length + eps.length + tracks.length + albums.length + files.length + tools.length;
  view.innerHTML = pageHead('search', `“${esc(S.q)}”`, `${n} sonuç`) +
    (!n ? emptyBox('search', 'Bir şey bulunamadı', 'Başka bir kelime dene.') : '') +
    (films.length || shows.length ? `<div class="sh"><h2>Film ve diziler</h2></div><div class="grid">${films.slice(0, 40).map(filmCard).join('')}${shows.slice(0, 20).map(showCard).join('')}</div>` : '') +
    (eps.length ? `<div class="sh"><h2>Bölümler</h2></div><div class="eps">${eps.slice(0, 30).map(({s, e}) => `<a class="ep" href="#/izle/dizi/${encodeURIComponent(e.path)}"><span class="no">${esc(epLabel(e) || '•')}</span><div class="et"><b>${esc(epName(e))}</b><span>${esc(s.name)}</span></div></a>`).join('')}</div>` : '') +
    (tracks.length ? `<div class="sh"><h2>Müzik</h2></div><div class="tracks">${tracks.slice(0, 40).map(({a, i, t, j}) => `<button class="trk" data-i="${i}" data-j="${j}" data-p="${esc(t.path)}"><span class="tn">${icon('music')}</span><span class="tt"><b>${esc(t.title)}</b><span>${esc(a.name)}</span></span><span class="fsize">${fmtSize(t.size)}</span></button>`).join('')}</div>` : '') +
    (albums.length ? `<div class="sh"><h2>Fotoğraf albümleri</h2></div><div class="albums">${albums.map(({a, i}) => `<a class="pc" href="#/foto/${i}"><div class="pc-poster sq"><div class="ph" style="--h:${hue(a.name)}"><span>${esc(a.name)}</span></div><img class="im" loading="lazy" decoding="async" alt="" src="${thumbURL(a.photos[0].path)}"></div><div class="pc-t">${esc(a.name)}</div></a>`).join('')}</div>` : '') +
    (tools.length ? `<div class="sh"><h2>Araçlar</h2></div><div class="tools">${tools.map(toolCard).join('')}</div>` : '') +
    (files.length ? `<div class="sh"><h2>Dosyalar</h2></div><div class="fgroup"><div class="files">${files.slice(0, 60).map(f => fileRow(f)).join('')}</div></div>` : '');
  $$('.trk').forEach(b => b.onclick = () => { const a = S.lib.music[+b.dataset.i]; playQueue(a.tracks, +b.dataset.j, a.name, a.cover); });
  markPlaying();
}
