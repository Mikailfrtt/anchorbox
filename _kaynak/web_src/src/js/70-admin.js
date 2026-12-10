// ---------- Dönüştür (yalnız laptop) ----------
function reasonText(it){
  const i = it.info || {}, r = [];
  if (i.vcodec && i.vcodec !== 'h264') r.push(i.vcodec.toUpperCase() + ' görüntü');
  if (i.pix_fmt && /10|12/.test(i.pix_fmt)) r.push('10-bit');
  if (i.color_trc === 'smpte2084' || i.color_trc === 'arib-std-b67') r.push('HDR → SDR (renk eşleme)');
  if (i.h > 1088) r.push(i.h + 'p → 1080p');
  if (i.acodec && !['aac','mp3'].includes(i.acodec)) r.push(i.acodec.toUpperCase() + ' ses');
  if (i.astream >= 0 && !i.afirst) r.push((i.alang === 'tur' ? 'Türkçe' : 'Seçilen') + ' ses öne alınacak');
  if (!['mp4','m4v'].includes(it.ext)) r.push(it.ext.toUpperCase() + ' → MP4');
  if (i.subs_text && i.subs_text.length) r.push(i.subs_text.length + ' gömülü altyazı çıkarılacak');
  if (i.subs_img) r.push(i.subs_img + ' resim altyazı (çıkarılamaz)');
  return r.join(' · ');
}
function renderConvert(){
  view.innerHTML = pageHead('convert', 'Dönüştür', '', "Telefon tarayıcısının oynatamadığı filmleri (MKV, x265, AC3/DTS ses…) bir kerelik MP4'e çevirir. Gömülü altyazıları <code>.srt</code> olarak çıkarır, Türkçe sesi öne alır. Orijinaller silinmez, <code>_Orijinaller</code> klasörüne taşınır.") +
    `<div id="cv">${skeleton()}</div>`;
  const sel = new Set();
  const draw = st => {
    const el = $('#cv'); if (!el) return;
    if (!st.ffmpeg || !st.ffprobe){ el.innerHTML = `<div class="warn">${icon('alert')}<div>ffmpeg bulunamadı. Portal klasöründeki <code>Program</code> klasörü silinmiş olabilir.</div></div>`; return; }
    const items = st.items || [];
    const cnt = s => items.filter(x => x.status === s).length;
    const todo = items.filter(x => x.status === 'remux' || x.status === 'transcode');
    const busy = !!st.current || (st.queue || []).length > 0;
    const gpu = st.nvenc === 1 ? '✓ Ekran kartı (NVENC) kullanılıyor, hızlı' : st.nvenc === -1 ? 'Ekran kartı kullanılamıyor, işlemciyle (daha yavaş)' : 'Ekran kartı ilk dönüştürmede denenecek';
    const c = st.current;
    el.innerHTML = `
      <div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button class="btn" id="cscan" ${st.probing ? 'disabled' : ''}>${icon('search')} ${items.length ? 'Yeniden tara' : 'Filmleri tara'}</button>
        <button class="btn ghost" id="cposter">${icon('camera')} Eksik afişleri oluştur</button>
        ${busy ? `<button class="btn danger" id="ccancel">Durdur</button>` : ''}
        <span class="hint" style="margin:0 0 0 auto">${gpu}</span></div>
        ${st.probing ? `<div class="bigbar"><i style="width:${st.total ? (100 * st.probed / st.total).toFixed(1) : 0}%"></i></div><div class="hint">${st.probed} / ${st.total} dosya inceleniyor…</div>` : ''}
        ${items.length ? `<div class="chips"><span class="chip ok"><b>${cnt('ok')}</b> Hazır</span><span class="chip fix"><b>${cnt('remux')}</b> Hızlı düzeltme</span><span class="chip tr"><b>${cnt('transcode')}</b> Dönüştürülmeli</span>${cnt('done') ? `<span class="chip ok"><b>${cnt('done')}</b> Tamamlandı</span>` : ''}${cnt('error') ? `<span class="chip bad"><b>${cnt('error')}</b> Okunamadı</span>` : ''}</div>` : ''}
      </div>
      ${c ? `<div class="card" style="margin-top:14px;border-color:var(--gold)"><h3>${icon(c.kind === 'poster' ? 'camera' : 'convert')} ${esc(c.title)}</h3>
        <div class="hint" style="margin-top:0">${esc(c.step)}${c.speed ? ` · ${c.speed.toFixed(1)}x hız` : ''}${c.eta ? ` · yaklaşık ${fmtDur(c.eta)} kaldı` : ''}</div>
        ${c.kind === 'convert' ? `<div class="bigbar"><i style="width:${(c.pct || 0).toFixed(1)}%"></i></div><div class="hint">%${Math.floor(c.pct || 0)}${(st.queue || []).length ? ` · sırada ${(st.queue || []).length} iş daha` : ''}</div>` : ''}
        <div class="hint">Dönüştürme sırasında laptop prizde olsun. Sayfayı kapatsan da devam eder.</div></div>` : ''}
      ${todo.length ? `<div class="sh"><h2>Düzeltilecekler</h2><span class="cnt">${todo.length}</span></div>
        <div class="actions" style="margin-top:0"><button class="btn" id="call" ${busy ? 'disabled' : ''}>Hepsini dönüştür</button><button class="btn ghost" id="csel" ${busy ? 'disabled' : ''}>Seçilenleri dönüştür</button></div>
        <div class="fgroup">${todo.map(it => `<label class="citem"><input type="checkbox" data-p="${esc(it.path)}" ${sel.has(it.path) ? 'checked' : ''}>
          <div class="ct"><b>${esc(it.title)}</b><span>${esc(reasonText(it))} · ${fmtSize(it.size)}</span></div>
          <span class="pill ${it.status === 'remux' ? 'fix' : 'tr'}">${it.status === 'remux' ? 'Hızlı (saniyeler)' : 'Dönüştürme (dakikalar)'}</span></label>`).join('')}</div>`
        : (items.length && !st.probing ? `<div class="card" style="margin-top:14px;display:flex;gap:10px;align-items:center">${icon('check')} Bütün filmler telefonda oynamaya hazır.</div>` : '')}
      ${(st.results || []).length ? `<div class="sh"><h2>Son işler</h2></div><div class="fgroup">${st.results.slice(0, 15).map(r => `<div class="citem"><div class="ct"><b>${esc(r.title)}</b><span>${esc(r.msg)}</span></div><span class="pill ${r.ok ? 'done' : 'bad'}">${r.kind === 'poster' ? 'Afiş' : 'Video'} · ${r.ok ? 'Tamam' : 'Hata'}</span></div>`).join('')}</div>` : ''}
      ${st.originals ? `<div class="warn" style="margin-top:16px">${icon('folder')}<div><b>_Orijinaller</b> klasöründe ${fmtSize(st.originals)} orijinal dosya var. Yeni dosyaları izleyip kontrol ettikten sonra bu klasörü silerek yer açabilirsin.<br><code>${esc(st.originals_dir)}</code></div></div>` : ''}
      ${!items.length && !st.probing ? emptyBox('convert', 'Henüz taranmadı', '"Filmleri tara" ile hangi filmlerin telefonda oynamayacağını bul.') : ''}`;
    $$('input[data-p]', el).forEach(cb => cb.onchange = () => cb.checked ? sel.add(cb.dataset.p) : sel.delete(cb.dataset.p));
    const on = (id, fn) => { const b = $('#' + id); if (b) b.onclick = fn; };
    on('cscan', async () => { await api('/api/convert/scan', {method: 'POST'}); tick(); });
    on('cposter', async () => { const r = await api('/api/convert/posters', {method: 'POST'}); toast(r.queued ? `${r.queued} afiş sıraya alındı` : 'Eksik afiş yok'); tick(); });
    on('ccancel', async () => { if (await ask({title: 'Dönüştürme durdurulsun mu?', msg: 'Yarım kalan dosya silinir, orijinal yerinde kalır.', ok: 'Durdur', danger: true})){ await api('/api/convert/cancel', {method: 'POST'}); tick(); } });
    on('call', async () => { const r = await api('/api/convert/start', {json: {all: true}}); toast(`${r.queued} dosya sıraya alındı`); tick(); });
    on('csel', async () => { if (!sel.size) return toast('Önce listeden seç'); const r = await api('/api/convert/start', {json: {paths: [...sel]}}); sel.clear(); toast(`${r.queued} dosya sıraya alındı`); tick(); });
  };
  let lastBusy = false;
  const tick = async () => {
    try{
      const st = await api('/api/convert/status');
      const busy = !!st.current || (st.queue || []).length > 0 || st.probing;
      if (lastBusy && !busy) await loadLib(true);
      lastBusy = busy;
      if (!document.activeElement || !document.activeElement.matches('input[data-p]')) draw(st);
    }catch(e){}
  };
  tick(); every(1500, tick);
}

// ---------- Ayarlar (yalnız laptop) ----------
async function renderSettings(){
  view.innerHTML = pageHead('gear', 'Ayarlar', '', 'Bu sayfa yalnızca laptopta görünür. Laptop her zaman şifresiz girer.') + `<div id="sv">${skeleton()}</div>`;
  let s, sys = {}, bk = {};
  try{ s = await api('/api/admin/settings'); }catch(e){ $('#sv').innerHTML = emptyBox('gear', 'Ayarlar açılamadı', esc(e.message)); return; }
  try{ [sys, bk] = await Promise.all([api('/api/admin/system'), api('/api/admin/backup')]); }catch(e){}
  const sw = (id, on) => `<label class="sw"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><i></i></label>`;
  const secs = s.sections || [];
  const used = s.disk_total ? Math.round(100 * (1 - s.disk_free / s.disk_total)) : 0;
  $('#sv').innerHTML = `<div class="cards">
    <div class="card"><h3>${icon('lock')}Güvenlik</h3>
      <div class="setrow"><div class="sl"><b>Portal şifresi</b><span>${s.pin_set ? '✓ Ayarlı. Şifre güvenli saklandığı için görüntülenemez; değiştirmek için yenisini yaz.' : 'Şu an kapalı: portal herkese açık. Ortak Wi-Fi\'da şifre koymanı öneririm.'} (6–20 karakter)</span></div><input class="inp" id="spin" type="password" autocomplete="new-password" placeholder="${s.pin_set ? 'Yeni şifre' : 'Kapalı'}" style="width:170px"></div>
      <div class="setrow"><div class="sl"><b>Belgeler ve Araçlar şifresi</b><span>${s.docs_pin_set ? '✓ Ayarlı. ' : ''}Belgeler ve Araçlar için ayrı şifre. Film izleyenler bu bölümleri göremez.</span></div><input class="inp" id="sdpin" type="password" autocomplete="new-password" placeholder="${s.docs_pin_set ? 'Yeni şifre' : 'Kapalı'}" style="width:170px"></div>
      <div class="actions" style="margin-bottom:0"><button class="btn" id="spsave">Şifreleri kaydet</button>${s.pin_set ? '<button class="btn ghost" id="spoff">Portal şifresini kaldır</button>' : ''}${s.docs_pin_set ? '<button class="btn ghost" id="sdoff">Belgeler şifresini kaldır</button>' : ''}</div></div>
    <div class="card"><h3>${icon('upload')}Yükleme ve pano</h3>
      <div class="setrow"><div class="sl"><b>Telefonlardan yükleme</b><span>Kapatırsan Yükle sekmesi telefonlarda görünmez.</span></div>${sw('sup', s.uploads_on)}</div>
      <div class="setrow"><div class="sl"><b>Dosya başına üst sınır</b><span>Tek bir dosyanın en büyük boyutu (GB).</span></div><input class="inp" id="smax" type="number" min="0.1" step="0.5" value="${(s.upload_max_mb / 1024).toFixed(1).replace(/\.0$/, '')}" style="width:110px"></div>
      <div class="setrow"><div class="sl"><b>En az boş alan</b><span>Laptop diskinde bundan az yer kalırsa yükleme durur (GB). Şu an boş: ${fmtSize(s.disk_free)} / ${fmtSize(s.disk_total)}</span><div class="meter"><i style="width:${used}%"></i></div></div><input class="inp" id="sfree" type="number" min="0" step="1" value="${s.min_free_gb}" style="width:110px"></div>
      <div class="setrow"><div class="sl"><b>Pano</b><span>Mesaj ve duyuru panosu.</span></div>${sw('sboard', s.board_on)}</div>
      <div class="setrow"><div class="sl"><b>Uyku engelleme</b><span>Portal açıkken laptop kendi kendine uykuya geçmez.</span></div>${sw('sawake', s.keep_awake)}</div>
    </div>
    ${sys.windows ? `<div class="card"><h3>${icon('gauge')}Laptop</h3>
      <div class="setrow"><div class="sl"><b>Windows açılınca portalı başlat</b><span>Laptop açılınca portal kendiliğinden çalışır (pencere açmadan, saat yanındaki çapa simgesinde). Kimse unutmaz.</span></div>${sw('sauto', sys.autostart)}</div>
      <div class="setrow"><div class="sl"><b>Kapak kapanınca uyumasın (fişe takılıyken)</b><span>Kapak kapalıyken de telefonlar bağlı kalır. Yalnızca fişe takılıyken geçerli; pildeyken Windows'un ayarı değişmez, pil korunur.${sys.lid < 0 ? ' (Şu anki ayar okunamadı.)' : ''}</span></div>${sw('slid', sys.lid === 0)}</div></div>` : ''}
    <div class="card"><h3>${icon('download')}Yedekleme</h3>
      <p class="lead" style="margin:0 0 8px">Ayarlar, pano mesajları, kaldığın yer kayıtları, Aktar ayarları${(bk.items || []).some(x => x.startsWith('android_imza')) ? ' ve <b>Android uygulamasının imza anahtarı</b>' : ''} bir USB belleğe kopyalanır. Filmler, fotoğraflar gibi içerik yedeklenmez. Laptop bozulursa portal bu yedekle aynen kurulur.</p>
      <div class="bk-drives">${(bk.drives || []).map(d => `<button class="btn ${d.kind === 'usb' ? '' : 'ghost'} sm" data-bk="${esc(d.path)}">${icon(d.kind === 'usb' ? 'download' : 'drive')}${d.kind === 'usb' ? 'USB' : 'Disk'} ${esc(d.path)} · ${fmtSize(d.free)} boş</button>`).join('') || '<p class="hint">Sürücü bulunamadı.</p>'}</div>
      ${(bk.drives || []).some(d => d.kind === 'usb') ? '' : `<p class="hint">${icon('info')}<span>USB bellek takılı görünmüyor. Takıp sayfayı yenile; laptopun kendi diskine yedek almak laptop bozulursa işe yaramaz.</span></p>`}
      <div id="bkRes"></div></div>
    <div class="card"><h3>${icon('drive')}Ek klasörler (SSD, harici disk)</h3>
      <p class="lead" style="margin:0 0 6px">Başka bir diskteki klasörü portalın bir bölümüne bağla. İçindekiler laptoptakilerle aynı listede görünür.</p>
      ${(s.sources || []).map(x => `<div class="src"><span class="dot ${x.online ? 'on' : 'off'}" title="${x.online ? 'Bağlı' : 'Bağlı değil'}"></span>
        <div class="sp"><b>${esc(x.label)} → ${esc(x.section)}</b><span>${esc(x.path)}${x.online ? '' : ' · bağlı değil (SSD takılı mı?)'}</span></div>
        <button class="btn sm danger" data-rm="${esc(x.id)}">Kaldır</button></div>`).join('') || '<p class="hint">Henüz ek klasör yok.</p>'}
      <div class="actions" style="margin-bottom:0"><button class="btn" id="sadd">${icon('plus')} Klasör ekle</button></div></div>
    <div class="card"><h3>${icon('moon')}Görünüm</h3>
      <div class="setrow"><div class="sl"><b>Gece modu</b><span>Kırmızı/kehribar tonlu, düşük parlaklık. Bu cihazda saklanır; gece vardiyasında gözü yormaz.</span></div>${sw('snight', themeNow() === 'night')}</div></div>
    <div class="card"><h3>${icon('anchor')}Bilgi</h3>
      <p class="hint" style="margin-top:6px">Portal klasörü: <code>${esc(s.base_dir)}</code></p>
      <p class="hint">ffmpeg: ${s.ffmpeg ? '✓ hazır' : '✗ bulunamadı'} · Sürüm ${esc(s.version)}</p></div>
  </div>`;
  const save = async (body, msg) => { try{ await api('/api/admin/settings', {json: body}); await refreshInfo(); drawChrome(); toast(msg || 'Kaydedildi', 2000, 'check'); }catch(e){ toast(e.message, 3000, 'alert'); } };
  // Yalnızca yazılan alanlar gönderilir (boş bırakılan şifre değişmez); kaldırmak için ayrı düğme var
  $('#spsave').onclick = async () => {
    const b = {}, p = $('#spin').value.trim(), d = $('#sdpin').value.trim();
    if (p) b.pin = p;
    if (d) b.docs_pin = d;
    if (!Object.keys(b).length) return toast('Değiştirilecek bir şifre yazmadın');
    await save(b, 'Şifreler kaydedildi'); renderSettings();
  };
  const off = (id, key, what) => { const el = $('#' + id); if (el) el.onclick = async () => { if (await ask({title: what + ' kaldırılsın mı?', msg: 'Herkes erişebilir.', ok: 'Kaldır', danger: true})){ await save({[key]: ''}, what + ' kaldırıldı'); renderSettings(); } }; };
  off('spoff', 'pin', 'Portal şifresi'); off('sdoff', 'docs_pin', 'Belgeler şifresi');
  $('#sup').onchange = e => save({uploads_on: e.target.checked});
  $('#sboard').onchange = e => save({board_on: e.target.checked});
  $('#sawake').onchange = e => save({keep_awake: e.target.checked});
  $('#snight').onchange = e => { setTheme(e.target.checked ? 'night' : 'dark'); };
  const sysSet = async (body, msg) => { try{ await api('/api/admin/system', {json: body}); toast(msg, 2400, 'check'); }catch(e){ toast(e.message, 3500, 'alert'); renderSettings(); } };
  const sa = $('#sauto'); if (sa) sa.onchange = e => sysSet({autostart: e.target.checked}, e.target.checked ? 'Portal Windows açılınca kendiliğinden başlayacak' : 'Windows açılınca başlatma kapatıldı');
  const sl = $('#slid'); if (sl) sl.onchange = e => sysSet({lid_stay: e.target.checked}, e.target.checked ? 'Fişe takılıyken kapak kapanınca uyumayacak' : 'Kapak kapanınca yine uyuyacak');
  $$('[data-bk]').forEach(b => b.onclick = async () => {
    const d = b.dataset.bk;
    if (!await ask({title: 'Yedek alınsın mı?', msg: `${d} sürücüsüne tarihli bir yedek klasörü oluşturulacak. Var olan hiçbir dosya silinmez.`, ok: 'Yedekle'})) return;
    b.disabled = true;
    try{ const r = await api('/api/admin/backup', {json: {drive: d}});
      $('#bkRes').innerHTML = `<p class="hint" style="color:var(--ok)">${icon('check')}<span>Yedek alındı: <code>${esc(r.path)}</code> (${r.files.length} dosya). İçinde geri yükleme talimatı da var.</span></p>`;
      toast('Yedek alındı', 2400, 'check'); }
    catch(e){ toast(e.message, 3500, 'alert'); }
    b.disabled = false;
  });
  $('#smax').onchange = e => save({upload_max_mb: Math.max(10, Math.round(parseFloat(e.target.value || '0') * 1024))});
  $('#sfree').onchange = e => save({min_free_gb: Math.max(0, parseInt(e.target.value || '0'))});
  $$('[data-rm]').forEach(b => b.onclick = async () => {
    if (!await ask({title: 'Klasör kaldırılsın mı?', msg: 'Klasör portaldan kaldırılır, dosyalar silinmez.', ok: 'Kaldır', danger: true})) return;
    await api('/api/admin/sources', {json: {action: 'remove', id: b.dataset.rm}}); await loadLib(true); renderSettings();
  });
  $('#sadd').onclick = () => openBrowser(secs);
}
async function openBrowser(secs){
  const setSheet = html => { if ($('#sheet').hidden) openSheet(html); else $('#sheet .sheet').innerHTML = '<div class="grab"></div>' + html; };
  const go = async path => {
    let d;
    try{ d = await api('/api/admin/browse?path=' + encodeURIComponent(path || '')); }catch(e){ toast(e.message); return; }
    setSheet(`<h3>Klasör seç</h3>
      <div class="bpath" style="margin:8px 0">${d.path ? esc(d.path) : 'Sürücüler ve kısayollar'}</div>
      <div class="blist">${d.path ? `<button data-go="${esc(d.parent || '')}">${icon('back')} Üst klasör</button>` : ''}
        ${(d.dirs || []).map(x => `<button data-go="${esc(x.path)}">${icon(d.path ? 'folder' : (/^[A-Z]:\\$/.test(x.path) || x.path === '/' ? 'drive' : 'folder'))} ${esc(x.name)}</button>`).join('') || '<p class="hint">Alt klasör yok.</p>'}</div>
      ${d.path ? `<div class="setrow" style="border:0;padding:6px 0"><div class="sl"><b>Hangi bölüme?</b></div>
        <select class="inp" id="bsec" style="width:180px">${secs.map(x => `<option>${esc(x)}</option>`).join('')}</select></div>
        <input class="inp" id="blabel" placeholder="Görünen ad (ör. SSD Filmler)" style="margin-bottom:12px">
        <button class="btn block" id="bpick">Bu klasörü ekle</button>` : ''}`);
    $$('#sheet [data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    const pk = $('#bpick'); if (pk) pk.onclick = async () => {
      const body = {action: 'add', path: d.path, section: $('#bsec').value, label: $('#blabel').value};
      const done = async () => { closeSheet(); await loadLib(true); renderSettings(); toast('Klasör eklendi', 2200, 'check'); };
      try{ await api('/api/admin/sources', {json: body}); await done(); }
      catch(e){
        // 409: sürücü kökü seçildi, açık onay gerekir
        if (e.status === 409 && await ask({title: 'Bütün sürücü eklensin mi?', msg: e.message + '\n\nYine de bütün sürücüyü eklemek istiyor musun?', ok: 'Ekle'})){
          try{ await api('/api/admin/sources', {json: Object.assign(body, {allow_root: true})}); await done(); }catch(e2){ toast(e2.message); }
        } else if (e.status !== 409) toast(e.message);
      }
    };
  };
  go('');
}
