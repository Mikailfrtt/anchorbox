// Derleme zamanı çeviri: Türkçe kaynak olduğu gibi kalır, İngilizce sayfa üretilirken JS içindeki
// dize ve şablon metinleri (yalnızca metin; kod/kimlik asla) sözlükle değiştirilir.
//   en.json: { "full": { "<şablonun ham hali>": "<İngilizcesi>" }, "phrase": { "Türkçe": "English" }, "html": {...} }
// full: kelime sırası değişen cümleler (şablonun tamamı), phrase: etiketler arasındaki metin parçaları.

// JS kaynağını parçalara ayırır: {t:'code'|'str'|'tpl'|'com', raw}
export function tokenize(src) {
  const out = []; let i = 0, code = '';
  const flush = () => { if (code) { out.push({ t: 'code', raw: code }); code = ''; } };
  const prevSig = () => { const m = code.match(/(\S)\s*$/); if (m) return m[1]; for (let k = out.length - 1; k >= 0; k--) { if (out[k].t === 'code') { const mm = out[k].raw.match(/(\S)\s*$/); if (mm) return mm[1]; } else if (out[k].t !== 'com') return 'x'; } return ''; };
  const prevWord = () => { const m = code.match(/([A-Za-z_$][\w$]*)\s*$/); return m ? m[1] : ''; };
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { flush(); const e = src.indexOf('\n', i); const j = e < 0 ? src.length : e; out.push({ t: 'com', raw: src.slice(i, j) }); i = j; continue; }
    if (c === '/' && n === '*') { flush(); const j = src.indexOf('*/', i + 2) + 2; out.push({ t: 'com', raw: src.slice(i, j) }); i = j; continue; }
    if (c === '"' || c === "'") { flush(); let j = i + 1; while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; j++; } out.push({ t: 'str', q: c, raw: src.slice(i + 1, j) }); i = j + 1; continue; }
    if (c === '`') { flush(); const j = tplEnd(src, i); out.push({ t: 'tpl', raw: src.slice(i + 1, j) }); i = j + 1; continue; }
    if (c === '/') { // düzenli ifade mi bölme mi?
      const p = prevSig(), w = prevWord();
      if (!p || '(,=:[!&|?{};+-*%<>~^'.includes(p) || ['return', 'typeof', 'case', 'in', 'of'].includes(w)) {
        let j = i + 1, cls = false;
        while (j < src.length) { const d = src[j]; if (d === '\\') { j += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; j++; }
        j++; while (/[a-z]/.test(src[j] || '')) j++;
        code += src.slice(i, j); i = j; continue;
      }
    }
    code += c; i++;
  }
  flush();
  return out;
}

// tplEnd: şablonun kapanış ` konumu (${ ... } içindeki iç içe dize/şablonlar atlanır)
function tplEnd(src, i) {
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '`') return j;
    if (c === '$' && src[j + 1] === '{') { j = exprEnd(src, j + 2); continue; }
    j++;
  }
  return j;
}
function exprEnd(src, j) {
  let depth = 1;
  while (j < src.length && depth) {
    const c = src[j];
    if (c === '"' || c === "'") { j++; while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; j++; } j++; continue; }
    if (c === '`') { j = tplEnd(src, j) + 1; continue; }
    if (c === '{') depth++; else if (c === '}') depth--;
    j++;
  }
  return j;
}

// tplParts: şablonu sabit metin ve ${ifade} parçalarına böler; ifadelerin içi de tokenize edilir.
export function tplParts(raw) {
  const parts = []; let j = 0, s = '';
  while (j < raw.length) {
    if (raw[j] === '\\') { s += raw.slice(j, j + 2); j += 2; continue; }
    if (raw[j] === '$' && raw[j + 1] === '{') { parts.push({ t: 'text', raw: s }); s = ''; const e = exprEnd(raw, j + 2); parts.push({ t: 'expr', raw: raw.slice(j + 2, e - 1) }); j = e; continue; }
    s += raw[j]; j++;
  }
  parts.push({ t: 'text', raw: s });
  return parts;
}

const TRCH = /[çğıöşüÇĞİÖŞÜ]/;
const ATTR = /\b(placeholder|aria-label|title|alt)="([^"]*)"/g;

// metin içindeki (HTML etiketleri arasındaki) parçaları ve öznitelik değerlerini çevirir.
// inTpl: şablon metni (etiketler arasındaki her yazı arayüz yazısıdır); değilse yalnızca Türkçe görünenler raporlanır.
export function trText(text, P, miss, inTpl) {
  if (!inTpl && /^[a-zçğıöşü]+$/.test(text)) return text; // 'film', 'dosya': simge adı ya da anahtar olabilir
  text = text.replace(ATTR, (m, a, v) => `${a}="${trPhrase(v, P, miss, inTpl)}"`);
  let inCode = false; // <code> içindeki yazılar (klasör adları, dosya yolları) çevrilmez
  return text.split(/(<[^>]*>)/).map(seg => {
    if (seg.startsWith('<')) { if (/^<code\b/i.test(seg)) inCode = true; else if (/^<\/code>/i.test(seg)) inCode = false; return seg; }
    if (inCode) return seg;
    // bir önceki parçada açılmış etiketin kuyruğu ('" class="x">Metin') ya da sonraki etiketin başı ('Metin <span class="')
    let pre = '', post = '';
    const a = seg.match(/^([^<>]*>)([\s\S]*)$/);
    if (a) { pre = a[1]; seg = a[2]; }
    const b = seg.match(/^([^<]*?)(<[\s\S]*)$/);
    if (b) { seg = b[1]; post = b[2]; }
    return pre + trPhrase(seg, P, miss, inTpl) + post;
  }).join('');
}
function trPhrase(seg, P, miss, inTpl) {
  const m = seg.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const core = m[2];
  if (!core) return seg;
  if (P[core] !== undefined) return m[1] + P[core] + m[3];
  const letters = /[A-Za-zçğıöşüÇĞİÖŞÜ]{2}/.test(core);
  if (letters && (TRCH.test(core) || /\s/.test(core) || /^[A-ZÇĞİÖŞÜ][a-zçğıöşü]/.test(core) || (inTpl && !/[=#{};]/.test(core)))) miss.add(core);
  return seg;
}

// translate: JS kaynağının İngilizcesini üretir; çevrilemeyen Türkçe parçaları miss'e ekler
export function translateJS(src, dict, miss, used) {
  const F = dict.full || {}, P = dict.phrase || {};
  const tr = toks => toks.map((tk, i) => {
    if ((tk.t === 'str' || tk.t === 'tpl') && i > 0 && toks[i - 1].t === 'com' && toks[i - 1].raw === '/*nt*/') return tk.t === 'str' ? tk.q + tk.raw + tk.q : '`' + tk.raw + '`'; // çevrilmez (klasör adı vb.)
    if (tk.t === 'str') {
      if (F[tk.raw] !== undefined) { used.add(tk.raw); return tk.q + F[tk.raw] + tk.q; }
      return tk.q + trText(tk.raw, P, miss, false) + tk.q;
    }
    if (tk.t === 'tpl') {
      if (F[tk.raw] !== undefined) { used.add(tk.raw); return '`' + F[tk.raw] + '`'; }
      return '`' + tplParts(tk.raw).map(p => p.t === 'expr' ? '${' + tr(tokenize(p.raw)) + '}' : trText(p.raw, P, miss, true)).join('') + '`';
    }
    return tk.raw;
  }).join('');
  return tr(tokenize(src));
}
