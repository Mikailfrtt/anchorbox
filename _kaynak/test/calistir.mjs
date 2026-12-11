// Anchorbox test paketi. Gerçek içeriğe DOKUNMAZ: portalı geçici bir klasörde, 18080 portunda başlatır.
// Kullanım (proje klasöründen):  node _kaynak/test/calistir.mjs [exe yolu]
//   exe verilmezse önce Anchorbox_yeni.exe, yoksa Anchorbox.exe denenir.
// Gerekenler: Node 24+, Google Chrome (arayüz ve Aktar testleri için).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = 18080;
const exe = process.argv[2] ? path.resolve(process.argv[2])
  : [path.join(ROOT, 'Anchorbox_yeni.exe'), path.join(ROOT, 'Anchorbox.exe')].find(f => fs.existsSync(f));
if (!exe || !fs.existsSync(exe)) { console.error('Exe bulunamadı'); process.exit(2); }

const portFree = p => new Promise(res => { const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true))).listen(p); });
// lan: gerçek yerel ağ adresi (Wi-Fi önce). VPN'ler (Radmin, Tailscale…), sanal ağlar ve 169.254 adresleri atlanır.
const lan = () => {
  const priv = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const c = [];
  for (const [n, a] of Object.entries(os.networkInterfaces())) for (const x of a)
    if (x.family === 'IPv4' && !x.internal && priv(x.address) && !/vEthernet|VirtualBox|VMware|WSL|Loopback|VPN|Radmin|Tailscale|ZeroTier|Hamachi/i.test(n)) c.push({ n, ip: x.address });
  c.sort((a, b) => (/wi-?fi|wlan|kablosuz/i.test(b.n) ? 1 : 0) - (/wi-?fi|wlan|kablosuz/i.test(a.n) ? 1 : 0));
  return c.length ? c[0].ip : '';
};

if (!(await portFree(PORT))) { console.error(`${PORT} portu dolu; başka bir test portalı açık olabilir`); process.exit(2); }
const lsFree = await portFree(53317);
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-test-'));
const TD = path.join(W, 'portal'); fs.mkdirSync(path.join(TD, 'Filmler'), { recursive: true });
console.log(`Exe : ${exe}\nKlasör: ${TD}\nLocalSend testleri: ${lsFree ? 'açık' : 'ATLANIYOR (53317 dolu: gerçek portal ya da LocalSend açık)'}\n`);

const proc = spawn(exe, ['-dir', TD, '-port', String(PORT), '-no-browser'], { stdio: 'ignore' });
let up = false;
for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${PORT}/api/info`)).ok; } catch (e) { await new Promise(r => setTimeout(r, 250)); } }
let code = 1;
try {
  if (!up) throw new Error('portal açılmadı');
  const run = (f, args) => { try { execFileSync(process.execPath, [path.join(HERE, f), ...args], { stdio: 'inherit' }); return 0; } catch (e) { return e.status || 1; } };
  const a = run('temel.mjs', [String(PORT), TD]);
  const b = run('aktar.mjs', [W, TD, lan(), String(PORT), lsFree ? 'ls' : 'no-ls']);
  const c = lan() ? run('eglence.mjs', [String(PORT), lan()]) : (console.log('Eğlence testleri: ATLANIYOR (ağ adresi yok)'), 0);
  execFileSync('python', ['-I', path.join(HERE, 'epub_yap.py'), path.join(TD, 'Kitaplar', 'Test Kitap.epub')]);
  await fetch(`http://127.0.0.1:${PORT}/api/library?refresh=1`);
  const k = lan() ? run('kendim.mjs', [String(PORT), lan(), TD]) : 0;
  const tz = run('telsiz.mjs', [String(PORT)]);
  const g = lan() ? run('gemi.mjs', [String(PORT), lan(), TD]) : 0;
  // İngilizce klasörlü kurulum: Movies klasörü olan boş bir portal İngilizce klasör adlarını kullanmalı
  const TE = path.join(W, 'en'); fs.mkdirSync(path.join(TE, 'Movies'), { recursive: true });
  fs.writeFileSync(path.join(TE, 'Movies', 'Test Movie (2020).mp4'), Buffer.alloc(2048));
  const pe = spawn(exe, ['-dir', TE, '-port', '18095', '-no-browser'], { stdio: 'ignore' });
  let info = null;
  for (let i = 0; i < 40 && !info; i++) { try { info = await (await fetch('http://127.0.0.1:18095/api/info')).json(); } catch (e) { await new Promise(r => setTimeout(r, 250)); } }
  const lib = info ? await (await fetch('http://127.0.0.1:18095/api/library?refresh=1')).json() : {};
  const okEn = info && info.dirs.films === 'Movies' && info.dirs.music === 'Music' && info.dirs.inbox === 'Incoming' && info.lang_tr === false
    && fs.existsSync(path.join(TE, 'Documents')) && !fs.existsSync(path.join(TE, 'Filmler')) && (lib.films || []).some(f => f.path.startsWith('Movies/'));
  console.log((okEn ? '  ✓ ' : '  ✗ ') + 'İngilizce klasörlü kurulum: Movies/Music/Documents/Incoming kullanıldı, film listede');
  try { pe.kill(); } catch (e) { /* */ }
  code = a || b || c || k || tz || g || (okEn ? 0 : 1);
} catch (e) { console.error('HATA:', e.message); }
finally {
  try { proc.kill(); } catch (e) { /* */ }
  await new Promise(r => setTimeout(r, 800));
  try { fs.rmSync(W, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.log('(geçici test klasörü silinemedi, Windows sonra temizler: ' + W + ')'); }
}
console.log(code ? '\n=== TESTLER BAŞARISIZ ===' : '\n=== TÜM TEST PAKETİ GEÇTİ ===');
process.exit(code);
