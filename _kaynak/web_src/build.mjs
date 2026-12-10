// Parçaları tek bir index.html'e birleştirir. Kullanım: node build.mjs [çıktı]  — ya da başka betikten import { build }.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translateJS, trText } from './i18n.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = f => fs.readFileSync(path.join(HERE, 'src', f), 'utf8');
const list = d => fs.readdirSync(path.join(HERE, 'src', d)).filter(f => !f.startsWith('_')).sort();

// lang 'en': Türkçe kaynak derleme anında çevrilir (en.json). report: çevrilemeyen parçalar.
export function build(lang = 'tr', report) {
  const css = list('css').map(f => read('css/' + f)).join('\n');
  let js = list('js').map(f => `/* ===== ${f} ===== */\n` + read('js/' + f)).join('\n');
  let html = read('head.html');
  if (lang === 'en') {
    const dict = JSON.parse(fs.readFileSync(path.join(HERE, 'en.json'), 'utf8'));
    const miss = new Set(), used = new Set();
    js = translateJS(js, dict, miss, used);
    js = js.replace("const LANG = 'tr';", "const LANG = 'en';").replace('const SRV = {};', 'const SRV = ' + JSON.stringify(dict.server || {}) + ';');
    const head = html.split('<style>');
    html = trText(head[0], dict.phrase, miss, true).replace('<html lang="tr"', '<html lang="en"') + '<style>' + head.slice(1).join('<style>').replace(/<body>[\s\S]*$/, m => trText(m, dict.phrase, miss, true));
    if (report) { report.miss = [...miss]; report.unusedFull = Object.keys(dict.full || {}).filter(k => !used.has(k)); }
  }
  html = html.replace('/*CSS*/', () => css).replace('<!--JS-->', () => `<script>\n(function(){\n"use strict";\n${js}\n})();\n</script>`);
  return html;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] || path.join(HERE, 'out', 'index.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const html = build();
  fs.writeFileSync(out, html);
  const rep = {};
  const en = build('en', rep);
  const outEn = out.replace(/\.html$/, '.en.html');
  fs.writeFileSync(outEn, en);
  try { new Function(en.match(/<script>\n([\s\S]*?)<\/script>\s*<\/body>/)[1]); } catch (e) { console.log('İNGİLİZCE JS HATASI:', e.message); process.exitCode = 1; }
  console.log(`yazıldı: ${outEn}  (${(en.length / 1024).toFixed(1)} KB)`);
  if (rep.unusedFull.length) console.log('kullanılmayan tam çeviriler (kaynak değişmiş):', rep.unusedFull);
  const tr = rep.miss.filter(m => /[çğıöşüÇĞİÖŞÜ]/.test(m));
  console.log(`çevrilmemiş Türkçe karakterli parça: ${tr.length}`);
  if (process.env.GP_MISS) console.log(tr.join('\n'));
  // CSP denetimi: dış adres var mı?
  const ext = [...html.matchAll(/(?:src|href)=["'](https?:)?\/\/[^"']+/g)].map(m => m[0]);
  const ext2 = [...html.matchAll(/url\(\s*["']?https?:[^)]+\)/g)].map(m => m[0]);
  console.log(`yazıldı: ${out}  (${(html.length / 1024).toFixed(1)} KB)`);
  console.log('dış kaynak:', [...ext, ...ext2].length ? [...ext, ...ext2] : 'yok');
}
