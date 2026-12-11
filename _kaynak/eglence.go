package main

// Eğlence: anket, geri sayım, doğum günleri, oyun skorları, fotoğraf beğenileri (kalıcı, _veri/eglence.json)
// ve canlı ortak etkinlikler: film gecesi, ortak müzik (jukebox), bilgi yarışması (bellekte).
// Kimse laptoptaki bir dosyayı silemez ya da değiştiremez; burada yalnızca bu bölümün kendi verisi tutulur.
// Bir kaydı yalnızca onu ekleyen cihaz (cihaz anahtarı) ya da laptop kaldırabilir.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type egPoll struct {
	ID     int64          `json:"id"`
	Q      string         `json:"q"`
	Opts   []string       `json:"opts"`
	By     string         `json:"by"`
	Owner  string         `json:"owner"`
	Time   int64          `json:"time"`
	Closed bool           `json:"closed"`
	Votes  map[string]int `json:"votes"` // cihaz anahtarı → seçenek
}

type egCountdown struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	At    int64  `json:"at"` // unix sn
	By    string `json:"by"`
	Owner string `json:"owner"`
}

type egBirthday struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Day   int    `json:"day"`
	Month int    `json:"month"`
	Owner string `json:"owner"`
}

type egScore struct {
	Name  string `json:"name"`
	Score int    `json:"score"`
	Time  int64  `json:"time"`
}

type egData struct {
	Polls      []*egPoll            `json:"polls"`
	Countdowns []*egCountdown       `json:"countdowns"`
	Birthdays  []*egBirthday        `json:"birthdays"`
	Scores     map[string][]egScore `json:"scores"`
	Likes      map[string][]string  `json:"likes"` // fotoğraf yolu → beğenen cihaz anahtarları
	Salon      string               `json:"salon"` // salon ekranındaki not (günün menüsü vb.), yalnız laptop yazar
}

// ---- canlı etkinlikler ----

type egParty struct {
	Active  bool    `json:"active"`
	Path    string  `json:"path"`
	Kind    string  `json:"kind"`
	Title   string  `json:"title"`
	Playing bool    `json:"playing"`
	Pos     float64 `json:"pos"`
	At      int64   `json:"at"` // pos'un ayarlandığı sunucu zamanı (ms)
	By      string  `json:"by"`
}

type egTrack struct {
	ID     int64           `json:"id"`
	Path   string          `json:"path"`
	Title  string          `json:"title"`
	Album  string          `json:"album"`
	Cover  string          `json:"cover"`
	By     string          `json:"by"`
	Owner  string          `json:"-"`
	Voters map[string]bool `json:"-"`
	Votes  int             `json:"votes"`
	Mine   bool            `json:"mine"`
	Voted  bool            `json:"voted"`
}

type egQuizAns struct {
	Name   string
	Choice int
	Ms     int64
}

type egQuiz struct {
	Active   bool
	Pack     int
	Q        int
	Phase    string // lobby | q | reveal | end
	Deadline int64  // ms
	Started  int64  // sorunun başladığı an (ms)
	Host     string
	Players  map[string]string // cihaz anahtarı → ad
	Scores   map[string]int    // cihaz anahtarı → puan
	Answers  map[string]egQuizAns
}

type quizPack struct {
	ID    string            `json:"id"`
	Title map[string]string `json:"title"`
	Q     []struct {
		TR []string `json:"tr"`
		EN []string `json:"en"`
		A  int      `json:"a"`
	} `json:"q"`
}

const quizSecs = 20

var (
	egMu      sync.Mutex
	eg        = egData{Scores: map[string][]egScore{}, Likes: map[string][]string{}}
	party     egParty
	jbQueue   []*egTrack
	jbNow     *egTrack
	jbNowAt   int64
	jbSpeaker bool
	quiz      = egQuiz{Phase: "lobby"}
	quizPacks []quizPack
	egLastAdd = map[string]time.Time{}
	egSeq     int64
)

func egPath() string { return filepath.Join(dataDir, "eglence.json") }

func loadEglence() {
	if b, err := os.ReadFile(egPath()); err == nil {
		egMu.Lock()
		json.Unmarshal(b, &eg)
		if eg.Scores == nil {
			eg.Scores = map[string][]egScore{}
		}
		if eg.Likes == nil {
			eg.Likes = map[string][]string{}
		}
		for _, p := range eg.Polls {
			if p.Votes == nil {
				p.Votes = map[string]int{}
			}
		}
		egMu.Unlock()
	}
	if b, err := webFS.ReadFile("web/quiz.json"); err == nil {
		var q struct{ Packs []quizPack }
		if json.Unmarshal(b, &q) == nil {
			quizPacks = q.Packs
		}
	}
}

func saveEglenceLocked() {
	b, _ := json.Marshal(eg)
	tmp := egPath() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, egPath())
	}
}

func egID() int64 {
	id := time.Now().UnixMilli()
	if id <= egSeq {
		id = egSeq + 1
	}
	egSeq = id
	return id
}

func clip(s string, n int) string {
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 && r != '\n' {
			return -1
		}
		return r
	}, s))
	if utf8.RuneCountInString(s) > n {
		s = string([]rune(s)[:n])
	}
	return s
}

func nowMs() int64 { return time.Now().UnixMilli() }

// ---- durum (her cihaz 1-2 sn'de bir sorar) ----

func egState(k string, local bool, lang string) map[string]any {
	quizTick()
	polls := []map[string]any{}
	for i := len(eg.Polls) - 1; i >= 0; i-- {
		p := eg.Polls[i]
		counts := make([]int, len(p.Opts))
		for _, v := range p.Votes {
			if v >= 0 && v < len(counts) {
				counts[v]++
			}
		}
		my, ok := p.Votes[k]
		if !ok {
			my = -1
		}
		polls = append(polls, map[string]any{"id": p.ID, "q": p.Q, "opts": p.Opts, "counts": counts, "total": len(p.Votes), "mine": my,
			"by": p.By, "time": p.Time, "closed": p.Closed, "can": local || (k != "" && p.Owner == k)})
	}
	cds := []map[string]any{}
	for _, c := range eg.Countdowns {
		cds = append(cds, map[string]any{"id": c.ID, "title": c.Title, "at": c.At, "by": c.By, "can": local || (k != "" && c.Owner == k)})
	}
	sort.Slice(cds, func(i, j int) bool { return cds[i]["at"].(int64) < cds[j]["at"].(int64) })
	bds := []map[string]any{}
	for _, b := range eg.Birthdays {
		bds = append(bds, map[string]any{"id": b.ID, "name": b.Name, "day": b.Day, "month": b.Month, "can": local || (k != "" && b.Owner == k)})
	}
	q := []map[string]any{}
	for _, t := range jbQueue {
		t.Votes, t.Voted, t.Mine = len(t.Voters), t.Voters[k], local || (k != "" && t.Owner == k)
		q = append(q, map[string]any{"id": t.ID, "path": t.Path, "title": t.Title, "album": t.Album, "cover": t.Cover, "by": t.By, "votes": t.Votes, "voted": t.Voted, "mine": t.Mine})
	}
	jb := map[string]any{"queue": q, "speaker": jbSpeaker, "at": jbNowAt}
	if jbNow != nil {
		jb["now"] = map[string]any{"id": jbNow.ID, "path": jbNow.Path, "title": jbNow.Title, "album": jbNow.Album, "cover": jbNow.Cover, "by": jbNow.By}
	}
	likes, mine := map[string]int{}, []string{}
	for p, l := range eg.Likes {
		likes[p] = len(l)
		for _, x := range l {
			if x == k {
				mine = append(mine, p)
			}
		}
	}
	return map[string]any{"now": nowMs(), "polls": polls, "countdowns": cds, "birthdays": bds, "party": party, "jb": jb,
		"quiz": quizView(k, local, lang), "packs": packList(lang), "scores": eg.Scores, "likes": likes, "mylikes": mine, "salon": eg.Salon}
}

func packList(lang string) []map[string]any {
	out := []map[string]any{}
	for i, p := range quizPacks {
		out = append(out, map[string]any{"i": i, "title": pick(p.Title, lang), "n": len(p.Q)})
	}
	return out
}

func pick(m map[string]string, lang string) string {
	if v, ok := m[lang]; ok && v != "" {
		return v
	}
	return m["tr"]
}

func quizView(k string, local bool, lang string) map[string]any {
	v := map[string]any{"active": quiz.Active, "phase": quiz.Phase, "host": local || (k != "" && quiz.Host == k), "joined": quiz.Players[k] != ""}
	if !quiz.Active {
		return v
	}
	p := quizPacks[quiz.Pack]
	v["pack"] = pick(p.Title, lang)
	v["n"], v["qi"], v["deadline"] = len(p.Q), quiz.Q, quiz.Deadline
	players := []map[string]any{}
	for key, name := range quiz.Players {
		_, ans := quiz.Answers[key]
		players = append(players, map[string]any{"name": name, "score": quiz.Scores[key], "answered": ans, "me": key == k})
	}
	sort.Slice(players, func(i, j int) bool { return players[i]["score"].(int) > players[j]["score"].(int) })
	v["players"] = players
	if quiz.Phase == "q" || quiz.Phase == "reveal" {
		qq := p.Q[quiz.Q]
		t := qq.TR
		if lang == "en" && len(qq.EN) == 5 {
			t = qq.EN
		}
		v["q"], v["opts"] = t[0], t[1:]
		if a, ok := quiz.Answers[k]; ok {
			v["mine"] = a.Choice
		} else {
			v["mine"] = -1
		}
		v["answered"] = len(quiz.Answers)
		if quiz.Phase == "reveal" {
			v["correct"] = qq.A
			counts := []int{0, 0, 0, 0}
			for _, a := range quiz.Answers {
				if a.Choice >= 0 && a.Choice < 4 {
					counts[a.Choice]++
				}
			}
			v["counts"] = counts
		}
	}
	return v
}

// quizTick: süre dolduysa ya da herkes cevapladıysa soruyu kapatır ve puanlar.
func quizTick() {
	if !quiz.Active || quiz.Phase != "q" {
		return
	}
	if nowMs() < quiz.Deadline && len(quiz.Answers) < len(quiz.Players) {
		return
	}
	qq := quizPacks[quiz.Pack].Q[quiz.Q]
	total := int64(quizSecs * 1000)
	for key, a := range quiz.Answers {
		if a.Choice == qq.A {
			left := total - (a.Ms - quiz.Started)
			if left < 0 {
				left = 0
			}
			quiz.Scores[key] += 500 + int(500*left/total)
		}
	}
	quiz.Phase = "reveal"
}

func handleEglence(w http.ResponseWriter, r *http.Request) {
	a := accessOf(r)
	if !a.General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	lang := "tr"
	if pageLangEN(r) {
		lang = "en"
	}
	if r.Method == http.MethodGet {
		k := clip(r.URL.Query().Get("k"), 64)
		egMu.Lock()
		st := egState(k, a.Local, lang)
		b, _ := json.Marshal(st)
		egMu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(b)
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "desteklenmiyor", 405)
		return
	}
	var q struct {
		Act, K, Name, Q, Title, Path, Kind, Album, Cover, Game string
		Opts                                                   []string
		ID                                                     int64
		Opt, Day, Month, Score, Pack, Choice                   int
		At                                                     int64
		Playing, On                                            bool
		Pos                                                    float64
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&q); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	k := clip(q.K, 64)
	if k == "" && !a.Local {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	if a.Local && k == "" {
		k = "laptop"
	}
	name := clip(q.Name, 40)
	if name == "" {
		name = "Anonim"
	}
	can := func(owner string) bool { return a.Local || (owner != "" && owner == k) }
	ip := clientIP(r)
	egMu.Lock()
	defer egMu.Unlock()
	// ekleme işlemlerinde basit hız sınırı (2 sn'de bir)
	if strings.HasSuffix(q.Act, ".add") && !a.Local {
		if time.Since(egLastAdd[ip]) < 2*time.Second {
			http.Error(w, "Biraz yavaş: 2 saniyede bir ekleyebilirsin", 429)
			return
		}
		if len(egLastAdd) > 500 {
			egLastAdd = map[string]time.Time{}
		}
		egLastAdd[ip] = time.Now()
	}
	save := true
	switch q.Act {
	case "poll.add":
		qs := clip(q.Q, 200)
		var opts []string
		for _, o := range q.Opts {
			if o = clip(o, 80); o != "" {
				opts = append(opts, o)
			}
		}
		if qs == "" || len(opts) < 2 || len(opts) > 6 {
			http.Error(w, "Soru ve 2–6 seçenek gerekli", 400)
			return
		}
		eg.Polls = append(eg.Polls, &egPoll{ID: egID(), Q: qs, Opts: opts, By: name, Owner: k, Time: time.Now().Unix(), Votes: map[string]int{}})
		if len(eg.Polls) > 60 {
			eg.Polls = eg.Polls[len(eg.Polls)-60:]
		}
	case "poll.vote":
		p := findPoll(q.ID)
		if p == nil || p.Closed || q.Opt < -1 || q.Opt >= len(p.Opts) {
			http.Error(w, "Anket bulunamadı ya da kapalı", 400)
			return
		}
		if q.Opt == -1 {
			delete(p.Votes, k)
		} else {
			p.Votes[k] = q.Opt
		}
	case "poll.close", "poll.del":
		p := findPoll(q.ID)
		if p == nil || !can(p.Owner) {
			http.Error(w, "Bunu yalnızca anketi açan cihaz ya da laptop yapabilir", 403)
			return
		}
		if q.Act == "poll.close" {
			p.Closed = true
		} else {
			for i, x := range eg.Polls {
				if x == p {
					eg.Polls = append(eg.Polls[:i], eg.Polls[i+1:]...)
					break
				}
			}
		}
	case "cd.add":
		t := clip(q.Title, 60)
		if t == "" || q.At < time.Now().Unix()-86400 || q.At > time.Now().Unix()+3*365*86400 {
			http.Error(w, "Başlık ve geçerli bir tarih gerekli", 400)
			return
		}
		eg.Countdowns = append(eg.Countdowns, &egCountdown{ID: egID(), Title: t, At: q.At, By: name, Owner: k})
		if len(eg.Countdowns) > 30 {
			eg.Countdowns = eg.Countdowns[len(eg.Countdowns)-30:]
		}
	case "cd.del":
		for i, c := range eg.Countdowns {
			if c.ID == q.ID {
				if !can(c.Owner) {
					http.Error(w, "Bunu yalnızca ekleyen cihaz ya da laptop kaldırabilir", 403)
					return
				}
				eg.Countdowns = append(eg.Countdowns[:i], eg.Countdowns[i+1:]...)
				break
			}
		}
	case "bd.add":
		n := clip(q.Name, 40)
		if n == "" || q.Day < 1 || q.Day > 31 || q.Month < 1 || q.Month > 12 {
			http.Error(w, "Ad ve geçerli bir gün/ay gerekli", 400)
			return
		}
		eg.Birthdays = append(eg.Birthdays, &egBirthday{ID: egID(), Name: n, Day: q.Day, Month: q.Month, Owner: k})
		if len(eg.Birthdays) > 300 {
			eg.Birthdays = eg.Birthdays[len(eg.Birthdays)-300:]
		}
	case "bd.del":
		for i, b := range eg.Birthdays {
			if b.ID == q.ID {
				if !can(b.Owner) {
					http.Error(w, "Bunu yalnızca ekleyen cihaz ya da laptop kaldırabilir", 403)
					return
				}
				eg.Birthdays = append(eg.Birthdays[:i], eg.Birthdays[i+1:]...)
				break
			}
		}
	case "score":
		game := q.Game
		if game != "2048" && game != "sudoku" && game != "hafiza" || q.Score <= 0 || q.Score > 10000000 {
			http.Error(w, "geçersiz skor", 400)
			return
		}
		lower := game != "2048" // sudoku: saniye, hafıza: hamle — az olan iyi
		l := append(eg.Scores[game], egScore{Name: name, Score: q.Score, Time: time.Now().Unix()})
		sort.SliceStable(l, func(i, j int) bool {
			if lower {
				return l[i].Score < l[j].Score
			}
			return l[i].Score > l[j].Score
		})
		if len(l) > 20 {
			l = l[:20]
		}
		eg.Scores[game] = l
	case "like":
		p := clip(q.Path, 500)
		if p == "" {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		l := eg.Likes[p]
		found := -1
		for i, x := range l {
			if x == k {
				found = i
			}
		}
		if found >= 0 {
			l = append(l[:found], l[found+1:]...)
		} else {
			l = append(l, k)
		}
		if len(l) == 0 {
			delete(eg.Likes, p)
		} else if len(eg.Likes) < 5000 || found >= 0 || eg.Likes[p] != nil {
			eg.Likes[p] = l
		}
	// ---- film gecesi ----
	case "party.start":
		p := clip(q.Path, 500)
		if p == "" || (q.Kind != "film" && q.Kind != "dizi") {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		party = egParty{Active: true, Path: p, Kind: q.Kind, Title: clip(q.Title, 120), Pos: q.Pos, At: nowMs(), By: name}
		save = false
	case "party.ctl":
		if !party.Active {
			http.Error(w, "Film gecesi bitti", 400)
			return
		}
		if q.Pos >= 0 && q.Pos < 1e6 {
			party.Pos = q.Pos
		}
		party.Playing, party.At = q.Playing, nowMs()
		save = false
	case "salon.set":
		if !a.Local {
			http.Error(w, "Bu işlem yalnızca laptoptan yapılabilir", 403)
			return
		}
		eg.Salon = clip(q.Q, 600)
	case "party.stop":
		party = egParty{}
		save = false
	// ---- ortak müzik ----
	case "jb.add":
		p := clip(q.Path, 500)
		if p == "" {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		if len(jbQueue) >= 100 {
			http.Error(w, "Sıra dolu (en fazla 100 şarkı)", 400)
			return
		}
		jbQueue = append(jbQueue, &egTrack{ID: egID(), Path: p, Title: clip(q.Title, 120), Album: clip(q.Album, 120), Cover: clip(q.Cover, 500), By: name, Owner: k, Voters: map[string]bool{}})
		if jbNow == nil {
			jbAdvance()
		}
		save = false
	case "jb.vote":
		for _, t := range jbQueue {
			if t.ID == q.ID {
				if t.Voters[k] {
					delete(t.Voters, k)
				} else {
					t.Voters[k] = true
				}
			}
		}
		sort.SliceStable(jbQueue, func(i, j int) bool { return len(jbQueue[i].Voters) > len(jbQueue[j].Voters) })
		save = false
	case "jb.del":
		for i, t := range jbQueue {
			if t.ID == q.ID {
				if !can(t.Owner) {
					http.Error(w, "Bunu yalnızca ekleyen cihaz ya da laptop kaldırabilir", 403)
					return
				}
				jbQueue = append(jbQueue[:i], jbQueue[i+1:]...)
				break
			}
		}
		save = false
	case "jb.next":
		// şarkı bitince hoparlör (laptop) ilerletir; atlamayı da laptop ya da şarkıyı ekleyen yapabilir
		if !a.Local && (jbNow == nil || jbNow.Owner != k) {
			http.Error(w, "Şarkıyı yalnızca laptop ya da ekleyen geçebilir", 403)
			return
		}
		if q.ID == 0 || (jbNow != nil && jbNow.ID == q.ID) {
			jbAdvance()
		}
		save = false
	case "jb.speaker":
		if !a.Local {
			http.Error(w, "Bu işlem yalnızca laptoptan yapılabilir", 403)
			return
		}
		jbSpeaker = q.On
		save = false
	// ---- bilgi yarışması ----
	case "quiz.start":
		if q.Pack < 0 || q.Pack >= len(quizPacks) {
			http.Error(w, "Soru paketi bulunamadı", 400)
			return
		}
		if quiz.Active && quiz.Phase != "end" && !(a.Local || quiz.Host == k) {
			http.Error(w, "Şu an başka bir yarışma sürüyor", 409)
			return
		}
		quiz = egQuiz{Active: true, Pack: q.Pack, Phase: "lobby", Host: k, Players: map[string]string{}, Scores: map[string]int{}, Answers: map[string]egQuizAns{}}
		save = false
	case "quiz.join":
		if !quiz.Active || quiz.Phase == "end" {
			http.Error(w, "Şu an yarışma yok", 400)
			return
		}
		if len(quiz.Players) >= 60 && quiz.Players[k] == "" {
			http.Error(w, "Yarışma dolu", 400)
			return
		}
		quiz.Players[k] = name
		save = false
	case "quiz.answer":
		quizTick()
		if !quiz.Active || quiz.Phase != "q" || quiz.Players[k] == "" || q.Choice < 0 || q.Choice > 3 {
			http.Error(w, "Cevap alınamadı", 400)
			return
		}
		if _, done := quiz.Answers[k]; !done {
			quiz.Answers[k] = egQuizAns{Name: quiz.Players[k], Choice: q.Choice, Ms: nowMs()}
		}
		quizTick()
		save = false
	case "quiz.next":
		if !quiz.Active || !(a.Local || quiz.Host == k) {
			http.Error(w, "Bunu yalnızca yarışmayı başlatan yapabilir", 403)
			return
		}
		quizTick()
		switch quiz.Phase {
		case "lobby", "reveal":
			if quiz.Phase == "reveal" {
				quiz.Q++
			}
			if quiz.Q >= len(quizPacks[quiz.Pack].Q) {
				quiz.Phase = "end"
			} else {
				quiz.Phase, quiz.Answers, quiz.Started = "q", map[string]egQuizAns{}, nowMs()
				quiz.Deadline = quiz.Started + quizSecs*1000
			}
		case "q":
			quiz.Deadline = nowMs() // süreyi bitir
			quizTick()
		}
		save = false
	case "quiz.end":
		if !(a.Local || quiz.Host == k) {
			http.Error(w, "Bunu yalnızca yarışmayı başlatan yapabilir", 403)
			return
		}
		quiz = egQuiz{Phase: "lobby"}
		save = false
	default:
		http.Error(w, "geçersiz işlem", 400)
		return
	}
	if save {
		saveEglenceLocked()
	}
	st := egState(k, a.Local, lang)
	b, _ := json.Marshal(st)
	w.Header().Set("Content-Type", "application/json")
	w.Write(b)
}

func findPoll(id int64) *egPoll {
	for _, p := range eg.Polls {
		if p.ID == id {
			return p
		}
	}
	return nil
}

// jbAdvance: sıradaki (en çok oy alan) şarkıya geçer.
func jbAdvance() {
	if len(jbQueue) == 0 {
		jbNow, jbNowAt = nil, nowMs()
		return
	}
	jbNow, jbQueue = jbQueue[0], jbQueue[1:]
	jbNowAt = nowMs()
}
