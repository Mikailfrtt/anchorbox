package main

// Wi-Fi telsizi (bas-konuş): laptop santraldir. Konuşan cihaz sesini 100 ms'lik parçalar hâlinde gönderir,
// santral o kanalı dinleyen herkese anlık dağıtır. Ses biçimi: 16 kHz, tek kanal, G.711 μ-law (saniyede 16 KB).
// Bas-konuş ve dokun-konuşta kanalda aynı anda tek kişi konuşur; "açık hat"ta hattaki herkes aynı anda konuşabilir
// (telefon görüşmesi gibi), dinleyen cihaz sesleri karıştırarak çalar. İnternet kullanılmaz.
// Geminin resmî telsizlerinin yerine geçmez.
//
// GET  /api/telsiz/dinle?k=&n=&c=   → kesintisiz akış: [tür 1 bayt][uzunluk 4 bayt][veri]
//                                     tür 3 = ses ([konuşan no 2 bayt][μ-law]), tür 2 = olay (JSON)
// POST /api/telsiz/hat?k=&n=&c=     → açık hatta katıl {token} (sıra beklemez)
// POST /api/telsiz/bas?k=&n=&c=     → konuşma izni {token} ya da 409 (kanal meşgul)
// POST /api/telsiz/ses?t=           → ses parçası (gövde = μ-law baytları, en fazla 16 KB)
// POST /api/telsiz/birak?t=         → konuşma bitti
// GET  /api/telsiz/durum            → kanallar, çevrimiçi olanlar, konuşan

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

var tzChannels = []string{"genel", "kopru", "makine", "mutfak"}

type tzListener struct {
	key, name, ch string
	out           chan []byte
}

type tzTalk struct {
	key, name, ch, token string
	last, start          time.Time
	bytes                int
	id                   uint16 // dinleyici sesleri bu numarayla ayırıp karıştırır
	line                 bool   // açık hat
}

var tzSeq uint16

func tzNextID() uint16 {
	tzSeq++
	if tzSeq == 0 {
		tzSeq = 1
	}
	return tzSeq
}

func tzLogEnd(t *tzTalk, why string) {
	n := 0
	for l := range tzListeners {
		if l.ch == t.ch && l.key != t.key {
			n++
		}
	}
	log.Printf("Telsiz: %s %s kanalında %.1f sn konuştu (%d dinleyici)%s", t.name, t.ch, float64(t.bytes)/16000, n, why)
}

var (
	tzMu        sync.Mutex
	tzListeners = map[*tzListener]bool{}
	tzTalks     = map[string]*tzTalk{} // kanal → konuşan (bas-konuş / dokun-konuş)
	tzLines     = map[string]*tzTalk{} // jeton → açık hattaki konuşan
)

func tzLineNamesLocked(ch string) []string {
	names := []string{}
	for _, t := range tzLines {
		if t.ch == ch {
			names = append(names, t.name)
		}
	}
	sort.Strings(names)
	return names
}

func tzValidCh(c string) bool {
	for _, x := range tzChannels {
		if x == c {
			return true
		}
	}
	return false
}

func tzFrame(kind byte, data []byte) []byte {
	b := make([]byte, 5+len(data))
	b[0] = kind
	binary.BigEndian.PutUint32(b[1:5], uint32(len(data)))
	copy(b[5:], data)
	return b
}

// tzSend: kanaldaki dinleyicilere gönderir (yavaş olanı bekletmez; dolu kuyrukta parça düşer).
func tzSendLocked(ch, skipKey string, frame []byte) {
	for l := range tzListeners {
		if (ch != "*" && l.ch != ch) || (skipKey != "" && l.key == skipKey) { // "*" = laptoptan herkese anons
			continue
		}
		select {
		case l.out <- frame:
		default:
		}
	}
}

func tzEventLocked(ch string, ev map[string]any) {
	b, _ := json.Marshal(ev)
	tzSendLocked(ch, "", tzFrame(2, b))
}

func tzOnlineLocked(ch string) []string {
	seen := map[string]bool{}
	names := []string{}
	for l := range tzListeners {
		if l.ch == ch && !seen[l.key] {
			seen[l.key] = true
			names = append(names, l.name)
		}
	}
	sort.Strings(names)
	return names
}

// tzReap: 2 sn'den uzun süredir ses göndermeyen konuşmayı biter sayar (telefon kopmuş olabilir).
func tzReapLocked() {
	for tok, t := range tzLines {
		if time.Since(t.last) > 4*time.Second {
			delete(tzLines, tok)
			tzLogEnd(t, ", açık hat, bağlantı koptu")
			tzEventLocked(t.ch, map[string]any{"t": "lines", "names": tzLineNamesLocked(t.ch)})
		}
	}
	for ch, t := range tzTalks {
		if time.Since(t.last) > 2*time.Second {
			delete(tzTalks, ch)
			tzLogEnd(t, ", bağlantı koptu")
			tzEventLocked(ch, map[string]any{"t": "end", "name": t.name})
		}
	}
}

func tzKeyName(r *http.Request) (string, string, string, bool) {
	q := r.URL.Query()
	k, n, c := q.Get("k"), clip(q.Get("n"), 40), q.Get("c")
	if !keyRe.MatchString(k) || !(tzValidCh(c) || (c == "*" && isLocalReq(r))) {
		return "", "", "", false
	}
	if n == "" {
		n = "Adsız"
	}
	return k, n, c, true
}

func handleTzListen(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	k, n, c, ok := tzKeyName(r)
	if !ok {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	fl, okf := w.(http.Flusher)
	if !okf {
		http.Error(w, "akış desteklenmiyor", 500)
		return
	}
	l := &tzListener{key: k, name: n, ch: c, out: make(chan []byte, 128)}
	tzMu.Lock()
	tzListeners[l] = true
	tzEventLocked(c, map[string]any{"t": "online", "names": tzOnlineLocked(c)})
	if t := tzTalks[c]; t != nil {
		b, _ := json.Marshal(map[string]any{"t": "start", "name": t.name})
		l.out <- tzFrame(2, b)
	}
	if ln := tzLineNamesLocked(c); len(ln) > 0 {
		b, _ := json.Marshal(map[string]any{"t": "lines", "names": ln})
		l.out <- tzFrame(2, b)
	}
	tzMu.Unlock()
	defer func() {
		tzMu.Lock()
		delete(tzListeners, l)
		tzEventLocked(c, map[string]any{"t": "online", "names": tzOnlineLocked(c)})
		tzMu.Unlock()
	}()
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	fl.Flush()
	ping := time.NewTicker(5 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case f := <-l.out:
			if _, err := w.Write(f); err != nil {
				return
			}
			// kuyrukta bekleyenleri de tek seferde yaz, sonra boşalt
			for more := true; more; {
				select {
				case f2 := <-l.out:
					if _, err := w.Write(f2); err != nil {
						return
					}
				default:
					more = false
				}
			}
			fl.Flush()
		case <-ping.C:
			tzMu.Lock()
			tzReapLocked()
			tzMu.Unlock()
			if _, err := w.Write(tzFrame(2, []byte(`{"t":"ping"}`))); err != nil {
				return
			}
			fl.Flush()
		}
	}
}

func handleTzPress(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General || r.Method != http.MethodPost {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	k, n, c, ok := tzKeyName(r)
	if !ok {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	tzMu.Lock()
	defer tzMu.Unlock()
	tzReapLocked()
	if t := tzTalks[c]; t != nil && t.key != k {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(409)
		json.NewEncoder(w).Encode(map[string]any{"busy": t.name})
		return
	}
	b := make([]byte, 12)
	rand.Read(b)
	if old := tzTalks[c]; old != nil {
		tzLogEnd(old, ", yeni basışla bitti")
	}
	t := &tzTalk{key: k, name: n, ch: c, token: hex.EncodeToString(b), last: time.Now(), start: time.Now(), id: tzNextID()}
	tzTalks[c] = t
	tzEventLocked(c, map[string]any{"t": "start", "name": n, "anons": c == "*"})
	writeJSON(w, map[string]any{"token": t.token})
}

// handleTzLine: açık hatta katılım (aynı anda birden çok kişi konuşabilir).
func handleTzLine(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General || r.Method != http.MethodPost {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	k, n, c, ok := tzKeyName(r)
	if !ok {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	tzMu.Lock()
	defer tzMu.Unlock()
	tzReapLocked()
	for tok, t := range tzLines { // aynı cihaz yeniden katılırsa eski bağlantı düşer
		if t.key == k {
			delete(tzLines, tok)
		}
	}
	if len(tzLineNamesLocked(c)) >= 8 {
		http.Error(w, "Açık hat dolu (en fazla 8 kişi)", 409)
		return
	}
	b := make([]byte, 12)
	rand.Read(b)
	t := &tzTalk{key: k, name: n, ch: c, token: hex.EncodeToString(b), last: time.Now(), start: time.Now(), id: tzNextID(), line: true}
	tzLines[t.token] = t
	tzEventLocked(c, map[string]any{"t": "lines", "names": tzLineNamesLocked(c)})
	writeJSON(w, map[string]any{"token": t.token})
}

func tzByToken(tok string) *tzTalk {
	if t := tzLines[tok]; t != nil && tok != "" {
		return t
	}
	for _, t := range tzTalks {
		if t.token == tok && tok != "" {
			return t
		}
	}
	return nil
}

func handleTzAudio(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General || r.Method != http.MethodPost {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<10))
	if err != nil || len(data) == 0 {
		http.Error(w, "geçersiz ses", 400)
		return
	}
	tzMu.Lock()
	defer tzMu.Unlock()
	t := tzByToken(r.URL.Query().Get("t"))
	if t == nil {
		http.Error(w, "Konuşma süresi doldu", 410)
		return
	}
	t.last = time.Now()
	t.bytes += len(data)
	p := make([]byte, 2+len(data))
	binary.BigEndian.PutUint16(p, t.id)
	copy(p[2:], data)
	tzSendLocked(t.ch, t.key, tzFrame(3, p))
	w.WriteHeader(204)
}

func handleTzRelease(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General || r.Method != http.MethodPost {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	tzMu.Lock()
	defer tzMu.Unlock()
	if t := tzByToken(r.URL.Query().Get("t")); t != nil {
		if t.line {
			delete(tzLines, t.token)
			tzLogEnd(t, ", açık hat")
			tzEventLocked(t.ch, map[string]any{"t": "lines", "names": tzLineNamesLocked(t.ch)})
		} else {
			delete(tzTalks, t.ch)
			tzLogEnd(t, "")
			tzEventLocked(t.ch, map[string]any{"t": "end", "name": t.name})
		}
	}
	w.WriteHeader(204)
}

func handleTzStatus(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	tzMu.Lock()
	tzReapLocked()
	out := []map[string]any{}
	for _, c := range tzChannels {
		m := map[string]any{"id": c, "online": tzOnlineLocked(c), "lines": tzLineNamesLocked(c)}
		if t := tzTalks[c]; t != nil {
			m["talker"] = t.name
		}
		out = append(out, m)
	}
	tzMu.Unlock()
	writeJSON(w, map[string]any{"channels": out})
}

// ---------- sesli mesaj (uyuyan ya da nöbetteki birine bırakılan kayıt) ----------

type tzNote struct {
	ID      string  `json:"id"`
	From    string  `json:"from"`
	FromKey string  `json:"-"`
	To      string  `json:"to"` // boş = kanaldaki herkes
	Ch      string  `json:"ch"`
	At      int64   `json:"at"`
	Secs    float64 `json:"secs"`
	Mine    bool    `json:"mine,omitempty"`
}

var (
	tzNotes   []*tzNote
	tzNotesOK bool
)

func tzNoteDir() string { return filepath.Join(dataDir, "telsiz") }

func tzNotesLoadLocked() {
	if tzNotesOK {
		return
	}
	tzNotesOK = true
	if b, err := os.ReadFile(filepath.Join(tzNoteDir(), "notlar.json")); err == nil {
		var x []struct {
			tzNote
			K string `json:"k"`
		}
		if json.Unmarshal(b, &x) == nil {
			for _, n := range x {
				nn := n.tzNote
				nn.FromKey = n.K
				tzNotes = append(tzNotes, &nn)
			}
		}
	}
}

func tzNotesSaveLocked() {
	type rec struct {
		*tzNote
		K string `json:"k"`
	}
	out := []rec{}
	for _, n := range tzNotes {
		out = append(out, rec{n, n.FromKey})
	}
	b, _ := json.Marshal(out)
	os.MkdirAll(tzNoteDir(), 0o755)
	tmp := filepath.Join(tzNoteDir(), "notlar.json.tmp")
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, filepath.Join(tzNoteDir(), "notlar.json"))
	}
}

// 7 günden eski ve 300'ü aşan kayıtlar silinir
func tzNotesPruneLocked() {
	keep := tzNotes[:0]
	cut := time.Now().Add(-7 * 24 * time.Hour).Unix()
	for i, n := range tzNotes {
		if n.At < cut || len(tzNotes)-i > 300 {
			os.Remove(filepath.Join(tzNoteDir(), n.ID+".ul"))
			continue
		}
		keep = append(keep, n)
	}
	tzNotes = keep
}

var tzNoteIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

func handleTzNote(w http.ResponseWriter, r *http.Request) {
	a := accessOf(r)
	if !a.General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	q := r.URL.Query()
	tzMu.Lock()
	tzNotesLoadLocked()
	tzMu.Unlock()
	switch {
	case r.Method == http.MethodGet && q.Get("id") != "": // kaydı çal
		id := q.Get("id")
		if !tzNoteIDRe.MatchString(id) {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "private, max-age=86400")
		http.ServeFile(w, r, filepath.Join(tzNoteDir(), id+".ul"))
	case r.Method == http.MethodGet: // bana gelenler ve benim gönderdiklerim
		k, me := q.Get("k"), clip(q.Get("n"), 40)
		tzMu.Lock()
		out := []tzNote{}
		for i := len(tzNotes) - 1; i >= 0 && len(out) < 60; i-- {
			n := *tzNotes[i]
			n.Mine = k != "" && n.FromKey == k
			if n.Mine || n.To == "" || strings.EqualFold(n.To, me) || a.Local {
				out = append(out, n)
			}
		}
		tzMu.Unlock()
		writeJSON(w, map[string]any{"notes": out})
	case r.Method == http.MethodPost && q.Get("sil") != "":
		id, k := q.Get("sil"), q.Get("k")
		tzMu.Lock()
		for i, n := range tzNotes {
			if n.ID == id && (a.Local || (k != "" && n.FromKey == k)) {
				os.Remove(filepath.Join(tzNoteDir(), n.ID+".ul"))
				tzNotes = append(tzNotes[:i], tzNotes[i+1:]...)
				tzNotesSaveLocked()
				break
			}
		}
		tzMu.Unlock()
		writeJSON(w, map[string]any{"ok": true})
	case r.Method == http.MethodPost:
		k, n, c, ok := tzKeyName(r)
		if !ok || c == "*" {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		to := clip(q.Get("to"), 40)
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 61*16000))
		if err != nil || len(body) < 1600 {
			http.Error(w, "Kayıt çok kısa ya da çok uzun (en fazla 60 sn)", 400)
			return
		}
		b := make([]byte, 8)
		rand.Read(b)
		nt := &tzNote{ID: hex.EncodeToString(b), From: n, FromKey: k, To: to, Ch: c, At: time.Now().Unix(), Secs: math.Round(float64(len(body))/1600) / 10}
		os.MkdirAll(tzNoteDir(), 0o755)
		if os.WriteFile(filepath.Join(tzNoteDir(), nt.ID+".ul"), body, 0o644) != nil {
			http.Error(w, "kaydedilemedi", 500)
			return
		}
		tzMu.Lock()
		tzNotes = append(tzNotes, nt)
		tzNotesPruneLocked()
		tzNotesSaveLocked()
		tzEventLocked(c, map[string]any{"t": "vm", "from": n, "to": to})
		tzMu.Unlock()
		log.Printf("Telsiz: %s sesli mesaj bıraktı (%s, %.0f sn)", n, map[bool]string{true: "kanala", false: to}[to == ""], nt.Secs)
		akBroadcast("vm", map[string]any{"id": nt.ID, "from": n, "to": to, "ch": c, "secs": nt.Secs})
		writeJSON(w, map[string]any{"id": nt.ID})
	default:
		http.Error(w, "desteklenmiyor", 405)
	}
}
