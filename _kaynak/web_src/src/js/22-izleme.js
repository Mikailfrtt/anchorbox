// ---------- Kaldığın yeri eşitleme (izleme senkronu) ----------
// Aynı profil adını yazan her cihaz (telefon, tablet, laptop) filmde/dizide kaldığı yeri paylaşır.
S.prof = store.get('gp_prof', '');
const IZ = { pend: new Set(), t: 0 };
function izQueue(path){ if (!S.prof) return; IZ.pend.add(path); clearTimeout(IZ.t); IZ.t = setTimeout(izPush, 4000); }
function izItems(keys){
  const a = progAll(), items = {};
  keys.forEach(k => { const v = a[k]; if (v && v.ts) items[k] = {t: +v.t || 0, d: +v.d || 0, done: !!v.done, ts: v.ts}; });
  return items;
}
async function izPush(all){
  if (!S.prof) return;
  const items = izItems(all ? Object.keys(progAll()) : [...IZ.pend]); IZ.pend.clear();
  if (!Object.keys(items).length) return;
  try{ await api('/api/izleme', {json: {p: S.prof, items}}); }catch(e){}
}
// izPull: sunucudaki daha yeni kayıtları bu cihaza alır; bir şey değiştiyse true
async function izPull(){
  if (!S.prof) return false;
  try{
    const r = await api('/api/izleme?p=' + encodeURIComponent(S.prof));
    const a = store.get('gp_prog', {}); let ch = 0;
    for (const [k, v] of Object.entries(r.items || {})){ const l = a[k]; if (!l || (v.ts || 0) > (l.ts || 0)){ a[k] = Object.assign({}, l, v); ch++; } }
    if (ch){ store.set('gp_prog', a); _pc = null; }
    return ch > 0;
  }catch(e){ return false; }
}
// sayfa kapanırken bekleyen kayıtları gönder
window.addEventListener('pagehide', () => {
  if (!S.prof || !IZ.pend.size) return;
  try{ navigator.sendBeacon('/api/izleme', new Blob([JSON.stringify({p: S.prof, items: izItems([...IZ.pend])})], {type: 'application/json'})); IZ.pend.clear(); }catch(e){}
});
function openSync(){
  closeSheet();
  const cur = S.prof || String(store.get('gp_name', '') || '').trim();
  openSheet(`<h3>Kaldığın yeri eşitle</h3><p class="lead" style="margin:2px 0 12px">Telefonda yarım bıraktığın filme laptopta ya da tablette kaldığın yerden devam et. <b>Her cihazda aynı adı</b> yaz; o cihazlar izleme kaydını paylaşır.</p>
    <input class="inp" id="izNm" maxlength="32" placeholder="Adın (örn. Ali)" value="${esc(cur)}" autocomplete="off">
    ${S.prof ? `<p class="hint">${icon('check')}<span>Şu an <b>${esc(S.prof)}</b> adıyla eşitleniyor.</span></p>` : ''}
    <div class="actions">${S.prof ? `<button class="btn ghost" id="izOff">Eşitlemeyi kapat</button>` : `<button class="btn ghost" id="izNo">Vazgeç</button>`}<button class="btn" id="izOk">${icon('refresh')}Eşitle</button></div>`);
  const i = $('#izNm'); setTimeout(() => i.focus(), 60);
  const no = $('#izNo'); if (no) no.onclick = closeSheet;
  const off = $('#izOff'); if (off) off.onclick = () => { S.prof = ''; store.set('gp_prof', ''); closeSheet(); toast('Eşitleme kapatıldı', 2200, 'check'); drawChrome(); };
  const ok = async () => {
    const v = i.value.trim().slice(0, 32); if (!v) return i.focus();
    S.prof = v; store.set('gp_prof', v); closeSheet();
    await izPush(true); const ch = await izPull();
    toast(ch ? 'Eşitlendi: diğer cihazlardaki kaldığın yerler geldi' : 'Eşitleme açık: bu cihazdaki kaldığın yerler paylaşıldı', 3000, 'check');
    drawChrome(); if (route().head === '') render();
  };
  $('#izOk').onclick = ok; i.onkeydown = e => { if (e.key === 'Enter') ok(); };
}
