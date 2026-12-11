// ---------- Yardımcılar ----------
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const view = $('#view');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const enc = p => p.split('/').map(encodeURIComponent).join('/');
const fileURL = p => '/f/' + enc(p);
const thumbURL = (p, big) => '/thumb/' + enc(p) + (big ? '?s=1600' : '');
const isAndroid = /Android/i.test(navigator.userAgent);
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isLocal = ['localhost','127.0.0.1','[::1]','::1'].includes(location.hostname);
const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const S = { lib: null, info: null, q: '', saveCur: null, autoplay: false, byPath: new Map(), timers: [], ios: [], hist: [], scroll: {}, season: {}, isBack: false, key: '' };

// ---------- Simgeler (satır içi SVG; dış kaynak yok) ----------
const P = {
  home:'<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5a1 1 0 0 0 1 1H10v-5.5h4V20.5h3.5a1 1 0 0 0 1-1V10"/>',
  film:'<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  tv:'<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M8 3l4 4 4-4"/>',
  music:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  camera:'<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  book:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  doc:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h6"/>',
  gauge:'<path d="M4.9 19a9 9 0 1 1 14.2 0"/><path d="M12 14l4-5"/><circle cx="12" cy="14" r="1.4"/>',
  chat:'<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14.5h4"/>',
  inbox:'<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
  upload:'<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  convert:'<path d="M4 7h11l-3-3M20 17H9l3 3"/><rect x="3" y="10" width="7" height="5" rx="1"/><rect x="14" y="9" width="7" height="5" rx="1"/>',
  gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  qr:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 14h3v3M21 14v.01M14 21h.01M17.5 17.5H21V21h-3.5z"/>',
  refresh:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  download:'<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  pin:'<path d="M9 4h6l-1 6 4 3H6l4-3z"/><path d="M12 13v8"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  back:'<path d="M15 18l-6-6 6-6"/>',
  chev:'<path d="M9 6l6 6-6 6"/>',
  down:'<path d="M6 9l6 6 6-6"/>',
  check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  prev:'<path d="M18 19L8 12l10-7z" fill="currentColor"/><path d="M6 5v14"/>',
  next:'<path d="M6 19l10-7L6 5z" fill="currentColor"/><path d="M18 5v14"/>',
  left:'<path d="M15 18l-6-6 6-6"/>', right:'<path d="M9 18l6-6-6-6"/>',
  play:'<path d="M7 4.5l13 7.5-13 7.5z" fill="currentColor"/>',
  pause:'<rect x="6" y="5" width="4.2" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  x:'<path d="M6 6l12 12M18 6L6 18"/>',
  cc:'<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3"/>',
  vlc:'<path d="M12 3l6.5 16h-13z" fill="currentColor" stroke="none"/><path d="M4 21h16"/>',
  anchor:'<circle cx="12" cy="5" r="2"/><path d="M12 7v14M5 12H3a9 9 0 0 0 18 0h-2M8 10h8"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  drive:'<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M5 13l2-8h10l2 8M17 16.5h.01"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  grid:'<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  moon:'<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.5 6.5 0 0 0 9.8 9.8z"/>',
  shuffle:'<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  repeat:'<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  repeat1:'<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1.2v4" stroke-width="1.6"/>',
  list:'<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  eye:'<path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff:'<path d="M17.9 17.9A10.9 10.9 0 0 1 12 19.5C5.5 19.5 1.5 12 1.5 12a18.5 18.5 0 0 1 5.1-5.9M9.9 4.7A9.1 9.1 0 0 1 12 4.5c6.5 0 10.5 7.5 10.5 7.5a18.5 18.5 0 0 1-2.2 3.2M1 1l22 22"/>',
  alert:'<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  wifi:'<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0"/><path d="M12 20h.01"/>',
  phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  share:'<path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  pip:'<rect x="2" y="4" width="20" height="14" rx="2.5"/><rect x="12" y="11" width="8" height="5" rx="1.2" fill="currentColor" stroke="none"/>',
  expand:'<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  rew:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><text x="12" y="15.4" font-size="7.6" font-weight="800" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">10</text>',
  fwd:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><text x="12" y="15.4" font-size="7.6" font-weight="800" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">10</text>',
  speed:'<path d="M4.9 19a9 9 0 1 1 14.2 0"/><path d="M12 14l4-5"/><circle cx="12" cy="14" r="1.4"/>',
  menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  send:'<path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
  swap:'<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="M17 12l4 4-4 4"/><path d="M21 16H7"/>',
  laptop:'<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19.5h20"/>',
  star:'<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  popcorn:'<path d="M6 9l1.6 11.2a1 1 0 0 0 1 .8h6.8a1 1 0 0 0 1-.8L18 9"/><path d="M5 9h14M9.5 9l.5 12M14.5 9l-.5 12"/><path d="M7 9a2.5 2.5 0 0 1 1-4.6 3 3 0 0 1 4-1.4 3 3 0 0 1 4 1.4A2.5 2.5 0 0 1 17 9"/>',
  speaker:'<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><circle cx="12" cy="14.5" r="3.5"/><path d="M12 7h.01"/>',
  trophy:'<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  gamepad:'<rect x="2" y="7" width="20" height="11" rx="4.5"/><path d="M7 11v3M5.5 12.5h3M15.5 12h.01M18 13.5h.01"/>',
  images:'<rect x="3" y="5" width="15" height="13" rx="2"/><path d="M7 2h12a2 2 0 0 1 2 2v11"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M18 15l-4-4-8 7"/>',
  poll:'<path d="M5 20V10M12 20V4M19 20v-7"/>',
  hourglass:'<path d="M6 3h12M6 21h12M7 3v3a5 5 0 0 0 10 0V3M7 21v-3a5 5 0 0 1 10 0v3"/>',
  cake:'<path d="M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7"/><path d="M5 16c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 4.5 0M12 12V8"/><path d="M12 5.5a1.2 1.2 0 0 0 1-1.8L12 2l-1 1.7a1.2 1.2 0 0 0 1 1.8z"/>',
  heart:'<path d="M12 20s-7.5-4.6-9-9.3A4.8 4.8 0 0 1 12 6.6a4.8 4.8 0 0 1 9 4.1C19.5 15.4 12 20 12 20z"/>',
  hash:'<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/>',
  radio:'<rect x="6" y="7" width="12" height="15" rx="2.5"/><path d="M10 7V2M9.5 12h5M9.5 15.5h5"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  bookopen:'<path d="M2 5h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2zM22 5h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>',
  globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  notebook:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18M12.5 8H16M12.5 12H16"/>',
  dumbbell:'<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
  cards:'<rect x="3" y="6" width="11" height="15" rx="2"/><path d="M9 3h10a2 2 0 0 1 2 2v12"/><path d="M8.5 11.5l1 2 2 .3-1.5 1.4.4 2-1.9-1-1.9 1 .4-2-1.5-1.4 2-.3z"/>',
  compass:'<circle cx="12" cy="12" r="9.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  megaphone:'<path d="M3 10v4a1 1 0 0 0 1 1h3l6 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12"/>',
  cart:'<path d="M3 4h2.5l2.2 10.5a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 8H6.3"/><circle cx="10" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>',
  mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  cloud:'<path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z"/><path d="M12 15.5v-5M9.8 12.5 12 10.3l2.2 2.2"/>'
};
const icon = (n, cls) => `<svg class="ic ${cls||''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]||''}</svg>`;

// ---------- Biçimleyiciler ----------
function fmtSize(b){ if(!b) return ''; const u=['B','KB','MB','GB','TB']; let i=0; while(b>=1024&&i<4){b/=1024;i++} return (i>=2? b.toFixed(b<10?1:0) : Math.round(b)) + ' ' + u[i]; }
function fmtTime(s){ s=Math.floor(s||0); if(!isFinite(s)||s<0) s=0; const h=Math.floor(s/3600), m=Math.floor(s%3600/60), x=s%60; return (h? h+':'+String(m).padStart(2,'0') : m) + ':' + String(x).padStart(2,'0'); }
function fmtDur(s){ s=Math.round(s||0); if(s<60) return s+' sn'; const m=Math.round(s/60); if(m<60) return m+' dk'; return Math.floor(m/60)+' sa '+(m%60)+' dk'; }
function ago(t){ const d=Date.now()/1000 - t; if(d<60) return 'az önce'; if(d<3600) return Math.floor(d/60)+' dk önce'; if(d<86400) return Math.floor(d/3600)+' saat önce';
  const dt=new Date(t*1000); return dt.toLocaleDateString('tr-TR',{day:'numeric',month:'short'})+' '+dt.toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'}); }
function dateShort(t){ if(!t) return ''; return new Date(t*1000).toLocaleDateString('tr-TR',{day:'numeric',month:'short',year:'numeric'}); }
function hue(s){ let h=0; for(const c of String(s)) h=(h*31 + c.codePointAt(0))>>>0; return h%360; }
function pad2(n){ return String(n).padStart(2,'0'); }
function epLabel(e){ return e.season && e.episode ? `S${pad2(e.season)}E${pad2(e.episode)}` : (e.episode ? `Bölüm ${e.episode}` : ''); }
function epName(e){ return e.title || (e.episode ? `Bölüm ${e.episode}` : e.path.split('/').pop().replace(/\.[^.]+$/,'')); }
// Parça adı: dosya adındaki baştaki sıra numarası ("01 ", "02-", "3. ") liste numarasıyla çakışmasın
const trackName = t => String(t || '').replace(/^\s*(?:0\d{1,2}\s+|\d{1,3}\s*[-._)]\s*)(?=\S)/, '') || t;
const initial = n => (String(n||'?').trim()[0] || '?').toLocaleUpperCase('tr');

// Afiş / kapak: yer tutucu her zaman altta durur, görsel yüklenince yumuşakça belirir. Küçük resim ucu kullanılır (orijinal dosya değil).
function posterHTML(src, title, big){
  const ph = `<div class="ph${big?' big':''}" style="--h:${hue(title)}"><span>${esc(title)}</span></div>`;
  return src ? ph + `<img class="im" loading="lazy" decoding="async" alt="" src="${thumbURL(src)}">` : ph;
}
document.addEventListener('load', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.classList.contains('im')) t.classList.add('ok'); }, true);
document.addEventListener('error', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.classList.contains('im')) t.remove(); }, true);

// ---------- Bildirim, onay penceresi ----------
function toast(msg, ms, ic, act){
  const t = $('#toast'); t.innerHTML = (ic ? icon(ic) : '') + `<span>${esc(msg)}</span>` + (act ? `<button class="undo" type="button">${esc(act.label)}</button>` : ''); t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  if (act) t.querySelector('.undo').onclick = () => { clearTimeout(toast._t); t.hidden = true; act.fn(); };
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms || 2600);
}
// Yıkıcı işlem: hemen uygulanmış gibi görünür, 5 sn içinde "Geri al" denmezse gerçekten yapılır (sunucuda çöp kutusu yok).
function later(msg, run, undo){
  let off = false;
  const go = () => { if (off) return; off = true; window.removeEventListener('pagehide', go); run(); };
  const t = setTimeout(go, 5000);
  window.addEventListener('pagehide', go);
  toast(msg, 5000, 'trash', {label: 'Geri al', fn: () => { if (off) return; off = true; clearTimeout(t); window.removeEventListener('pagehide', go); if (undo) undo(); toast('Geri alındı', 1800, 'check'); }});
}
function ask(o){
  return new Promise(res => {
    const w = $('#dlg');
    w.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true"><h3>${esc(o.title || 'Emin misin?')}</h3><p>${o.html ? o.msg : esc(o.msg || '')}</p>
      <div class="actions">${o.cancel === false ? '' : `<button class="btn ghost" data-r="0">${esc(o.cancel || 'Vazgeç')}</button>`}<button class="btn ${o.danger ? 'danger' : ''}" data-r="1">${esc(o.ok || 'Tamam')}</button></div></div>`;
    w.hidden = false; document.body.classList.add('noscroll');
    const done = v => { w.hidden = true; w.innerHTML = ''; document.body.classList.remove('noscroll'); document.removeEventListener('keydown', key, true); res(v); };
    const key = e => { if (e.key === 'Escape'){ e.stopPropagation(); done(false); } };
    document.addEventListener('keydown', key, true);
    w.onclick = e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); else if (e.target === w) done(false); };
    const f = w.querySelector('[data-r="1"]'); if (f) f.focus();
  });
}
// Alt sayfa (telefon) / ortada pencere (laptop). Esc ile kapanır, odak içeri alınır ve kapanınca geri döner.
function openSheet(html, onClose){
  const w = $('#sheet'), was = !w.hidden;
  if (!was) openSheet._ret = document.activeElement;
  w.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" tabindex="-1"><div class="grab"></div><button class="ibtn sm x" type="button" data-x aria-label="Kapat">${icon('x')}</button>${html}</div>`;
  w.hidden = false; document.body.classList.add('noscroll'); openSheet._cb = onClose || null;
  const d = w.firstElementChild, h = d.querySelector('h3'); if (h){ h.id = 'shT'; d.setAttribute('aria-labelledby', 'shT'); }
  d.querySelector('[data-x]').onclick = closeSheet;
  requestAnimationFrame(() => { const f = d.querySelector('input:not([type=hidden]),textarea,select'); (f && !('ontouchstart' in window) ? f : d).focus({preventScroll: true}); });
  return w;
}
function closeSheet(){
  const w = $('#sheet'); if (w.hidden) return; w.hidden = true; w.innerHTML = ''; document.body.classList.remove('noscroll');
  const cb = openSheet._cb; openSheet._cb = null; if (cb) cb();
  const r = openSheet._ret; openSheet._ret = null; if (r && r.isConnected && r.focus) r.focus({preventScroll: true});
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#sheet').hidden && $('#dlg').hidden){ e.preventDefault(); closeSheet(); }
  if (e.key === 'Tab' && !$('#sheet').hidden && $('#dlg').hidden){ // odak alt sayfanın içinde kalır
    const els = $$('#sheet a[href],#sheet button:not([disabled]),#sheet input,#sheet select,#sheet textarea').filter(x => x.offsetParent);
    if (!els.length) return; const f = els[0], l = els[els.length - 1];
    if (e.shiftKey && (document.activeElement === f || document.activeElement.classList.contains('sheet'))){ e.preventDefault(); l.focus(); }
    else if (!e.shiftKey && document.activeElement === l){ e.preventDefault(); f.focus(); }
  }
});
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

// ---------- Cihazda saklanan küçük veriler ----------
const store = {
  get(k, d){ try{ const v=localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }
};
// İzleme kaydı 1,5 sn önbelleğe alınır: her kartta localStorage'ı yeniden JSON.parse etmeyiz
let _pc = null, _pcAt = 0;
const progAll = () => { const n = Date.now(); if (!_pc || n - _pcAt > 1500){ _pc = store.get('gp_prog', {}); _pcAt = n; } return _pc; };
const prog = p => progAll()[p];
function progSet(path, data){ const a=progAll(); a[path]=Object.assign(a[path]||{}, data, {ts:Date.now()}); store.set('gp_prog', a); izQueue(path); }
function progBar(path){ const p=prog(path); if(!p||p.done||!p.d||p.t<15) return ''; return `<div class="pc-prog"><i style="width:${Math.min(100,100*p.t/p.d).toFixed(1)}%"></i></div>`; }
function doneBadge(path){ const p=prog(path); return p&&p.done ? `<div class="pc-badge" title="İzlendi">${icon('check')}</div>` : ''; }

// ---------- Dil ----------
// İngilizce sayfa derleme anında üretilir (web_src/en.json); LANG ve SRV orada değiştirilir.
const LANG = 'tr';
const SRV = {};
function srvMsg(s){
  if (!s || LANG === 'tr') return s;
  if (SRV[s]) return SRV[s];
  const k = Object.keys(SRV).find(k => /[:( ]$/.test(k) && s.startsWith(k));
  return k ? SRV[k] + s.slice(k.length) : s;
}
function setLang(l){ document.cookie = `gp_lang=${l}; path=/; max-age=31536000; SameSite=Lax`; location.reload(); }

// ---------- Sunucu ----------
async function api(u, opt){
  opt = opt || {};
  if (opt.json !== undefined){ opt.method = opt.method || 'POST'; opt.body = JSON.stringify(opt.json); opt.headers = {'Content-Type':'application/json'}; }
  const r = await fetch(u, Object.assign({cache:'no-store'}, opt));
  if (!r.ok){ const t = (await r.text()).trim(); const e = new Error(srvMsg(t) || ('Hata ' + r.status)); e.status = r.status; throw e; }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
}
function setOffline(on){
  const o = $('#offline');
  if (on){ o.innerHTML = `${icon('wifi')}<span>Portala ulaşılamıyor. Laptop açık ve aynı Wi-Fi'de mi?</span><button type="button" id="retry">Tekrar dene</button>`; o.hidden = false; const b = $('#retry'); if (b) b.onclick = () => softRefresh(true); }
  else o.hidden = true;
}
async function refreshInfo(){ try{ S.info = await api('/api/info'); setOffline(false); }catch(e){ setOffline(true); } }
const acc = () => (S.info && S.info.access) || {};
// force: true = tam yenile (bekler), 'quick' = yalnızca yerel bölümleri yenile (hızlı), yoksa önbellekten hemen gel.
async function loadLib(force){
  try{
    S.lib = await api('/api/library' + (force === 'quick' ? '?refresh=quick' : force ? '?refresh=1' : ''));
    setOffline(false);
    for (const k of ['films','series','music','photos','books','docs','tools','uploads']) S.lib[k] = S.lib[k] || [];
    S.byPath = new Map();
    S.lib.films.forEach(f => S.byPath.set(f.path, {item:f, kind:'film'}));
    S.lib.series.forEach(s => (s.episodes||[]).forEach((e,i) => S.byPath.set(e.path, {item:e, kind:'dizi', show:s, idx:i})));
    if (S.lib.refreshing) softReload(1);
  }catch(e){ if (e.status === 401){ S.lib = null; await refreshInfo(); } else setOffline(true); }
}
// Sunucu listeyi anında eski önbellekten verdiyse arkada yeni tarama sürüyordur: biraz sonra tekrar sorulur,
// liste gerçekten değiştiyse sayfa sessizce güncellenir (izleme/yükleme gibi sayfalara dokunulmaz).
const libSig = l => ['films','series','music','photos','books','docs','tools','uploads'].map(k => (l[k]||[]).length).join('|');
let softT = 0;
function softReload(n){ // n: zincirin kaçıncı denemesi
  clearTimeout(softT);
  if (n > 8) return;
  softT = setTimeout(async () => {
    if (['izle','donustur','ayarlar','pano','yukle','aktar','eglence','kendim','oku','salon','telsiz'].includes(route().head)) return;
    const old = S.lib, sig = old && libSig(old);
    await loadLib(false);
    if (S.lib && S.lib !== old && libSig(S.lib) !== sig) render();
    if (S.lib && S.lib.refreshing) softReload(n + 1);
  }, 12000);
}
// Sekmeye dönünce / bağlantı geri gelince: sessizce güncelle, değişiklik varsa kaydırmayı bozmadan yeniden çiz
async function softRefresh(force){
  const before = S.lib ? libSig(S.lib) : '', info0 = JSON.stringify(S.info && S.info.addrs);
  await refreshInfo(); if (!S.info) return;
  if (acc().general) await loadLib(false);
  const h = route().head;
  const busy = ['izle','donustur','ayarlar','pano','yukle','aktar','eglence','kendim','oku','salon','telsiz'].includes(h);
  if (force || (!busy && ((S.lib ? libSig(S.lib) : '') !== before || JSON.stringify(S.info && S.info.addrs) !== info0))) render();
}

function every(ms, fn){ const id = setInterval(fn, ms); S.timers.push(id); return id; }
function clearTimers(){ S.timers.forEach(clearInterval); S.timers = []; S.ios.forEach(o => o.disconnect()); S.ios = []; }
// chunked: uzun listeleri (binlerce film/fotoğraf) tek seferde değil, ekrana yaklaştıkça parça parça basar
function chunked(el, items, fn, size){
  size = size || 120; let i = 0, s = null, wait = false;
  const stop = () => { window.removeEventListener('scroll', req); window.removeEventListener('resize', req); if (s) s.remove(); s = null; };
  const more = () => {
    const end = Math.min(items.length, i + size);
    el.insertAdjacentHTML('beforeend', items.slice(i, end).map(fn).join(''));
    i = end;
    if (i >= items.length) stop();
  };
  const check = () => {
    wait = false;
    if (!s || !s.isConnected){ stop(); return; }
    if (s.getBoundingClientRect().top < innerHeight + 800){ more(); if (s) req(); }
  };
  function req(){ if (!wait){ wait = true; setTimeout(check, 60); } }
  more();
  // geri dönüşte kaydırma konumunu geri yükleyebilmek için gerekli kadar parça önceden basılır
  const need = S.restoreY ? S.restoreY + innerHeight + 400 : 0;
  while (i < items.length && need && document.documentElement.scrollHeight < need) more();
  if (i >= items.length) return;
  s = document.createElement('div'); s.style.height = '40px'; el.after(s);
  window.addEventListener('scroll', req, {passive: true}); window.addEventListener('resize', req);
  S.ios.push({disconnect: stop});
  req();
}
function emptyBox(ic, title, body, actions){ return `<div class="empty"><div class="eb">${icon(ic)}</div><h3>${title}</h3><p>${body||''}</p>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`; }
// D: bölümün laptoptaki gerçek klasör adı (Türkçe kurulumda Filmler, İngilizcede Movies…)
const DIRN = {films:'Filmler', series:'Diziler', music:'Müzik', photos:'Fotoğraflar', books:'Kitaplar', docs:'Belgeler', tools:'Araçlar', uploads:'Yüklenenler', inbox:'Gelen Dosyalar'};
function D(k){ return (S.info && S.info.dirs && S.info.dirs[k]) || DIRN[k]; }
function folderHint(dir, ex){
  if (!isLocal) return `Laptoptaki portal klasörüne (<code>${dir}</code>) dosya eklenince burada kendiliğinden görünür.`;
  return `Portal klasöründeki <code>${dir}</code> klasörüne dosya koy; liste birkaç saniye içinde güncellenir.${ex?`<br>Örnek: <code>${ex}</code>`:''}`;
}
function skeleton(){ return `<div class="sk-page"><div class="sk sk-h"></div><div class="sk-grid">${'<div><div class="sk sk-c"></div><div class="sk sk-l"></div></div>'.repeat(9)}</div></div>`; }
function pageHead(ic, title, count, sub, right){
  return `<header class="lt"><div class="pt"><h1>${title}</h1>${count ? `<p class="lt-s">${count}</p>` : ''}</div>${right ? `<div class="lt-a">${right}</div>` : ''}</header>${sub ? `<p class="lt-d">${sub}</p>` : ''}`;
}
