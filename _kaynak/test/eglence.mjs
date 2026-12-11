// Eğlence API testi (calistir.mjs çağırır): node eglence.mjs <port> <laptopun ağ adresi>
// Telefonlar laptopun Wi-Fi adresinden bağlanmış gibi davranır (127.0.0.x adresleri laptop sayılır).
const P = process.argv[2] || 18080, LAN = process.argv[3];
console.log('\n12) Eğlence: anket, geri sayım, doğum günü, skor, beğeni, film gecesi, ortak müzik, yarışma');
{ const inf = await (await fetch(`http://${LAN}:${P}/api/info`)).json();
  console.log(`  (telefonlar ${LAN} adresinden bağlanıyor)`);
  if (inf.access && inf.access.local){ console.log(`  ! ${LAN} adresi bu bilgisayardan "laptop" sayıldı; telefon testleri bu ağda yapılamıyor, ATLANDI`); process.exit(0); } }
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const call = async (host, body) => { const B = `http://${host}:${P}`; const r = await fetch(B + '/api/eg' + (body ? '' : `?k=${host}`), body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify(body) } : {}); const res = { s: r.status, j: r.ok ? await r.json() : await r.text() }; if (!r.ok && process.env.EG_DEBUG) console.log('    (' + (body && body.act) + ' → ' + r.status + ' ' + res.j.trim() + ')'); return res; };
const A = (body) => call(LAN, Object.assign({ k: 'tel-a', name: 'Ayşe' }, body));
const Bp = (body) => call(LAN, Object.assign({ k: 'tel-b', name: 'Burak' }, body));
const L = (body) => call('127.0.0.1', Object.assign({ name: 'Laptop' }, body));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// anket
let r = await A({ act: 'poll.add', q: 'Pazar ne yiyelim?', opts: ['Mantı', 'Pide', ''] });
const poll = r.j.polls[0]; { const r2 = await Bp({ act: 'poll.add', q: 'x', opts: ['a', 'b'] }); ok(r2.s === 429, 'Hız sınırı: 2 sn içinde ikinci ekleme reddedildi'); } ok(r.s === 200 && poll.opts.length === 2 && poll.can, 'Anket açıldı (boş seçenek atıldı), açan silebilir');
await sleep(2100);
r = await Bp({ act: 'poll.vote', id: poll.id, opt: 1 }); ok(r.j.polls[0].counts[1] === 1 && r.j.polls[0].mine === 1 && !r.j.polls[0].can, 'Başka telefon oy verdi; silme yetkisi yok');
r = await Bp({ act: 'poll.del', id: poll.id }); ok(r.s === 403, 'Başka telefon anketi silemiyor (403)');
r = await A({ act: 'poll.vote', id: poll.id, opt: 0 }); r = await A({ act: 'poll.vote', id: poll.id, opt: 0 }); ok(r.j.polls[0].total === 2, 'Aynı cihazın ikinci oyu tekrar sayılmıyor');
// geri sayım, doğum günü
await sleep(2100);
const now = Math.floor(Date.now() / 1000), d = new Date();
r = await A({ act: 'cd.add', title: 'Limana varış', at: now + 3 * 86400 }); ok(r.j.countdowns.some(c => c.title === 'Limana varış'), 'Geri sayım eklendi');
r = await A({ act: 'cd.add', title: 'Geçmiş', at: now - 5 * 86400 }); ok(r.s === 400 || r.s === 429, 'Çok eski tarih reddedildi');
await sleep(2100);
r = await Bp({ act: 'bd.add', name: 'Kaptan', day: d.getDate(), month: d.getMonth() + 1 }); ok(r.j.birthdays.some(b => b.name === 'Kaptan'), 'Bugünkü doğum günü eklendi');
const bd = r.j.birthdays.find(b => b.name === 'Kaptan');
r = await A({ act: 'bd.del', id: bd.id }); ok(r.s === 403, 'Başkasının eklediği doğum günü silinemiyor');
r = await L({ act: 'bd.del', id: bd.id }); ok(r.s === 200 && !r.j.birthdays.some(b => b.id === bd.id), 'Laptop silebiliyor');
// skor, beğeni
await sleep(2100); r = await A({ act: 'score', game: '2048', score: 1500 }); r = await Bp({ act: 'score', game: '2048', score: 3200 }); ok(r.j.scores['2048'][0].name === 'Burak', '2048 skor tablosu büyükten küçüğe');
r = await A({ act: 'score', game: 'sudoku', score: 400 }); r = await Bp({ act: 'score', game: 'sudoku', score: 300 }); ok(r.j.scores.sudoku[0].score === 300, 'Sudoku: kısa süre önde');
r = await A({ act: 'score', game: 'hile', score: 9 }); ok(r.s === 400, 'Bilinmeyen oyun reddedildi');
r = await A({ act: 'like', path: 'Fotoğraflar/x.jpg' }); ok(r.j.likes['Fotoğraflar/x.jpg'] === 1 && r.j.mylikes.includes('Fotoğraflar/x.jpg'), 'Beğeni sayıldı');
r = await A({ act: 'like', path: 'Fotoğraflar/x.jpg' }); ok(!r.j.likes['Fotoğraflar/x.jpg'], 'İkinci dokunuş beğeniyi geri aldı');
// film gecesi
r = await A({ act: 'party.start', path: 'Filmler/Fener (2024).mp4', kind: 'film', title: 'Fener', pos: 0 });
r = await A({ act: 'party.ctl', playing: true, pos: 12 }); ok(r.j.party.active && r.j.party.playing && r.j.party.pos === 12, 'Film gecesi başladı ve oynuyor');
await sleep(1000); r = await call(LAN);
const tgt = r.j.party.pos + (r.j.now - r.j.party.at) / 1000; ok(tgt > 12.8 && tgt < 14, `Katılan telefon doğru konumu hesaplıyor (${tgt.toFixed(1)} sn)`);
r = await Bp({ act: 'party.stop' }); ok(!r.j.party.active, 'Film gecesi bitirildi');
// ortak müzik
await sleep(2100); r = await A({ act: 'jb.add', path: 'Müzik/a.mp3', title: '01 Birinci', album: 'X' }); await sleep(2100);
r = await A({ act: 'jb.add', path: 'Müzik/b.mp3', title: '02 İkinci', album: 'X' }); await sleep(2100);
r = await Bp({ act: 'jb.add', path: 'Müzik/c.mp3', title: '03 Üçüncü', album: 'X' });
ok(r.j.jb.now && r.j.jb.now.title === '01 Birinci' && r.j.jb.queue.length === 2, 'İlk şarkı çalıyor, 2 şarkı sırada');
const third = r.j.jb.queue.find(t => t.title === '03 Üçüncü');
r = await A({ act: 'jb.vote', id: third.id }); ok(r.j.jb.queue[0].title === '03 Üçüncü', 'Oy alan şarkı öne geçti');
r = await Bp({ act: 'jb.next', id: 0 }); ok(r.s === 403, 'Başkasının şarkısını telefon geçemiyor');
r = await L({ act: 'jb.next', id: 0 }); ok(r.j.jb.now.title === '03 Üçüncü', 'Laptop geçince en çok oy alan çaldı');
r = await A({ act: 'jb.speaker', on: true }); ok(r.s === 403, 'Hoparlörü yalnızca laptop açabilir');
// yarışma
r = await A({ act: 'quiz.start', pack: 1 }); await A({ act: 'quiz.join' }); r = await Bp({ act: 'quiz.join' });
ok(r.j.quiz.phase === 'lobby' && r.j.quiz.players.length === 2 && !r.j.quiz.host, 'Yarışma lobisi: 2 oyuncu, Burak sunucu değil');
r = await Bp({ act: 'quiz.next' }); ok(r.s === 403, 'Sunucu olmayan soruyu geçemiyor');
r = await A({ act: 'quiz.next' }); ok(r.j.quiz.phase === 'q' && r.j.quiz.opts.length === 4 && r.j.quiz.correct === undefined, 'Soru geldi, doğru cevap gizli');
r = await A({ act: 'quiz.answer', choice: 1 }); r = await Bp({ act: 'quiz.answer', choice: 0 });
ok(r.j.quiz.phase === 'reveal' && r.j.quiz.correct === 1, 'Herkes cevaplayınca sonuç açıldı');
const sc = Object.fromEntries(r.j.quiz.players.map(p => [p.name, p.score])); ok(sc['Ayşe'] > 900 && sc['Burak'] === 0, `Puanlar doğru (Ayşe ${sc['Ayşe']}, Burak ${sc['Burak']})`);
for (let i = 0; i < 9; i++){ await A({ act: 'quiz.next' }); await A({ act: 'quiz.next' }); }
r = await A({ act: 'quiz.next' }); ok(r.j.quiz.phase === 'end', 'Son sorudan sonra sonuçlar');
r = await A({ act: 'quiz.end' }); ok(!r.j.quiz.active, 'Yarışma kapandı');
// yetkisiz istek
const bad = await fetch(`http://${LAN}:${P}/api/eg`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://kotu.site' }, body: '{"act":"poll.add"}' });
ok(bad.status === 403, 'Başka siteden gelen istek reddedildi');
console.log(fails ? `\nBAŞARISIZ: ${fails}` : '\nEĞLENCE TESTLERİ GEÇTİ'); process.exit(fails ? 1 : 0);
