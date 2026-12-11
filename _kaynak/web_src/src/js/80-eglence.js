// ---------- Eğlence: anket, geri sayım, doğum günleri, film gecesi, ortak müzik, yarışma, oyunlar, fotoğraf duvarı ----------
const EG = { st: null, off: 0, jbAudio: null, jbTimer: 0, jbPlaying: 0 };
const egName = () => store.get('gp_name', '') || AK.name;
async function egLoad(){
  const t0 = Date.now();
  try{ EG.st = await api('/api/eg?k=' + AK.key); EG.off = EG.st.now - (t0 + Date.now()) / 2; }catch(e){}
  return EG.st;
}
async function egPost(act, body){
  try{ EG.st = await api('/api/eg', {json: Object.assign({act, k: AK.key, name: egName()}, body || {})}); return EG.st; }
  catch(e){ toast(e.message, 3000, 'alert'); throw e; }
}
const srvNow = () => Date.now() + EG.off;
const pad = n => String(n).padStart(2, '0');

// Eğlence bölümleri (merkez sayfasındaki kutular)
const EGS = [
  ['film', 'Film gecesi', 'popcorn', '#E5484D', 'Herkesin telefonunda aynı anda'],
  ['muzik', 'Ortak müzik', 'speaker', '#8E4EC6', 'Sıraya şarkı ekle, oy ver'],
  ['yarisma', 'Bilgi yarışması', 'trophy', '#F76B15', 'Telefonlardan cevapla, puan topla'],
  ['oyunlar', 'Oyunlar', 'gamepad', '#12A594', '2048, Sudoku, Hafıza'],
  ['duvar', 'Fotoğraf duvarı', 'images', '#0091FF', 'Slayt gösterisi ve beğeniler'],
  ['anket', 'Anketler', 'poll', '#3E63DD', 'Soru sor, herkes oy versin'],
  ['gerisayim', 'Geri sayım', 'hourglass', '#C28B1E', 'Limana, izne kaç gün kaldı?'],
  ['dogumgunu', 'Doğum günleri', 'cake', '#D6409F', 'Kimse unutulmasın'],
  ['salon', 'Salon ekranı', 'tv', '#1E1F24', 'Yemekhanedeki televizyon için']
];

function renderEg(arg){
  const [sub, ...rest] = (arg || '').split('/');
  setTitle(sub ? ((EGS.find(e => e[0] === sub) || [])[1] || 'Eğlence') : 'Eğlence');
  if (!EG.st) view.innerHTML = skeleton();
  egLoad().then(() => {
    if (route().head !== 'eglence' || route().arg !== (arg || '')) return;
    switch(sub){
      case '': return egHub();
      case 'anket': return egPolls();
      case 'gerisayim': return egCountdowns();
      case 'dogumgunu': return egBirthdays();
      case 'film': return egFilm();
      case 'muzik': return egJukebox();
      case 'yarisma': return egQuiz();
      case 'oyunlar': return egGames();
      case 'oyun': return egGame(rest[0]);
      case 'duvar': return egWall();
      default: notFound();
    }
  });
}

// ---------- Merkez ----------
function egToday(){ const d = new Date(); return (EG.st ? EG.st.birthdays : []).filter(b => b.day === d.getDate() && b.month === d.getMonth() + 1); }
function egCdText(at){
  const s = Math.max(0, Math.floor(at - srvNow() / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return s <= 0 ? 'Geldi!' : d ? `${d} gün ${h} sa` : h ? `${h} sa ${m} dk` : `${m} dk ${s % 60} sn`;
}
// Ana sayfa ve merkezde: süren etkinlikler (film gecesi, yarışma, doğum günü, en yakın geri sayım)
function egLive(compact){
  const st = EG.st; if (!st) return '';
  const out = [];
  if (st.party && st.party.active) out.push(`<a class="eg-live red" href="${egPartyHref(st.party)}">${icon('popcorn')}<span><b>Film gecesi sürüyor</b><small>${esc(st.party.title)} · ${esc(st.party.by)}</small></span><span class="go">Katıl</span></a>`);
  if (st.quiz && st.quiz.active && st.quiz.phase !== 'end') out.push(`<a class="eg-live orange" href="#/eglence/yarisma">${icon('trophy')}<span><b>Bilgi yarışması</b><small>${esc(st.quiz.pack || '')} · ${(st.quiz.players || []).length} oyuncu</small></span><span class="go">Katıl</span></a>`);
  egToday().forEach(b => out.push(`<a class="eg-live pink" href="#/eglence/dogumgunu">${icon('cake')}<span><b>${esc(b.name)} · bugün doğum günü</b><small>Bir tebrik bırak</small></span><span class="go">Tebrik et</span></a>`));
  const cd = (st.countdowns || []).find(c => c.at > srvNow() / 1000);
  if (cd && !compact) out.push(`<a class="eg-live gold" href="#/eglence/gerisayim">${icon('hourglass')}<span><b>${esc(cd.title)}</b><small data-cd="${cd.at}">${egCdText(cd.at)}</small></span></a>`);
  const open = (st.polls || []).filter(p => !p.closed && p.mine < 0).length;
  if (open && !compact) out.push(`<a class="eg-live blue" href="#/eglence/anket">${icon('poll')}<span><b>Oy vermediğin ${open} anket var</b><small>Fikrini söyle</small></span><span class="go">Aç</span></a>`);
  return out.length ? `<div class="eg-lives">${out.join('')}</div>` : '';
}
function egHub(){
  view.innerHTML = pageHead('star', 'Eğlence', '', 'Bu ağdaki herkesle birlikte: film gecesi, ortak müzik, yarışma, oyunlar ve daha fazlası. İnternet gerekmez.') +
    `<div id="egLive">${egLive()}</div><div class="eg-hub">${EGS.map(([k, t, ic, c, d]) => `<a class="eg-tile" href="${k === 'salon' ? '#/salon' : '#/eglence/' + k}" style="--c:${c}"><span class="ib">${icon(ic)}</span><b>${t}</b><small>${d}</small></a>`).join('')}</div>`;
  every(4000, async () => { await egLoad(); const el = $('#egLive'); if (el) el.innerHTML = egLive(); });
  every(1000, () => $$('[data-cd]').forEach(e => e.textContent = egCdText(+e.dataset.cd)));
}

// ---------- Anketler ----------
function egPolls(){
  const draw = () => {
    const P = EG.st.polls || [];
    $('#egList').innerHTML = P.length ? P.map(p => {
      const max = Math.max(1, ...p.counts);
      return `<div class="eg-poll card ${p.closed ? 'closed' : ''}"><div class="eg-ph"><b>${esc(p.q)}</b><small>${esc(p.by)} · ${ago(p.time)} · ${p.total} oy${p.closed ? ' · kapandı' : ''}</small></div>
        <div class="eg-opts">${p.opts.map((o, i) => `<button class="eg-opt ${p.mine === i ? 'on' : ''}" data-poll="${p.id}" data-opt="${i}" ${p.closed ? 'disabled' : ''}>
          <i style="width:${(100 * p.counts[i] / max).toFixed(1)}%"></i><span>${p.mine === i ? icon('check') : ''}${esc(o)}</span><em>${p.total ? Math.round(100 * p.counts[i] / p.total) : 0}%</em></button>`).join('')}</div>
        ${p.can ? `<div class="eg-acts">${p.closed ? '' : `<button class="btn sm gray" data-pclose="${p.id}">Oylamayı kapat</button>`}<button class="btn sm plain danger" data-pdel="${p.id}">Sil</button></div>` : ''}</div>`;
    }).join('') : emptyBox('poll', 'Henüz anket yok', 'Bir soru sor, bu ağdaki herkes telefonundan oy versin.');
    $$('[data-opt]').forEach(b => b.onclick = async () => { const p = P.find(x => x.id === +b.dataset.poll); await egPost('poll.vote', {id: p.id, opt: p.mine === +b.dataset.opt ? -1 : +b.dataset.opt}); draw(); });
    $$('[data-pclose]').forEach(b => b.onclick = async () => { await egPost('poll.close', {id: +b.dataset.pclose}); draw(); });
    $$('[data-pdel]').forEach(b => b.onclick = async () => { if (await ask({title: 'Anket silinsin mi?', msg: 'Anket ve oyları kaldırılacak.', ok: 'Sil', danger: true})){ await egPost('poll.del', {id: +b.dataset.pdel}); draw(); } });
  };
  view.innerHTML = pageHead('poll', 'Anketler', '', null, `<button class="btn sm" id="egNew">${icon('plus')} Yeni anket</button>`) + `<div id="egList" class="eg-list"></div>`;
  $('#egNew').onclick = () => {
    const w = openSheet(`<h3>Yeni anket</h3><form id="pf" class="eg-form"><label>Soru<input class="inp" id="pq" maxlength="200" placeholder="Pazar akşamı ne yiyelim?" required></label>
      <div id="po">${[0, 1].map(i => `<input class="inp" maxlength="80" placeholder="Seçenek ${i + 1}">`).join('')}</div>
      <button type="button" class="btn plain" id="pAdd">${icon('plus')} Seçenek ekle</button><button class="btn block">Anketi aç</button></form>`);
    $('#pAdd').onclick = () => { const n = $$('#po input').length; if (n < 6) $('#po').insertAdjacentHTML('beforeend', `<input class="inp" maxlength="80" placeholder="Seçenek ${n + 1}">`); if (n + 1 >= 6) $('#pAdd').hidden = true; };
    $('#pf').onsubmit = async e => { e.preventDefault(); const opts = $$('#po input').map(i => i.value.trim()).filter(Boolean);
      if (opts.length < 2) return toast('En az 2 seçenek yaz', 2200, 'alert');
      try{ await egPost('poll.add', {q: $('#pq').value, opts}); closeSheet(); draw(); toast('Anket açıldı', 1800, 'check'); }catch(err){} };
  };
  draw();
  every(3000, async () => { if ($('#sheet').hidden){ await egLoad(); draw(); } });
}

// ---------- Geri sayım ----------
function egCountdowns(){
  const draw = () => {
    const C = EG.st.countdowns || [];
    $('#egList').innerHTML = C.length ? C.map(c => { const d = new Date(c.at * 1000);
      return `<div class="eg-cd card ${c.at < srvNow() / 1000 ? 'past' : ''}"><div><b>${esc(c.title)}</b><small>${d.toLocaleDateString('tr-TR', {day: 'numeric', month: 'long', year: 'numeric'})} · ${d.toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit'})}</small></div>
        <div class="eg-cdv" data-cdbig="${c.at}"></div>${c.can ? `<button class="ibtn sm gray" data-cdel="${c.id}" aria-label="Kaldır">${icon('trash')}</button>` : ''}</div>`; }).join('')
      : emptyBox('hourglass', 'Geri sayım yok', 'Limana varış, izin, bayram… Bir tarih ekle, herkes kaç gün kaldığını görsün.');
    tick();
    $$('[data-cdel]').forEach(b => b.onclick = async () => { if (await ask({title: 'Geri sayım kaldırılsın mı?', ok: 'Kaldır', danger: true})){ await egPost('cd.del', {id: +b.dataset.cdel}); draw(); } });
  };
  const tick = () => $$('[data-cdbig]').forEach(e => {
    const s = Math.max(0, Math.floor(+e.dataset.cdbig - srvNow() / 1000));
    e.innerHTML = s <= 0 ? '<span class="eg-done">Geldi! 🎉</span>' : [[Math.floor(s / 86400), 'GÜN'], [Math.floor(s % 86400 / 3600), 'SAAT'], [Math.floor(s % 3600 / 60), 'DAKİKA'], [s % 60, 'SANİYE']]
      .map(([v, l]) => `<span><b>${v}</b><small>${l}</small></span>`).join('');
  });
  view.innerHTML = pageHead('hourglass', 'Geri sayım', '', null, `<button class="btn sm" id="egNew">${icon('plus')} Ekle</button>`) + `<div id="egList" class="eg-list"></div>`;
  $('#egNew').onclick = () => {
    const t = new Date(Date.now() + 7 * 86400000);
    openSheet(`<h3>Geri sayım ekle</h3><form id="cf" class="eg-form"><label>Ne zaman ne olacak?<input class="inp" id="ct" maxlength="60" placeholder="Rotterdam'a varış" required></label>
      <div class="eg-row"><label>Tarih<input class="inp" id="cdd" type="date" value="${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}" required></label><label>Saat<input class="inp" id="cdt" type="time" value="08:00"></label></div>
      <button class="btn block">Ekle</button></form>`);
    $('#cf').onsubmit = async e => { e.preventDefault(); const at = Math.floor(new Date($('#cdd').value + 'T' + ($('#cdt').value || '00:00')).getTime() / 1000);
      if (!at) return toast('Tarihi kontrol et', 2200, 'alert');
      try{ await egPost('cd.add', {title: $('#ct').value, at}); closeSheet(); draw(); }catch(err){} };
  };
  draw();
  every(1000, tick);
  every(15000, async () => { if ($('#sheet').hidden){ await egLoad(); draw(); } });
}

// ---------- Doğum günleri ----------
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
function egBirthdays(){
  const daysTo = b => { const n = new Date(); n.setHours(0, 0, 0, 0); let d = new Date(n.getFullYear(), b.month - 1, b.day); if (d < n) d = new Date(n.getFullYear() + 1, b.month - 1, b.day); return Math.round((d - n) / 86400000); };
  const draw = () => {
    const B = [...(EG.st.birthdays || [])].sort((a, b) => daysTo(a) - daysTo(b));
    $('#egList').innerHTML = B.length ? `<div class="group">${B.map(b => { const n = daysTo(b);
      return `<div class="cell ${n === 0 ? 'eg-today' : ''}"><span class="eg-av" style="--h:${hue(b.name)}">${esc(initial(b.name))}</span><span class="ct"><b>${esc(b.name)}</b><small>${b.day} ${MONTHS[b.month - 1]} · ${n === 0 ? 'bugün 🎂' : n === 1 ? 'yarın' : n + ' gün sonra'}</small></span>
        ${n === 0 && S.info && S.info.board_on ? `<button class="btn sm" data-wish="${esc(b.name)}">Tebrik et</button>` : ''}${b.can ? `<button class="ibtn sm gray" data-bdel="${b.id}" aria-label="Kaldır">${icon('trash')}</button>` : ''}</div>`; }).join('')}</div>`
      : emptyBox('cake', 'Doğum günü eklenmedi', 'Ekip arkadaşlarının doğum günlerini ekle; günü gelince ana sayfada görünür.');
    $$('[data-wish]').forEach(b => b.onclick = async () => { try{ await api('/api/board', {json: {name: egName(), text: `🎂 İyi ki doğdun ${b.dataset.wish}! Nice mutlu yıllara.`}}); toast('Tebrik panoya yazıldı', 2200, 'check'); }catch(e){ toast(e.message, 3000, 'alert'); } });
    $$('[data-bdel]').forEach(b => b.onclick = async () => { if (await ask({title: 'Doğum günü kaldırılsın mı?', ok: 'Kaldır', danger: true})){ await egPost('bd.del', {id: +b.dataset.bdel}); draw(); } });
  };
  view.innerHTML = pageHead('cake', 'Doğum günleri', '', null, `<button class="btn sm" id="egNew">${icon('plus')} Ekle</button>`) + `<div id="egList"></div>`;
  $('#egNew').onclick = () => {
    openSheet(`<h3>Doğum günü ekle</h3><form id="bf2" class="eg-form"><label>Ad<input class="inp" id="bn2" maxlength="40" placeholder="Ahmet" required></label>
      <div class="eg-row"><label>Gün<select class="inp" id="bdd">${Array.from({length: 31}, (_, i) => `<option>${i + 1}</option>`).join('')}</select></label>
      <label>Ay<select class="inp" id="bdm">${MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select></label></div><button class="btn block">Ekle</button></form>`);
    $('#bf2').onsubmit = async e => { e.preventDefault(); try{ await egPost('bd.add', {name: $('#bn2').value, day: +$('#bdd').value, month: +$('#bdm').value}); closeSheet(); draw(); }catch(err){} };
  };
  draw();
}

// ---------- Film gecesi ----------
const egPartyHref = p => `#/izle/${p.kind}/${encodeURIComponent(p.path)}`;
function egFilm(){
  const p = EG.st.party || {};
  const L = S.lib;
  view.innerHTML = pageHead('popcorn', 'Film gecesi', '', 'Bir film seç; bu ağdaki herkesin telefonunda aynı saniyede başlar. Biri durdurunca herkeste durur.') +
    (p.active ? `<div class="eg-now card"><span class="ib" style="--c:#E5484D">${icon('popcorn')}</span><div><small>Şu an oynuyor · ${esc(p.by)} başlattı</small><b>${esc(p.title)}</b></div><a class="btn" href="${egPartyHref(p)}">${icon('play')} Katıl</a></div>` : '') +
    `<div class="sh"><h2>${p.active ? 'Başka bir film başlat' : 'Film seç'}</h2></div>` +
    (L.films.length || L.series.length ? `<div class="grid" id="egFilms"></div>` : emptyBox('film', 'Film yok', folderHint(D('films'))));
  const items = [...L.films.map(f => ({f, kind: 'film', title: f.title})), ...L.series.flatMap(s => s.episodes.map(e => ({f: Object.assign({}, e, {poster: e.poster || s.poster, title: s.name + ' · ' + (epLabel(e) || epName(e))}), kind: 'dizi', title: s.name + ' · ' + (epLabel(e) || epName(e))})))];
  chunked($('#egFilms') || document.createElement('div'), items, ({f}, i) => `<button class="pc eg-pick" data-i="${items.indexOf(items.find(x => x.f.path === f.path))}"><div class="pc-poster">${posterHTML(f.poster, f.title)}</div><div class="pc-t">${esc(f.title)}</div></button>`);
  const g = $('#egFilms'); if (g) g.onclick = async e => {
    const b = e.target.closest('[data-i]'); if (!b) return; const it = items[+b.dataset.i];
    if (p.active && !await ask({title: 'Film gecesi değişsin mi?', msg: `Şu an "${p.title}" oynuyor. Herkes yeni filme geçer.`, ok: 'Değiştir'})) return;
    await egPost('party.start', {path: it.f.path, kind: it.kind, title: it.title, pos: 0});
    S.party = true; location.hash = egPartyHref(EG.st.party);
  };
}
// Oynatıcıya bağlanır: film gecesi düğmesi ve eşzamanlama (renderPlayer çağırır)
function egPartyBind(vid, it, kind, title){
  const bar = $('#partyBar'), btn = $('#tParty'); if (!bar || !btn) return;
  let inSync = false, mute = 0, blocked = false;
  const mine = () => EG.st && EG.st.party && EG.st.party.active && EG.st.party.path === it.path;
  const drawBar = () => {
    const on = mine(); bar.hidden = !on; btn.classList.toggle('on', on); $('#tPartyL').textContent = on ? 'Film gecesinden çık' : 'Film gecesi başlat';
    if (on) bar.innerHTML = `${icon('popcorn')}<span><b>Film gecesi</b> · herkesle aynı anda izliyorsun${blocked ? '' : ''}</span>${blocked ? `<button class="btn sm" id="pJoin">${icon('play')} Katıl</button>` : `<button class="btn sm gray" id="pStop">Bitir</button>`}`;
    const j = $('#pJoin'); if (j) j.onclick = () => { blocked = false; sync(true); drawBar(); };
    const s = $('#pStop'); if (s) s.onclick = async () => { if (await ask({title: 'Film gecesi bitsin mi?', msg: 'Herkes için eşzamanlı izleme durur; film kendi telefonlarında açık kalır.', ok: 'Bitir'})){ await egPost('party.stop'); drawBar(); } };
  };
  const target = () => { const p = EG.st.party; return p.pos + (p.playing ? (srvNow() - p.at) / 1000 : 0); };
  const sync = force => {
    if (!mine() || !inSync && !force) return;
    inSync = true; const p = EG.st.party, t = target();
    if (isFinite(vid.duration) && Math.abs(vid.currentTime - t) > 1.5){ mute = Date.now(); vid.currentTime = Math.min(t, vid.duration - 1); }
    if (p.playing && vid.paused){ mute = Date.now(); vid.play().catch(() => { blocked = true; drawBar(); }); }
    else if (!p.playing && !vid.paused){ mute = Date.now(); vid.pause(); }
  };
  const send = () => { if (!mine() || Date.now() - mute < 800) return; egPost('party.ctl', {playing: !vid.paused, pos: vid.currentTime}).catch(() => {}); };
  vid.addEventListener('play', send); vid.addEventListener('pause', send); vid.addEventListener('seeked', send);
  btn.onclick = async () => {
    if (mine()){ inSync = false; await egPost('party.stop'); drawBar(); return; }
    await egPost('party.start', {path: it.path, kind, title, pos: vid.currentTime || 0});
    await egPost('party.ctl', {playing: !vid.paused, pos: vid.currentTime || 0});
    inSync = true; drawBar(); toast('Film gecesi başladı: bu ağdaki herkes katılabilir', 2600, 'popcorn');
  };
  egLoad().then(() => { if (mine()){ inSync = true; drawBar(); vid.addEventListener('loadedmetadata', () => sync(true), {once: true}); if (vid.readyState >= 1) sync(true); } else drawBar(); });
  every(1500, async () => { await egLoad(); drawBar(); sync(); });
}

// ---------- Ortak müzik (jukebox) ----------
function egJbSpeaker(on){
  clearInterval(EG.jbTimer); EG.jbTimer = 0;
  if (!on){ if (EG.jbAudio){ EG.jbAudio.pause(); EG.jbAudio.removeAttribute('src'); } return; }
  if (!EG.jbAudio){ EG.jbAudio = new Audio(); EG.jbAudio.addEventListener('ended', () => egPost('jb.next', {id: EG.jbPlaying}).catch(() => {})); EG.jbAudio.addEventListener('error', () => { if (EG.jbAudio.getAttribute('src')) setTimeout(() => egPost('jb.next', {id: EG.jbPlaying}).catch(() => {}), 800); }); }
  const step = async () => {
    await egLoad(); const n = EG.st && EG.st.jb && EG.st.jb.now;
    if (!EG.st.jb.speaker){ egJbSpeaker(false); return; }
    if (n && n.id !== EG.jbPlaying){ EG.jbPlaying = n.id; try{ $('#audio').pause(); }catch(e){} EG.jbAudio.src = fileURL(n.path); EG.jbAudio.play().catch(() => {}); }
    if (!n && EG.jbPlaying){ EG.jbPlaying = 0; EG.jbAudio.pause(); }
  };
  step(); EG.jbTimer = setInterval(step, 2000);
}
function egJukebox(){
  const draw = () => {
    const jb = EG.st.jb || {}, n = jb.now, q = jb.queue || [];
    $('#jbNow').innerHTML = n ? `<div class="eg-jbnow"><div class="pc-poster sq">${posterHTML(n.cover, n.album || n.title)}</div><div><small>${jb.speaker ? 'Hoparlörde çalıyor' : 'Sırada ilk'}</small><b>${esc(trackName(n.title))}</b><span>${esc(n.album)} · ${esc(n.by)} ekledi</span></div>
        ${isLocal ? `<button class="ibtn" id="jbSkip" aria-label="Sonraki şarkı">${icon('next')}</button>` : ''}</div>`
      : `<p class="lead" style="margin:0">Şu an çalan yok. Aşağıdan şarkı ekle.</p>`;
    $('#jbQ').innerHTML = q.length ? `<div class="group">${q.map((t, i) => `<div class="cell"><span class="eg-qn">${i + 1}</span><span class="ct"><b>${esc(trackName(t.title))}</b><small>${esc(t.album)} · ${esc(t.by)}</small></span>
        <button class="eg-vote ${t.voted ? 'on' : ''}" data-jv="${t.id}" aria-label="Öne al">${icon('heart')}<em>${t.votes || ''}</em></button>${t.mine ? `<button class="ibtn sm gray" data-jd="${t.id}" aria-label="Sıradan çıkar">${icon('x')}</button>` : ''}</div>`).join('')}</div>`
      : `<p class="hint">${icon('info')}<span>Sıra boş. En çok kalp alan şarkı öne geçer.</span></p>`;
    const sk = $('#jbSkip'); if (sk) sk.onclick = () => egPost('jb.next', {id: 0}).then(draw);
    $$('[data-jv]').forEach(b => b.onclick = () => egPost('jb.vote', {id: +b.dataset.jv}).then(draw));
    $$('[data-jd]').forEach(b => b.onclick = () => egPost('jb.del', {id: +b.dataset.jd}).then(draw));
    const sp = $('#jbSp'); if (sp) sp.checked = !!jb.speaker;
  };
  view.innerHTML = pageHead('speaker', 'Ortak müzik', '', 'Laptop hoparlöre bağlıyken herkes telefonundan sıraya şarkı ekler. En çok kalp alan öne geçer.', `<button class="btn sm" id="jbAdd">${icon('plus')} Şarkı ekle</button>`) +
    (isLocal ? `<div class="card eg-speaker"><label class="sw"><input type="checkbox" id="jbSp"><i></i></label><div><b>Bu laptop hoparlör olsun</b><small>Açıkken sıradaki şarkılar bu bilgisayardan çalar. Ses düzeyini laptoptan ayarla.</small></div></div>` : '') +
    `<div class="card" id="jbNow" style="margin-top:12px"></div><div class="sh"><h2>Sıra</h2></div><div id="jbQ"></div>`;
  const sp = $('#jbSp'); if (sp) sp.onchange = async () => { await egPost('jb.speaker', {on: sp.checked}); egJbSpeaker(sp.checked); toast(sp.checked ? 'Laptop hoparlör oldu' : 'Hoparlör kapatıldı', 2000, 'speaker'); };
  $('#jbAdd').onclick = () => {
    const all = []; S.lib.music.forEach(a => a.tracks.forEach(t => all.push({t, a})));
    if (!all.length) return toast('Kütüphanede şarkı yok', 2400, 'alert');
    openSheet(`<h3>Şarkı ekle</h3><label class="search" style="display:flex;margin:12px 0">${icon('search')}<input id="jbq" type="search" placeholder="Şarkı ya da albüm ara…" autocomplete="off"></label><div id="jbl" class="group"></div>`);
    const list = () => { const m = $('#jbq').value.toLocaleLowerCase('tr');
      $('#jbl').innerHTML = all.filter(x => !m || x.t.title.toLocaleLowerCase('tr').includes(m) || x.a.name.toLocaleLowerCase('tr').includes(m)).slice(0, 80)
        .map(x => `<button class="cell" data-p="${esc(x.t.path)}"><span class="ct"><b>${esc(trackName(x.t.title))}</b><small>${esc(x.a.name)}</small></span>${icon('plus', 'chev')}</button>`).join('') || '<p class="hint" style="padding:12px 16px">Bulunamadı.</p>';
      $$('#jbl [data-p]').forEach(b => b.onclick = async () => { const x = all.find(y => y.t.path === b.dataset.p);
        try{ await egPost('jb.add', {path: x.t.path, title: x.t.title, album: x.a.name, cover: x.a.cover || ''}); b.disabled = true; b.querySelector('.chev').outerHTML = icon('check', 'chev'); toast('Sıraya eklendi', 1500, 'check'); draw(); }catch(e){} }); };
    $('#jbq').oninput = list; list();
  };
  draw();
  every(2500, async () => { await egLoad(); draw(); });
}

// ---------- Bilgi yarışması ----------
const QCOL = ['#E5484D', '#0091FF', '#C28B1E', '#30A46C'], QSHAPE = ['▲', '◆', '●', '■'];
function egQuiz(){
  let last = '';
  const draw = () => {
    const z = EG.st.quiz || {}, el = $('#qz'); if (!el) return;
    const sig = JSON.stringify([z.phase, z.qi, z.mine, z.answered, (z.players || []).map(p => p.name + p.score + p.answered), z.active, z.host]);
    if (sig === last && z.phase !== 'q') return; last = sig;
    const board = () => `<div class="group eg-board">${(z.players || []).map((p, i) => `<div class="cell"><span class="eg-qn">${i + 1}</span><span class="ct"><b>${esc(p.name)}${p.me ? ' (sen)' : ''}</b></span><span class="v">${p.score}</span></div>`).join('') || '<p class="hint" style="padding:12px 16px">Henüz katılan yok.</p>'}</div>`;
    if (!z.active){
      el.innerHTML = `<p class="lead">Bir soru paketi seç. Laptop ekranı (ya da bir telefon) soruları gösterir, herkes kendi telefonundan cevaplar. Hızlı ve doğru olan daha çok puan alır.</p>
        <div class="group">${(EG.st.packs || []).map(p => `<button class="cell ic-l" data-pack="${p.i}"><span class="ib" style="--c:#F76B15">${icon('trophy')}</span><span class="ct"><b>${esc(p.title)}</b><small>${p.n} soru</small></span>${icon('chev', 'chev')}</button>`).join('')}</div>`;
      $$('[data-pack]').forEach(b => b.onclick = async () => { await egPost('quiz.start', {pack: +b.dataset.pack}); await egPost('quiz.join', {}); draw(); });
      return;
    }
    const hostBar = z.host ? `<div class="eg-host">${z.phase === 'lobby' ? `<button class="btn" id="qNext">${icon('play')} Başlat</button>` : z.phase === 'q' ? `<button class="btn gray" id="qNext">Süreyi bitir</button>` : z.phase === 'reveal' ? `<button class="btn" id="qNext">${z.qi + 1 >= z.n ? 'Sonuçları göster' : 'Sonraki soru'}</button>` : ''}<button class="btn plain danger" id="qEnd">Yarışmayı kapat</button></div>` : '';
    if (z.phase === 'lobby'){
      el.innerHTML = `<div class="eg-qhead"><small>${esc(z.pack)} · ${z.n} soru</small><h2>Oyuncular bekleniyor</h2><p class="lead">Bu ağdaki herkes Eğlence → Bilgi yarışması'ndan katılabilir.</p></div>
        ${z.joined ? `<p class="hint">${icon('check')}<span>Katıldın: <b>${esc(egName())}</b></span></p>` : `<form id="qj" class="eg-join"><input class="inp" id="qjn" maxlength="40" placeholder="Adın" value="${esc(store.get('gp_name', ''))}"><button class="btn">Katıl</button></form>`}
        ${board()}${hostBar}`;
    } else if (z.phase === 'q' || z.phase === 'reveal'){
      const rev = z.phase === 'reveal';
      el.innerHTML = `<div class="eg-qhead"><small>Soru ${z.qi + 1} / ${z.n}${rev ? '' : ` · ${z.answered} / ${(z.players || []).length} cevapladı`}</small><h2>${esc(z.q)}</h2>${rev ? '' : `<div class="eg-timer"><i id="qT"></i></div>`}</div>
        <div class="eg-ans">${z.opts.map((o, i) => `<button class="eg-a ${z.mine === i ? 'mine' : ''} ${rev ? (i === z.correct ? 'ok' : 'no') : ''}" style="--c:${QCOL[i]}" data-ans="${i}" ${!z.joined || z.mine >= 0 || rev ? 'disabled' : ''}>
          <span class="sh2">${QSHAPE[i]}</span><span>${esc(o)}</span>${rev ? `<em>${z.counts[i]}</em>` : ''}</button>`).join('')}</div>
        ${!rev && z.mine >= 0 ? `<p class="hint" style="justify-content:center">${icon('check')}<span>Cevabın alındı, diğerleri bekleniyor…</span></p>` : ''}
        ${rev && z.joined ? `<p class="eg-res ${z.mine === z.correct ? 'ok' : 'no'}">${z.mine === z.correct ? 'Doğru! 🎉' : z.mine < 0 ? 'Süre doldu' : 'Yanlış'}</p>` : ''}
        ${rev ? board() : ''}${hostBar}`;
    } else {
      const top = (z.players || []).slice(0, 3);
      el.innerHTML = `<div class="eg-qhead"><small>${esc(z.pack)}</small><h2>Sonuçlar</h2></div>
        <div class="eg-podium">${top.map((p, i) => `<div class="p${i + 1}"><span>${['🥇', '🥈', '🥉'][i]}</span><b>${esc(p.name)}</b><small>${p.score} puan</small></div>`).join('')}</div>${board()}
        <div class="eg-host"><button class="btn" id="qAgain">Yeni yarışma</button></div>`;
      $('#qAgain').onclick = async () => { if (z.host) await egPost('quiz.end'); await egLoad(); last = ''; draw(); };
    }
    const qj = $('#qj'); if (qj) qj.onsubmit = async e => { e.preventDefault(); const n = $('#qjn').value.trim(); if (!n) return; store.set('gp_name', n); await egPost('quiz.join', {}); last = ''; draw(); };
    $$('[data-ans]').forEach(b => b.onclick = async () => { $$('[data-ans]').forEach(x => x.disabled = true); b.classList.add('mine'); if (navigator.vibrate) navigator.vibrate(15); await egPost('quiz.answer', {choice: +b.dataset.ans}).catch(() => {}); last = ''; draw(); });
    const nx = $('#qNext'); if (nx) nx.onclick = async () => { await egPost('quiz.next'); last = ''; draw(); };
    const en = $('#qEnd'); if (en) en.onclick = async () => { if (await ask({title: 'Yarışma kapatılsın mı?', msg: 'Puanlar silinir.', ok: 'Kapat', danger: true})){ await egPost('quiz.end'); last = ''; draw(); } };
  };
  view.innerHTML = pageHead('trophy', 'Bilgi yarışması') + `<div id="qz" class="eg-quiz"></div>`;
  draw();
  every(1000, async () => { await egLoad(); draw(); const t = $('#qT'), z = EG.st.quiz; if (t && z && z.deadline) t.style.width = Math.max(0, Math.min(100, 100 * (z.deadline - srvNow()) / 20000)) + '%'; });
}

// ---------- Oyunlar ----------
const GAMES = [['2048', '2048', 'grid', '#C28B1E', 'Kaydır, aynı sayıları birleştir'], ['sudoku', 'Sudoku', 'hash', '#3E63DD', '1–9 arası, kolay seviye'], ['hafiza', 'Hafıza', 'cards', '#D6409F', 'Eşleri bul, az hamlede bitir']];
function egScoreList(g){
  const l = (EG.st.scores || {})[g] || [];
  return l.length ? `<div class="group">${l.slice(0, 5).map((s, i) => `<div class="cell"><span class="eg-qn">${i + 1}</span><span class="ct"><b>${esc(s.name)}</b></span><span class="v">${g === 'sudoku' ? fmtTime(s.score) : g === 'hafiza' ? s.score + ' hamle' : s.score}</span></div>`).join('')}</div>` : '<p class="hint">Henüz skor yok. İlk sen ol!</p>';
}
async function egSubmit(g, score){
  try{ await egPost('score', {game: g, score}); }catch(e){ return; }
  const l = (EG.st.scores || {})[g] || [], i = l.findIndex(s => s.name === egName() && s.score === score);
  toast(i === 0 ? 'Yeni rekor! 🏆' : i > 0 ? `Skor tablosunda ${i + 1}. sıradasın` : 'Skor kaydedildi', 2600, 'trophy');
}
function egGames(){
  view.innerHTML = pageHead('gamepad', 'Oyunlar', '', 'İnternetsiz oyunlar. Skorlar bu ağdaki herkesle paylaşılır.') +
    `<div class="eg-hub">${GAMES.map(([k, t, ic, c, d]) => `<a class="eg-tile" href="#/eglence/oyun/${k}" style="--c:${c}"><span class="ib">${icon(ic)}</span><b>${t}</b><small>${d}</small></a>`).join('')}</div>` +
    GAMES.map(([k, t]) => `<div class="sh"><h2>${t} · en iyiler</h2></div>${egScoreList(k)}`).join('');
}
function egGame(g){
  const meta = GAMES.find(x => x[0] === g); if (!meta) return notFound();
  setTitle(meta[1]);
  view.innerHTML = pageHead(meta[2], meta[1], '', null, `<button class="btn sm gray" id="gNew">${icon('refresh')} Yeni oyun</button>`) + `<div id="game" class="eg-game"></div><div class="sh"><h2>En iyiler</h2></div><div id="gTop">${egScoreList(g)}</div>`;
  const done = async s => { await egSubmit(g, s); $('#gTop').innerHTML = egScoreList(g); };
  const start = () => (g === '2048' ? game2048 : g === 'sudoku' ? gameSudoku : gameMemory)($('#game'), done);
  $('#gNew').onclick = start; start();
}
function game2048(el, done){
  let b = Array(16).fill(0), score = 0, over = false;
  const add = () => { const e = b.map((v, i) => v ? -1 : i).filter(i => i >= 0); if (e.length) b[e[Math.floor(Math.random() * e.length)]] = Math.random() < .9 ? 2 : 4; };
  const draw = () => { el.innerHTML = `<div class="g2-top"><span>Puan <b>${score}</b></span>${over ? '<b class="g-over">Oyun bitti</b>' : ''}</div><div class="g2" tabindex="0" aria-label="2048 tahtası; ok tuşlarıyla ya da kaydırarak oyna">${b.map(v => `<i class="v${Math.min(v, 4096)}">${v || ''}</i>`).join('')}</div>`; bind(); };
  const line = a => { const f = a.filter(Boolean); for (let i = 0; i < f.length - 1; i++) if (f[i] === f[i + 1]){ f[i] *= 2; score += f[i]; f.splice(i + 1, 1); } while (f.length < 4) f.push(0); return f; };
  const move = d => { if (over) return; const old = b.join();
    for (let i = 0; i < 4; i++){
      const idx = [0, 1, 2, 3].map(j => d === 'l' ? i * 4 + j : d === 'r' ? i * 4 + 3 - j : d === 'u' ? j * 4 + i : (3 - j) * 4 + i);
      const r = line(idx.map(k => b[k])); idx.forEach((k, j) => b[k] = r[j]);
    }
    if (b.join() !== old){ add(); if (!canMove()){ over = true; done(score); } draw(); } };
  const canMove = () => b.some(v => !v) || b.some((v, i) => (i % 4 < 3 && v === b[i + 1]) || (i < 12 && v === b[i + 4]));
  const bind = () => { const g = $('.g2', el); let x0, y0;
    g.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, {passive: true});
    g.addEventListener('touchmove', e => e.preventDefault(), {passive: false});
    g.addEventListener('touchend', e => { const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; if (Math.max(Math.abs(dx), Math.abs(dy)) > 24) move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'r' : 'l') : (dy > 0 ? 'd' : 'u')); });
  };
  const key = e => { const m = {ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'u', ArrowDown: 'd'}[e.key]; if (m && el.isConnected && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)){ e.preventDefault(); move(m); } };
  document.addEventListener('keydown', key); S.ios.push({disconnect: () => document.removeEventListener('keydown', key)});
  add(); add(); draw();
}
function gameSudoku(el, done){
  // çözülebilir tam tahta üret, sonra 45 hücre boşalt (kolay)
  const full = Array(81).fill(0);
  const ok = (a, i, v) => { const r = Math.floor(i / 9), c = i % 9, br = r - r % 3, bc = c - c % 3;
    for (let k = 0; k < 9; k++) if (a[r * 9 + k] === v || a[k * 9 + c] === v || a[(br + Math.floor(k / 3)) * 9 + bc + k % 3] === v) return false; return true; };
  const fill = i => { if (i === 81) return true; const vs = [1, 2, 3, 4, 5, 6, 7, 8, 9].sort(() => Math.random() - .5);
    for (const v of vs) if (ok(full, i, v)){ full[i] = v; if (fill(i + 1)) return true; full[i] = 0; } return false; };
  fill(0);
  const given = full.slice(); [...Array(81).keys()].sort(() => Math.random() - .5).slice(0, 45).forEach(i => given[i] = 0);
  const cur = given.slice(); let sel = given.indexOf(0), t0 = Date.now(), fin = false;
  const draw = () => { el.innerHTML = `<div class="g2-top"><span>Süre <b id="sdT">${fmtTime((Date.now() - t0) / 1000)}</b></span>${fin ? '<b class="g-win">Tebrikler! 🎉</b>' : ''}</div>
    <div class="sd">${cur.map((v, i) => { const r = Math.floor(i / 9), c = i % 9, bad = v && !given[i] && v !== full[i];
      return `<button class="${given[i] ? 'gv' : ''} ${i === sel ? 'sel' : ''} ${bad ? 'bad' : ''} ${c % 3 === 2 && c < 8 ? 'br' : ''} ${r % 3 === 2 && r < 8 ? 'bb' : ''}" data-c="${i}" aria-label="Satır ${r + 1} sütun ${c + 1}">${v || ''}</button>`; }).join('')}</div>
    <div class="sd-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-n="${n}">${n}</button>`).join('')}<button data-n="0" aria-label="Sil">${icon('x')}</button></div>`;
    $$('[data-c]', el).forEach(b => b.onclick = () => { sel = +b.dataset.c; draw(); });
    $$('[data-n]', el).forEach(b => b.onclick = () => put(+b.dataset.n)); };
  const put = n => { if (fin || sel < 0 || given[sel]) return; cur[sel] = n;
    if (cur.every((v, i) => v === full[i])){ fin = true; done(Math.round((Date.now() - t0) / 1000)); } draw(); };
  const key = e => { if (!el.isConnected || /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
    if (/^[1-9]$/.test(e.key)) put(+e.key); else if (e.key === 'Backspace' || e.key === 'Delete') put(0);
    else { const m = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9}[e.key]; if (m){ e.preventDefault(); sel = Math.max(0, Math.min(80, sel + m)); draw(); } } };
  document.addEventListener('keydown', key); S.ios.push({disconnect: () => document.removeEventListener('keydown', key)});
  every(1000, () => { const t = $('#sdT'); if (t && !fin) t.textContent = fmtTime((Date.now() - t0) / 1000); });
  draw();
}
function gameMemory(el, done){
  const E = ['⚓', '🐬', '🐙', '🦀', '🐳', '⛵', '🧭', '🌊'];
  const cards = [...E, ...E].sort(() => Math.random() - .5).map(e => ({e, open: false, ok: false}));
  let first = -1, lock = false, moves = 0;
  const draw = () => { const fin = cards.every(c => c.ok);
    el.innerHTML = `<div class="g2-top"><span>Hamle <b>${moves}</b></span>${fin ? '<b class="g-win">Bitti! 🎉</b>' : ''}</div><div class="mm">${cards.map((c, i) => `<button class="${c.open || c.ok ? 'open' : ''} ${c.ok ? 'ok' : ''}" data-m="${i}" aria-label="${c.open || c.ok ? c.e : 'Kapalı kart'}"><span>${c.open || c.ok ? c.e : ''}</span></button>`).join('')}</div>`;
    $$('[data-m]', el).forEach(b => b.onclick = () => flip(+b.dataset.m)); };
  const flip = i => { const c = cards[i]; if (lock || c.open || c.ok) return; c.open = true;
    if (first < 0){ first = i; draw(); return; }
    moves++; const a = cards[first]; first = -1;
    if (a.e === c.e){ a.ok = c.ok = true; a.open = c.open = false; draw(); if (cards.every(x => x.ok)) done(moves); }
    else { lock = true; draw(); setTimeout(() => { a.open = c.open = false; lock = false; draw(); }, 800); } };
  draw();
}

// ---------- Fotoğraf duvarı ----------
function egWall(){
  const all = []; S.lib.photos.forEach(a => a.photos.forEach(p => all.push(Object.assign({album: a.name}, p))));
  S.lib.uploads.filter(f => /^(jpe?g|png|webp|gif)$/i.test(f.ext || '')).forEach(f => all.push({path: f.path, name: f.name, album: 'Yüklenenler', mtime: f.mtime}));
  if (!all.length){ view.innerHTML = pageHead('images', 'Fotoğraf duvarı') + emptyBox('images', 'Fotoğraf yok', folderHint(D('photos'))); return; }
  let mode = store.get('gp_wallmode', 'new');
  const order = () => mode === 'top' ? [...all].sort((a, b) => ((EG.st.likes || {})[b.path] || 0) - ((EG.st.likes || {})[a.path] || 0)) : mode === 'rnd' ? [...all].sort(() => Math.random() - .5) : [...all].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  let list = order(), i = 0;
  view.innerHTML = pageHead('images', 'Fotoğraf duvarı', `${all.length} fotoğraf`, null, `<button class="btn sm" id="wGo">${icon('expand')} Tam ekran</button>`) +
    `<div class="seg-c" style="margin-bottom:16px">${[['new', 'En yeni'], ['top', 'En beğenilen'], ['rnd', 'Karışık']].map(([k, l]) => `<button type="button" class="${mode === k ? 'on' : ''}" data-wm="${k}">${l}</button>`).join('')}</div>
    <div class="eg-wall" id="wall"><img class="im ok" id="wImg" alt=""><div class="eg-wcap"><span id="wCap"></span><button class="eg-like" id="wLike" aria-label="Beğen">${icon('heart')}<em id="wN"></em></button></div>
      <button class="lb-nav l" id="wPrev" aria-label="Önceki">${icon('left')}</button><button class="lb-nav r" id="wNext" aria-label="Sonraki">${icon('right')}</button></div>
    <p class="hint">${icon('info')}<span>Laptopu televizyona bağlayıp tam ekran yap: fotoğraflar 6 saniyede bir değişir. Beğendiğine kalp bırak; "En beğenilen" ile haftanın fotoğrafını bul.</span></p>`;
  const show = () => { const p = list[i]; if (!p) return; const img = $('#wImg'); if (!img) return;
    img.style.opacity = 0; setTimeout(() => { img.src = thumbURL(p.path, true); img.onload = () => img.style.opacity = 1; }, 180);
    $('#wCap').innerHTML = `<b>${esc(p.album)}</b> · ${esc(p.name)}`; $('#wN').textContent = ((EG.st.likes || {})[p.path] || '') + ''; $('#wLike').classList.toggle('on', !!(EG.st.mylikes || []).includes(p.path)); };
  const step = d => { i = (i + d + list.length) % list.length; show(); };
  $('#wPrev').onclick = () => step(-1); $('#wNext').onclick = () => step(1);
  $('#wLike').onclick = async () => { await egPost('like', {path: list[i].path}); show(); };
  $$('[data-wm]').forEach(b => b.onclick = () => { mode = b.dataset.wm; store.set('gp_wallmode', mode); list = order(); i = 0; $$('[data-wm]').forEach(x => x.classList.toggle('on', x === b)); show(); });
  $('#wGo').onclick = () => { const w = $('#wall'); (w.requestFullscreen || w.webkitRequestFullscreen || (() => {})).call(w); };
  show();
  every(6000, () => step(1));
}

// Laptop sayfası yenilenirse ortak müzik hoparlörü kaldığı yerden sürer
setTimeout(() => { if (isLocal && S.info && acc().general) egLoad().then(() => { if (EG.st && EG.st.jb && EG.st.jb.speaker && !EG.jbTimer) egJbSpeaker(true); }); }, 2500);

// ---------- Salon / TV ekranı: yemekhanedeki televizyon için kendiliğinden dönen pano ----------
function renderSalon(){
  document.body.classList.add('salon-on');
  const photos = []; S.lib.photos.forEach(a => a.photos.forEach(p => photos.push({path: p.path, album: a.name})));
  photos.sort(() => Math.random() - .5);
  let pi = 0, posts = [], wl = null;
  view.innerHTML = `<div class="sl">
    <div class="sl-a"><div class="sl-clock"><b id="slT"></b><span id="slD"></span></div><div id="slGm"></div><div id="slCd"></div><div id="slNote"></div><div id="slPosts"></div></div>
    <div class="sl-b"><div class="sl-ph">${photos.length ? `<img id="slImg" alt=""><span id="slCap"></span>` : `<div class="sl-ph0">${icon('anchor')}<b>Anchorbox</b></div>`}</div><div id="slLive"></div>
      <div class="sl-qr"><div class="qrbox" id="slQr"></div><div><b>Telefonla bağlan</b><span id="slUrl"></span><small>Aynı Wi-Fi'ye bağlan, kamerayla okut</small></div></div></div>
    <button class="ibtn sm sl-x" id="slX" aria-label="Salon ekranından çık">${icon('x')}</button></div>`;
  const clock = () => { const t = $('#slT'); if (!t) return; const n = gmNow(); t.textContent = gmHM(n); $('#slD').textContent = gmDay(n) + (gmClock() ? ' · ' + gmOff(gmClock().offset) : ''); };
  const draw = () => {
    const st = EG.st || {}, cds = (st.countdowns || []).filter(c => c.at > srvNow() / 1000).slice(0, 2), today = egToday();
    $('#slCd').innerHTML = cds.map(c => `<div class="sl-cd"><small>${esc(c.title)}</small><b>${egCdText(c.at)}</b></div>`).join('');
    $('#slNote').innerHTML = st.salon || isLocal ? `<div class="sl-note ${isLocal ? 'ed' : ''}" id="slNoteB">${st.salon ? `<small>Not</small><p>${esc(st.salon)}</p>` : `<small>Not</small><p class="mut">Günün menüsü, nöbet listesi, hatırlatma… Yazmak için dokun.</p>`}</div>` : '';
    const nb = $('#slNoteB'); if (nb && isLocal) nb.onclick = () => { openSheet(`<h3>Salon notu</h3><form id="snf" class="eg-form"><textarea class="inp" id="snt" rows="6" maxlength="600" placeholder="Bugün öğlen: mercimek çorbası, pilav, tavuk sote">${esc(st.salon || '')}</textarea><button class="btn block">Kaydet</button></form>`);
      $('#snf').onsubmit = async e => { e.preventDefault(); await egPost('salon.set', {q: $('#snt').value}); closeSheet(); draw(); }; };
    const pin = posts.filter(p => p.pinned).slice(0, 2), rec = posts.filter(p => !p.pinned).slice(0, 3);
    $('#slPosts').innerHTML = [...pin, ...rec].map(p => `<div class="sl-post ${p.pinned ? 'pin' : ''}">${p.pinned ? icon('pin') : ''}<div><b>${esc(p.name)}</b><p>${esc(p.text)}</p></div></div>`).join('');
    const live = [];
    today.forEach(b => live.push(`<div class="sl-l pink">${icon('cake')}<span>İyi ki doğdun <b>${esc(b.name)}</b>!</span></div>`));
    if (st.party && st.party.active) live.push(`<div class="sl-l red">${icon('popcorn')}<span>Film gecesi: <b>${esc(st.party.title)}</b></span></div>`);
    if (st.quiz && st.quiz.active && st.quiz.phase !== 'end') live.push(`<div class="sl-l orange">${icon('trophy')}<span>Bilgi yarışması sürüyor · Eğlence'den katıl</span></div>`);
    if (st.jb && st.jb.now) live.push(`<div class="sl-l purple">${icon('music')}<span>Çalıyor: <b>${esc(trackName(st.jb.now.title))}</b> · ${esc(st.jb.now.by)}</span></div>`);
    $('#slLive').innerHTML = live.join('');
    const g = GM.st, gx = [];
    if (g){ const a = (g.anons || [])[0], c = gmNextChange(), v = g.voyage || {}, p = g.pos, dist = p && p.dist != null ? p.dist : v.left, eta = (p && p.eta) || v.eta;
      if (a && gmNow() / 1000 - a.at < 12 * 3600) gx.push(`<div class="sl-l red">${icon('megaphone')}<span><b>${esc(a.text)}</b></span></div>`);
      if (c && c.at * 1000 - gmNow() < 36 * 3600000) gx.push(`<div class="sl-l orange">${icon('clock')}<span>Saat ${gmDelta(c.delta)} alınacak: <b>${esc(gmDayWord(c.at * 1000))} ${gmHM(c.at * 1000)}</b></span></div>`);
      if (v.to) gx.push(`<div class="sl-voy"><small>${v.from ? esc(v.from) + ' → ' : ''}${esc(v.to)}</small><div>${dist ? `<span><b>${Math.round(dist).toLocaleString('tr-TR')}</b> mil</span>` : ''}${eta ? `<span>ETA <b>${gmHM(eta * 1000)}</b> ${esc(gmDayWord(eta * 1000))}</span>` : ''}${p ? `<span><b>${p.sog.toFixed(1)}</b> kn</span>` : ''}</div>${v.weather ? `<p>${esc(v.weather)}</p>` : ''}</div>`); }
    $('#slGm').innerHTML = gx.join('');
    const u = connectURL() || location.origin; if ($('#slUrl').textContent !== u){ $('#slUrl').textContent = u; $('#slQr').innerHTML = qrSVG(u + '/'); }
  };
  const photo = () => { if (!photos.length) return; const p = photos[pi++ % photos.length], img = $('#slImg'); if (!img) return;
    img.style.opacity = 0; setTimeout(() => { img.src = thumbURL(p.path, true); img.onload = () => img.style.opacity = 1; $('#slCap').textContent = p.album; }, 400); };
  const load = async () => { await Promise.all([egLoad(), gmLoad(true)]); if (S.info && S.info.board_on) try{ posts = (await api('/api/board')).posts || []; }catch(e){} draw(); };
  const exit = () => { location.hash = '#/eglence'; };
  $('#slX').onclick = exit;
  const key = e => { if (e.key === 'Escape') exit(); }; document.addEventListener('keydown', key);
  try{ if (navigator.wakeLock) navigator.wakeLock.request('screen').then(w => wl = w).catch(() => {}); }catch(e){}
  S.ios.push({disconnect: () => { document.removeEventListener('keydown', key); document.body.classList.remove('salon-on'); try{ if (wl) wl.release(); }catch(e){} }});
  clock(); photo(); load();
  every(1000, () => { clock(); $$('.sl-cd b').forEach((b, i) => { const c = (EG.st.countdowns || []).filter(x => x.at > srvNow() / 1000)[i]; if (c) b.textContent = egCdText(c.at); }); });
  every(12000, photo); every(15000, () => { if ($('#sheet').hidden) load(); });
}
