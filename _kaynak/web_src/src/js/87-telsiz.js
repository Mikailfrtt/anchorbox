// ---------- Wi-Fi telsizi: bas-konuş, dokun-konuş, açık hat ----------
// Ses 16 kHz tek kanal μ-law. Dinleme her tarayıcıda olur; konuşma laptopta tarayıcıdan (localhost güvenli sayılır),
// telefonda Android uygulamasıyla (tarayıcılar yerel ağda http üzerinden mikrofona izin vermez).
const TZ_CH = [['genel', 'Genel'], ['kopru', 'Köprüüstü'], ['makine', 'Makine'], ['mutfak', 'Mutfak']];
window.__tz = null;
const TZ = { ch: store.get('gp_tzch', 'genel'), mode: store.get('gp_tzmode', 'ptt'), on: false, ctl: null, ac: null, tl: {}, who: '', online: [], lines: [], tok: '', kind: '', mic: null, q: Promise.resolve(), pcm: [], native: false };
const TZ_MODES = [['ptt', 'Bas-konuş'], ['toggle', 'Dokun-konuş'], ['line', 'Açık hat']];
window.__tz = TZ; // tanı için (ses sayacı)
const tzName = () => store.get('gp_name', '') || AK.name;
const tzCanNative = () => !!(APP && typeof APP.tzStart === 'function');
const tzCanMic = () => !tzCanNative() && window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
// G.711 μ-law
function muEnc(s){ const BIAS = 0x84, CLIP = 32635; let sign = (s >> 8) & 0x80; if (sign) s = -s; if (s > CLIP) s = CLIP; s += BIAS;
  let exp = 7; for (let m = 0x4000; (s & m) === 0 && exp > 0; exp--, m >>= 1); const mant = (s >> (exp + 3)) & 0x0F; return (~(sign | (exp << 4) | mant)) & 0xFF; }
const MU = new Float32Array(256);
for (let i = 0; i < 256; i++){ const u = ~i & 0xFF, sign = u & 0x80, exp = (u >> 4) & 7, mant = u & 0x0F; const s = (((mant << 3) + 0x84) << exp) - 0x84; MU[i] = (sign ? -s : s) / 32768; }

// ---------- dinleme (tarayıcı) ----------
async function tzListen(){
  tzStopListen();
  if (tzCanNative()){ APP.tzStart(TZ.ch, tzName()); TZ.on = true; TZ.native = true; tzDraw(); return; }
  try{
    TZ.ac = TZ.ac || new (window.AudioContext || window.webkitAudioContext)(); await TZ.ac.resume();
    TZ.ctl = new AbortController(); TZ.on = true; tzDraw();
    const r = await fetch(`/api/telsiz/dinle?k=${AK.key}&n=${encodeURIComponent(tzName())}&c=${TZ.ch}`, {signal: TZ.ctl.signal, cache: 'no-store'});
    if (!r.ok) throw new Error(srvMsg((await r.text()).trim()));
    const rd = r.body.getReader(); let buf = new Uint8Array(0);
    for (;;){
      const {value, done} = await rd.read(); if (done) break;
      const nb = new Uint8Array(buf.length + value.length); nb.set(buf); nb.set(value, buf.length); buf = nb;
      while (buf.length >= 5){
        const len = (buf[1] << 24 | buf[2] << 16 | buf[3] << 8 | buf[4]) >>> 0; if (buf.length < 5 + len) break;
        const kind = buf[0], data = buf.subarray(5, 5 + len); buf = buf.slice(5 + len);
        if (kind === 3 && data.length > 2) tzPlay(data.subarray(2), data[0] << 8 | data[1]);
        else if (kind === 1) tzPlay(data, 0);
        else if (kind === 2){ try{ tzEvent(JSON.parse(new TextDecoder().decode(data))); }catch(e){} }
      }
    }
  }catch(e){ if (e.name !== 'AbortError'){ toast('Telsiz bağlantısı koptu: ' + e.message, 3000, 'alert'); } }
  if (TZ.on && !TZ.native && route().head === 'telsiz'){ TZ.on = false; tzDraw(); setTimeout(() => { if (route().head === 'telsiz' && !TZ.on) tzListen(); }, 2000); }
}
function tzStopListen(){ if (TZ.native && APP){ try{ APP.tzStop(); }catch(e){} } TZ.native = false; if (TZ.ctl){ TZ.ctl.abort(); TZ.ctl = null; } TZ.on = false; }
// Her konuşanın kendi zaman çizgisi var: açık hatta aynı anda konuşanların sesleri üst üste çalınır (karışır)
function tzPlay(u8, id){
  TZ.rx = (TZ.rx || 0) + u8.length; tzRx();
  const ac = TZ.ac, f = new Float32Array(u8.length); for (let i = 0; i < u8.length; i++) f[i] = MU[u8[i]];
  const b = ac.createBuffer(1, f.length, 16000); b.copyToChannel(f, 0);
  const s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination);
  const at = Math.max(TZ.tl[id] || 0, ac.currentTime + 0.12); s.start(at); TZ.tl[id] = at + b.duration; TZ.t = Math.max(TZ.t || 0, TZ.tl[id]);
}
// Android uygulaması da olayları buraya iletir
window.TZcb = (kind, a) => { if (kind === 'rx'){ TZ.rx = +a; tzRx(); return; } if (kind === 'vmsent'){ TZ.vmRec = false; toast('Sesli mesaj gönderildi', 1800, 'check'); tzVmDraw(); tzVmLoad(); return; }
  if (kind === 'vmerr'){ TZ.vmRec = false; toast(a, 2600, 'alert'); tzVmDraw(); return; } if (kind === 'ended'){ if (TZ.tok === 'native'){ TZ.tok = ''; TZ.pressing = false; clearTimeout(TZ.limit); tzDraw(true); } return; } if (kind === 'event') tzEvent(typeof a === 'string' ? JSON.parse(a) : a); else if (kind === 'busy') toast(`${a} konuşuyor, bekle`, 1800, 'alert'); else if (kind === 'err') toast(a, 2600, 'alert'); else if (kind === 'stopped'){ TZ.on = false; TZ.native = false; tzDraw(); } };
function tzEvent(ev){
  if (ev.t === 'start'){ TZ.who = ev.anons ? `Anons · ${ev.name}` : ev.name; if (navigator.vibrate) navigator.vibrate(ev.anons ? [80, 60, 80] : 30); }
  else if (ev.t === 'anons'){ toast('Anons: ' + ev.text, 9000, 'megaphone'); return; }
  else if (ev.t === 'vm'){ tzVmLoad(); return; }
  else if (ev.t === 'end'){ if (TZ.who === ev.name) TZ.who = ''; }
  else if (ev.t === 'online') TZ.online = ev.names || [];
  else if (ev.t === 'lines') TZ.lines = ev.names || [];
  else return;
  tzDraw(true);
}

// ---------- konuşma (laptop tarayıcısı ya da Android uygulaması) ----------
// kind: 'bas' = sıra alır (bas-konuş, dokun-konuş) · 'hat' = açık hat (sıra beklemez)
async function tzMicReady(){
  if (TZ.mic) return;
  const st = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1}});
  TZ.ac = TZ.ac || new (window.AudioContext || window.webkitAudioContext)(); await TZ.ac.resume();
  const src = TZ.ac.createMediaStreamSource(st), pr = TZ.ac.createScriptProcessor(4096, 1, 1), ratio = TZ.ac.sampleRate / 16000;
  pr.onaudioprocess = e => { const live = TZ.tok && TZ.tok !== 'native', rec = TZ.recBuf; if (!live && !rec) return; const inp = e.inputBuffer.getChannelData(0);
    for (let i = 0; i < inp.length / ratio; i++){ let s = 0, n = 0; for (let j = Math.floor(i * ratio); j < Math.floor((i + 1) * ratio) && j < inp.length; j++){ s += inp[j]; n++; } const v = muEnc(Math.max(-1, Math.min(1, s / (n || 1))) * 32767 | 0); if (live) TZ.pcm.push(v); if (rec) rec.push(v); }
    if (live && TZ.pcm.length >= 1600) tzFlush();
    if (rec && rec.length >= 60 * 16000) tzVmStop(true); };
  src.connect(pr); pr.connect(TZ.ac.destination); TZ.mic = {st, pr};
}
async function tzStart(kind, chan){
  if (TZ.tok || TZ.pressing) return; TZ.pressing = true;
  if (tzCanNative()){
    if (kind === 'hat' && typeof APP.tzLine !== 'function'){ TZ.pressing = false; return toast('Açık hat için Android uygulamasını güncelle', 2600, 'info'); }
    if (kind === 'hat') APP.tzLine(true); else APP.tzPress();
    TZ.tok = 'native'; TZ.kind = kind; tzArm(); tzDraw(true); return;
  }
  if (!tzCanMic()){ TZ.pressing = false; return toast(isIOS ? "iPhone'da şimdilik yalnızca dinleyebilirsin" : 'Konuşmak için Android uygulamasını kullan', 2600, 'info'); }
  try{
    await tzMicReady();
    const r = await fetch(`/api/telsiz/${kind}?k=${AK.key}&n=${encodeURIComponent(tzName())}&c=${encodeURIComponent(chan || TZ.ch)}`, {method: 'POST'});
    if (r.status === 409){ const j = await r.json().catch(() => ({})); TZ.pressing = false; return toast(j.busy ? `${j.busy} konuşuyor, bekle` : 'Açık hat dolu', 1800, 'alert'); }
    if (!r.ok) throw new Error(srvMsg((await r.text()).trim()));
    TZ.tok = (await r.json()).token; TZ.kind = kind; TZ.pcm = []; tzBeep(880); tzArm(); tzDraw(true);
  }catch(e){ TZ.pressing = false; toast(e.name === 'NotAllowedError' ? 'Mikrofon izni verilmedi' : 'Mikrofon açılamadı: ' + e.message, 3000, 'alert'); }
}
// Dokun-konuş ve açık hat unutulursa kendiliğinden kapanır (dokun-konuş 10 dk, açık hat 2 saat)
function tzArm(){ clearTimeout(TZ.limit); if (TZ.mode === 'ptt') return; TZ.limit = setTimeout(() => { if (TZ.tok){ tzStop(); toast(TZ.kind === 'hat' ? 'Açık hattan çıkıldı (2 saat doldu)' : 'Konuşma 10 dakikayı geçince kapandı', 3000, 'clock'); } }, TZ.kind === 'hat' ? 7200000 : 600000); }
function tzFlush(){ if (!TZ.pcm.length || !TZ.tok || TZ.tok === 'native') return; const d = new Uint8Array(TZ.pcm); TZ.pcm = []; const t = TZ.tok;
  TZ.q = TZ.q.then(() => fetch('/api/telsiz/ses?t=' + t, {method: 'POST', body: d}).catch(() => {})); }
async function tzStop(){
  TZ.pressing = false; clearTimeout(TZ.limit); if (!TZ.tok) return;
  if (TZ.tok === 'native'){ if (TZ.kind === 'hat') APP.tzLine(false); else APP.tzRelease(); TZ.tok = ''; tzDraw(true); return; }
  tzFlush(); const t = TZ.tok; TZ.tok = ''; await TZ.q; fetch('/api/telsiz/birak?t=' + t, {method: 'POST'}).catch(() => {}); tzBeep(440); tzDraw(true);
}
// eski adlar (bas-konuş)
const tzPress = () => tzStart('bas'), tzRelease = () => tzStop();
function tzBeep(f){ try{ const ac = TZ.ac, o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = .08; o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + .07); }catch(e){} }

// "Ses geliyor" ışığı: veri geldikçe yanar (duyulmuyorsa sorun cihazın sesindedir)
function tzRx(){ const e = $('#tzRx'); if (!e) return; e.classList.add('on'); e.lastElementChild.textContent = `Ses geliyor · ${(TZ.rx / 16000).toFixed(1)} sn`; clearTimeout(tzRx._t); tzRx._t = setTimeout(() => { e.classList.remove('on'); e.lastElementChild.textContent = TZ.rx ? `Son ses ${(TZ.rx / 16000).toFixed(1)} sn` : 'Henüz ses gelmedi'; }, 700); }
function tzTest(){
  if (tzCanNative() && typeof APP.tzTest === 'function'){ APP.tzTest(); return toast('Ton çalındı; duymadıysan telefonun medya sesini aç', 2600, 'info'); }
  try{ TZ.ac = TZ.ac || new (window.AudioContext || window.webkitAudioContext)(); TZ.ac.resume(); const o = TZ.ac.createOscillator(), g = TZ.ac.createGain(); o.frequency.value = 660; g.gain.value = .15; o.connect(g); g.connect(TZ.ac.destination); o.start(); o.stop(TZ.ac.currentTime + .5); }catch(e){}
  toast(isIOS ? 'Ton çalındı. Duymadıysan iPhone sessiz modda olabilir (yan düğme)' : 'Ton çalındı; duymadıysan medya sesini aç', 3200, 'info');
}

// ---------- sayfa ----------
function tzDraw(partial){
  const el = $('#tz'); if (!el) return;
  const chName = (TZ_CH.find(c => c[0] === TZ.ch) || TZ_CH[0])[1], talking = !!TZ.tok, line = TZ.mode === 'line';
  const others = TZ.lines.filter(n => !(talking && TZ.kind === 'hat' && n === tzName()));
  const state = talking ? (TZ.kind === 'hat' ? 'Açık hattasın' : 'Konuşuyorsun…') : TZ.who ? `${TZ.who} konuşuyor` : TZ.on ? 'Dinliyorsun' : 'Kapalı';
  const sub = TZ.lines.length ? `Açık hatta: ${TZ.lines.join(', ')}` : TZ.online.length ? `${TZ.online.length} kişi: ${TZ.online.join(', ')}` : 'Kanalda kimse yok';
  const label = !TZ.on ? 'Önce dinlemeyi aç' : TZ.mode === 'ptt' ? 'Basılı tut, konuş' : TZ.mode === 'toggle' ? (talking ? 'Bitirmek için dokun' : 'Dokun, konuşmaya başla') : (talking ? 'Hattan çıkmak için dokun' : 'Hatta katıl');
  if (partial && $('#tzS')){
    $('#tzS').textContent = state; $('#tzS').className = 'tz-s ' + (talking ? 'me' : TZ.who || others.length ? 'rx' : '');
    $('#tzBtn').classList.toggle('on', talking); $('#tzOn').textContent = sub; const lb = $('#tzBtn span'); if (lb && (tzCanNative() || tzCanMic())) lb.textContent = label; return;
  }
  const canTalk = tzCanNative() || tzCanMic();
  el.innerHTML = `<div class="seg-c wide tz-mode" role="radiogroup" aria-label="Konuşma biçimi">${TZ_MODES.map(([k, l]) => `<button type="button" class="${TZ.mode === k ? 'on' : ''}" data-mode="${k}" ${talking ? 'disabled' : ''}>${l}</button>`).join('')}</div>
    <div class="chip-row" style="margin-bottom:8px">${TZ_CH.map(([k, l]) => `<button type="button" class="cp ${TZ.ch === k ? 'on' : ''}" data-ch="${k}">${l}<span class="cnt" style="color:inherit;opacity:.7" data-chn="${k}"></span></button>`).join('')}</div>
    <div class="tz-card"><small>${esc(chName)} kanalı</small><b id="tzS" class="tz-s">${state}</b><span id="tzOn">${esc(sub)}</span>
      <button class="tz-btn ${talking ? 'on' : ''}" id="tzBtn" ${canTalk && TZ.on ? '' : 'disabled'} aria-label="Basılı tut ve konuş">${icon('radio')}<span>${canTalk ? label : 'Yalnızca dinleme'}</span></button>
      <div class="tz-rx" id="tzRx"><i></i><span>${TZ.rx ? `Son ses ${(TZ.rx / 16000).toFixed(1)} sn` : 'Henüz ses gelmedi'}</span></div>
      <div class="tz-acts"><button class="btn ${TZ.on ? 'gray' : ''}" id="tzL">${TZ.on ? 'Telsizi kapat' : 'Telsizi aç'}</button><button class="btn gray" id="tzT">${icon('music')} Ses testi</button></div></div>
    ${line ? `<p class="hint">${icon('info')}<span>Açık hatta herkes aynı anda konuşup duyar, telefon görüşmesi gibi. Yankı olmaması için kulaklık tak.</span></p>` : ''}
    ${canTalk ? (isLocal && TZ.mode === 'ptt' ? `<p class="hint">${icon('info')}<span>Laptopta <b>Boşluk</b> tuşunu basılı tutarak da konuşabilirsin.</span></p>` : '') :
      `<p class="hint">${icon('info')}<span>${isAndroid ? 'Konuşmak için <a href="/app.apk" style="color:var(--tint)">Android uygulamasını</a> kur; tarayıcılar yerel ağda mikrofona izin vermiyor.' : "iPhone'da şimdilik yalnızca dinleyebilirsin; tarayıcı yerel ağda mikrofona izin vermiyor."}</span></p>`}
    ${isLocal && canTalk ? `<button class="btn tz-an" id="tzAn">${icon('megaphone')} Herkese anons · basılı tut</button>` : ''}
    <p class="gh">Sesli mesajlar</p><div class="card tz-vm" id="tzVm"></div><div class="group" id="tzVmL"></div>
    ${isIOS ? `<p class="hint">${icon('info')}<span>iPhone sessiz moddaysa (yan düğme) telsiz sesi duyulmaz.</span></p>` : ''}
    <p class="hint">${icon('alert')}<span>Mürettebat arası kolaylık içindir; geminin resmî telsizlerinin ve acil durum haberleşmesinin yerine geçmez. Wi-Fi'nin çekmediği yerde çalışmaz.</span></p>`;
  $$('[data-mode]').forEach(b => b.onclick = () => { if (TZ.tok) return; TZ.mode = b.dataset.mode; store.set('gp_tzmode', TZ.mode); tzDraw(); });
  $$('[data-ch]').forEach(b => b.onclick = () => { if (TZ.tok) return; TZ.ch = b.dataset.ch; store.set('gp_tzch', TZ.ch); TZ.who = ''; TZ.online = []; if (TZ.on) tzListen(); tzDraw(); });
  $('#tzL').onclick = () => { if (TZ.on){ tzStopListen(); tzDraw(); } else tzListen(); };
  $('#tzT').onclick = tzTest;
  const btn = $('#tzBtn');
  // tek parmak = tek konuşma: aynı basışta gelen ikinci "bırak/bas" olayları yok sayılır
  let pid = null;
  if (TZ.mode === 'ptt'){
    btn.addEventListener('pointerdown', e => { e.preventDefault(); if (pid !== null) return; pid = e.pointerId; try{ btn.setPointerCapture(pid); }catch(x){} tzStart('bas'); });
    const up = e => { if (pid === null || (e.pointerId !== undefined && e.pointerId !== pid)) return; pid = null; tzStop(); };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => btn.addEventListener(ev, up));
  } else btn.onclick = () => { if (TZ.tok) tzStop(); else tzStart(TZ.mode === 'line' ? 'hat' : 'bas'); };
  btn.addEventListener('contextmenu', e => e.preventDefault());
  const an = $('#tzAn');
  if (an){ let ap = null;
    an.addEventListener('pointerdown', e => { e.preventDefault(); if (ap !== null) return; ap = e.pointerId; try{ an.setPointerCapture(ap); }catch(x){} an.classList.add('on'); tzStart('bas', '*'); });
    const aup = e => { if (ap === null || (e.pointerId !== undefined && e.pointerId !== ap)) return; ap = null; an.classList.toggle('on', false); tzStop(); };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => an.addEventListener(ev, aup)); an.addEventListener('contextmenu', e => e.preventDefault()); }
  tzVmDraw(); tzVmLoad();
  tzCounts();
}
async function tzCounts(){ try{ const d = await api('/api/telsiz/durum'); d.channels.forEach(c => { const e = $(`[data-chn="${c.id}"]`); if (e) e.textContent = c.online.length || ''; }); }catch(e){} }
function renderTelsiz(){
  // Android uygulaması arka planda dinlemeyi sürdürür: sayfa yeniden açılınca durumu oradan al
  if (tzCanNative() && typeof APP.tzState === 'function'){ const c = APP.tzState(); if (c){ TZ.on = true; TZ.native = true; TZ.ch = c; } }
  view.innerHTML = pageHead('radio', 'Telsiz', '', 'Bu ağdaki herkesle bas-konuş, dokun-konuş ya da açık hat (telefon görüşmesi gibi). İnternet kullanmaz.') + `<div id="tz"></div>`;
  tzDraw();
  const key = e => { if (e.code !== 'Space' || /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) || !TZ.on || TZ.mode !== 'ptt') return; e.preventDefault(); if (e.type === 'keydown' && !e.repeat) tzPress(); if (e.type === 'keyup') tzRelease(); };
  document.addEventListener('keydown', key); document.addEventListener('keyup', key);
  // sayfadan çıkınca: tarayıcıda konuşma ve dinleme biter; uygulamada açık hat/dokun-konuş arka planda sürmez, kapanır
  S.ios.push({disconnect: () => { document.removeEventListener('keydown', key); document.removeEventListener('keyup', key); tzStop(); if (!TZ.native) tzStopListen(); }});
  every(4000, tzCounts);
}

// ---------- sesli mesaj: uyuyan ya da nöbetteki birine kayıt bırak (en fazla 60 sn) ----------
const tzVmHeard = () => store.get('gp_vm_heard', []);
function tzOnVm(e){
  if (!e || e.from === tzName()) return;
  if (!e.to || e.to.toLowerCase() === tzName().toLowerCase()) toast(`${e.from} ${e.to ? 'sana' : 'kanala'} sesli mesaj bıraktı`, 6000, 'mic');
  if (route().head === 'telsiz') tzVmLoad();
}
async function tzVmLoad(){
  try{ TZ.vms = (await api(`/api/telsiz/not?k=${AK.key}&n=${encodeURIComponent(tzName())}`)).notes || []; }catch(e){ return; }
  const el = $('#tzVmL'); if (!el) return;
  const heard = tzVmHeard();
  el.innerHTML = TZ.vms.length ? TZ.vms.map(n => `<div class="cell tz-vmi ${!n.mine && !heard.includes(n.id) ? 'new' : ''}"><button class="ibtn tz-vp" data-vp="${n.id}" aria-label="Dinle">${icon('play')}</button>
      <span class="ct"><b>${n.mine ? `Sen → ${esc(n.to || 'kanal')}` : `${esc(n.from)}${n.to ? '' : ' → kanal'}`}</b><small>${esc(gmDayWord(n.at * 1000))} ${gmHM(n.at * 1000)} · ${Math.max(1, Math.round(n.secs))} sn</small></span>
      ${n.mine || isLocal ? `<button class="ibtn sm gray" data-vd="${n.id}" aria-label="Sil">${icon('trash')}</button>` : ''}</div>`).join('')
    : `<div class="cell"><span class="ct mut">Sesli mesaj yok</span></div>`;
  $$('[data-vp]').forEach(b => b.onclick = () => tzVmPlay(b.dataset.vp, b));
  $$('[data-vd]').forEach(b => b.onclick = async () => { await fetch(`/api/telsiz/not?sil=${b.dataset.vd}&k=${AK.key}`, {method: 'POST'}); tzVmLoad(); });
  if (!TZ.vmRec) tzVmDraw();
}
async function tzVmPlay(id, b){
  try{
    TZ.ac = TZ.ac || new (window.AudioContext || window.webkitAudioContext)(); await TZ.ac.resume();
    if (TZ.vmSrc){ try{ TZ.vmSrc.stop(); }catch(e){} TZ.vmSrc = null; }
    const u8 = new Uint8Array(await (await fetch('/api/telsiz/not?id=' + id)).arrayBuffer()), f = new Float32Array(u8.length);
    for (let i = 0; i < u8.length; i++) f[i] = MU[u8[i]];
    const buf = TZ.ac.createBuffer(1, f.length, 16000); buf.copyToChannel(f, 0);
    const s = TZ.ac.createBufferSource(); s.buffer = buf; s.connect(TZ.ac.destination); s.start(); TZ.vmSrc = s;
    $$('.tz-vp.on').forEach(x => { x.classList.toggle('on', false); x.innerHTML = icon('play'); }); b.classList.add('on'); b.innerHTML = icon('pause');
    s.onended = () => { b.classList.toggle('on', false); b.innerHTML = icon('play'); };
    const h = tzVmHeard(); if (!h.includes(id)){ h.push(id); while (h.length > 200) h.shift(); store.set('gp_vm_heard', h); } b.closest('.cell').classList.toggle('new', false);
  }catch(e){ toast('Çalınamadı: ' + e.message, 2600, 'alert'); }
}
function tzVmDraw(){
  const el = $('#tzVm'); if (!el) return;
  const canRec = (tzCanNative() && typeof APP.vmStart === 'function') || tzCanMic();
  if (!canRec){ el.innerHTML = `<p class="tz-vmh">${icon('mic')}<span>Gelen sesli mesajları buradan dinlersin. ${isAndroid ? 'Mesaj bırakmak için Android uygulamasını kullan.' : 'Mesaj bırakmak için laptopu ya da Android uygulamasını kullan.'}</span></p>`; return; }
  const names = [...new Set([...TZ.online, ...(TZ.vms || []).map(n => n.from)].filter(n => n && n !== tzName()))];
  const sel = TZ.vmTo || '';
  el.innerHTML = TZ.vmRec ? `<div class="tz-vmrec"><i></i><b id="tzVmT">0:00</b><span>${sel ? esc(sel) + ' için kaydediliyor' : 'Kanal için kaydediliyor'}</span><button class="btn sm gray" id="tzVmX">İptal</button><button class="btn sm" id="tzVmS">Gönder</button></div>`
    : `<div class="tz-vmnew"><select class="inp" id="tzVmTo" aria-label="Kime"><option value="">Kanaldaki herkes</option>${names.map(n => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><button class="btn" id="tzVmR">${icon('mic')} Kaydet</button></div><p class="tz-vmh">Uyuyan ya da nöbetteki birine kayıt bırak; uyanınca dinler. En fazla 60 sn, 7 gün saklanır.</p>`;
  if (TZ.vmRec){
    $('#tzVmX').onclick = () => tzVmStop(false); $('#tzVmS').onclick = () => tzVmStop(true);
    clearInterval(TZ.vmTimer);
    TZ.vmTimer = setInterval(() => { const t = $('#tzVmT'); if (!t || !TZ.vmRec){ clearInterval(TZ.vmTimer); return; } const s = Math.floor((Date.now() - TZ.vmT0) / 1000); t.textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`; if (s >= 60 && tzCanNative()) tzVmStop(true); }, 250);
  } else {
    $('#tzVmTo').onchange = e => { TZ.vmTo = e.target.value; };
    $('#tzVmR').onclick = tzVmStart;
  }
}
async function tzVmStart(){
  if (TZ.tok) return toast('Önce konuşmayı bitir', 1800, 'info');
  TZ.vmTo = $('#tzVmTo') ? $('#tzVmTo').value : '';
  if (tzCanNative() && typeof APP.vmStart === 'function'){ if (!APP.vmStart()) return; }
  else { try{ await tzMicReady(); }catch(e){ return toast(e.name === 'NotAllowedError' ? 'Mikrofon izni verilmedi' : 'Mikrofon açılamadı: ' + e.message, 3000, 'alert'); } TZ.recBuf = []; }
  TZ.vmRec = true; TZ.vmT0 = Date.now(); tzBeep(880); tzVmDraw();
}
async function tzVmStop(send){
  if (!TZ.vmRec) return;
  const to = TZ.vmTo || '', ch = TZ.ch;
  if (tzCanNative() && typeof APP.vmStop === 'function'){
    APP.vmStop(!!send, to, ch, tzName());
    if (!send){ TZ.vmRec = false; tzVmDraw(); } else { const el = $('#tzVm'); if (el) el.innerHTML = `<p class="tz-vmh">Gönderiliyor…</p>`; }
    return;
  }
  const buf = TZ.recBuf; TZ.recBuf = null; TZ.vmRec = false; tzVmDraw();
  if (!send || !buf) return;
  if (buf.length < 8000) return toast('Kayıt çok kısa', 1800, 'alert');
  try{ await api(`/api/telsiz/not?k=${AK.key}&n=${encodeURIComponent(tzName())}&c=${ch}&to=${encodeURIComponent(to)}`, {method: 'POST', body: new Uint8Array(buf)}); toast('Sesli mesaj gönderildi', 1800, 'check'); tzVmLoad(); }
  catch(e){ toast(e.message, 3000, 'alert'); }
}
