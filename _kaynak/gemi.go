package main

// Gemi: seyir panosu (elle ya da NMEA ile konum/hız), gemi saati ve saat değişimi duyurusu, nöbet çizelgesi,
// genel anons ve kantin defteri. Kalıcı veri _veri/gemi.json'da. Yazma işlemlerini yalnızca laptop yapar;
// telefonlar okur. NMEA: köprüüstü sistemi ya da çoklayıcı UDP yayın yapıyorsa (genelde 10110) ya da TCP
// sunucusu varsa (ip:port) konum, hız ve rota buradan kendiliğinden gelir. İnternet kullanılmaz.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type gmVoyage struct {
	From    string   `json:"from"`
	To      string   `json:"to"`
	ETA     int64    `json:"eta"`  // unix sn (elle), 0 = yok
	Left    float64  `json:"left"` // kalan mil (elle), 0 = yok
	Weather string   `json:"weather"`
	Note    string   `json:"note"`
	DestLat *float64 `json:"dest_lat"`
	DestLon *float64 `json:"dest_lon"`
	NMEA    string   `json:"nmea"` // "udp:10110" ya da "tcp:192.168.1.50:10110", boş = kapalı
	Updated int64    `json:"updated"`
}

type gmChange struct {
	ID    int64  `json:"id"`
	At    int64  `json:"at"`    // unix sn
	Delta int    `json:"delta"` // dakika (+60 = 1 saat ileri)
	Note  string `json:"note"`
	Done  bool   `json:"done"`
}

type gmClock struct {
	Set     bool        `json:"set"`
	Offset  int         `json:"offset"` // gemi saati = UTC + Offset dakika
	Changes []*gmChange `json:"changes"`
}

type gmWatch struct {
	ID     int64    `json:"id"`
	Name   string   `json:"name"`
	Start  string   `json:"start"` // "08:00" (gemi saati)
	End    string   `json:"end"`
	People []string `json:"people"`
}

type gmAnons struct {
	ID   int64  `json:"id"`
	Text string `json:"text"`
	At   int64  `json:"at"`
}

type gmItem struct {
	ID    int64   `json:"id"`
	Name  string  `json:"name"`
	Price float64 `json:"price"`
}

type gmSale struct {
	ID     int64   `json:"id"`
	Person string  `json:"person"`
	Item   string  `json:"item"`
	Qty    int     `json:"qty"`
	Price  float64 `json:"price"` // birim fiyat (satış anındaki)
	At     int64   `json:"at"`
}

type gmData struct {
	Voyage  gmVoyage        `json:"voyage"`
	Clock   gmClock         `json:"clock"`
	Watches []*gmWatch      `json:"watches"`
	Anons   []*gmAnons      `json:"anons"`
	Items   []*gmItem       `json:"items"`
	Sales   []*gmSale       `json:"sales"`
	Paid    map[string]bool `json:"paid"` // "Ad|2026-12" → ödendi
	Cur     string          `json:"cur"`
}

type gmFix struct {
	Lat, Lon, SOG, COG float64
	At                 int64 // unix ms
	Src                string
}

var (
	gmMu      sync.Mutex
	gm        = gmData{Paid: map[string]bool{}, Cur: "$"}
	gmPos     gmFix
	gmNmeaCur string
	gmNmeaOff = make(chan struct{})
	gmSeq     int64
)

func gmPath() string { return filepath.Join(dataDir, "gemi.json") }

func loadGemi() {
	if b, err := os.ReadFile(gmPath()); err == nil {
		gmMu.Lock()
		json.Unmarshal(b, &gm)
		if gm.Paid == nil {
			gm.Paid = map[string]bool{}
		}
		if gm.Cur == "" {
			gm.Cur = "$"
		}
		gmMu.Unlock()
	}
	go func() {
		for {
			gmTick()
			time.Sleep(15 * time.Second)
		}
	}()
	gmMu.Lock()
	n := gm.Voyage.NMEA
	gmMu.Unlock()
	gmNmeaRestart(n)
}

func saveGemiLocked() {
	os.MkdirAll(dataDir, 0o755)
	b, _ := json.Marshal(gm)
	tmp := gmPath() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, gmPath())
	}
}

func gmID() int64 {
	id := time.Now().UnixMilli()
	if id <= gmSeq {
		id = gmSeq + 1
	}
	gmSeq = id
	return id
}

// gmTick: zamanı gelen saat değişimini uygular ve herkese bildirir.
func gmTick() {
	gmMu.Lock()
	now := time.Now().Unix()
	var done []*gmChange
	for _, c := range gm.Clock.Changes {
		if !c.Done && c.At <= now {
			c.Done = true
			gm.Clock.Offset += c.Delta
			done = append(done, c)
		}
	}
	// bir günden eski uygulanmış değişiklikler listeden düşer
	keep := gm.Clock.Changes[:0]
	for _, c := range gm.Clock.Changes {
		if !c.Done || now-c.At < 86400 {
			keep = append(keep, c)
		}
	}
	gm.Clock.Changes = keep
	if len(done) > 0 {
		saveGemiLocked()
	}
	gmMu.Unlock()
	for _, c := range done {
		log.Printf("Gemi saati: %+d dk uygulandı", c.Delta)
		akBroadcast("gemi", map[string]any{"t": "clock.done", "delta": c.Delta, "note": c.Note})
	}
}

// akBroadcast: Aktar olay akışına bağlı her cihaza (sayfa ve Android uygulaması) olay gönderir.
func akBroadcast(name string, v any) {
	b, _ := json.Marshal(v)
	akMu.Lock()
	for _, d := range akDevs {
		d.send(akEvent{name, b})
	}
	akMu.Unlock()
}

// ---------- NMEA ----------

func gmNmeaRestart(spec string) {
	gmMu.Lock()
	if spec == gmNmeaCur {
		gmMu.Unlock()
		return
	}
	close(gmNmeaOff)
	gmNmeaOff = make(chan struct{})
	gmNmeaCur = spec
	stop := gmNmeaOff
	gmMu.Unlock()
	switch {
	case strings.HasPrefix(spec, "udp:"):
		go gmNmeaUDP(strings.TrimPrefix(spec, "udp:"), stop)
	case strings.HasPrefix(spec, "tcp:"):
		go gmNmeaTCP(strings.TrimPrefix(spec, "tcp:"), stop)
	}
}

func gmNmeaUDP(port string, stop chan struct{}) {
	pc, err := net.ListenPacket("udp4", ":"+port)
	if err != nil {
		log.Printf("NMEA: UDP %s dinlenemedi: %v", port, err)
		return
	}
	log.Printf("NMEA: UDP %s dinleniyor", port)
	go func() { <-stop; pc.Close() }()
	buf := make([]byte, 4096)
	for {
		n, _, err := pc.ReadFrom(buf)
		if err != nil {
			return
		}
		for _, l := range strings.Split(string(buf[:n]), "\n") {
			gmNmeaLine(l, "UDP")
		}
	}
}

func gmNmeaTCP(addr string, stop chan struct{}) {
	for {
		select {
		case <-stop:
			return
		default:
		}
		c, err := net.DialTimeout("tcp", addr, 5*time.Second)
		if err == nil {
			log.Printf("NMEA: %s bağlandı", addr)
			done := make(chan struct{})
			go func() {
				select {
				case <-stop:
				case <-done:
				}
				c.Close()
			}()
			sc := bufio.NewScanner(c)
			for sc.Scan() {
				gmNmeaLine(sc.Text(), "TCP")
			}
			close(done)
		}
		select {
		case <-stop:
			return
		case <-time.After(10 * time.Second):
		}
	}
}

// gmNmeaLine: $xxRMC cümlesinden konum, hız (knot) ve rota alır; denetim toplamı tutmayanı atar.
func gmNmeaLine(l, src string) {
	l = strings.TrimSpace(l)
	if len(l) < 10 || (l[0] != '$' && l[0] != '!') {
		return
	}
	if i := strings.IndexByte(l, '*'); i > 0 {
		var cs byte
		for j := 1; j < i; j++ {
			cs ^= l[j]
		}
		if want, err := strconv.ParseUint(strings.TrimSpace(l[i+1:]), 16, 8); err != nil || byte(want) != cs {
			return
		}
		l = l[:i]
	}
	f := strings.Split(l, ",")
	if len(f[0]) < 6 || f[0][3:6] != "RMC" || len(f) < 9 || f[2] != "A" {
		return
	}
	lat, ok1 := nmeaDeg(f[3], f[4], 2)
	lon, ok2 := nmeaDeg(f[5], f[6], 3)
	if !ok1 || !ok2 {
		return
	}
	sog, _ := strconv.ParseFloat(f[7], 64)
	cog, _ := strconv.ParseFloat(f[8], 64)
	gmMu.Lock()
	gmPos = gmFix{Lat: lat, Lon: lon, SOG: sog, COG: cog, At: time.Now().UnixMilli(), Src: src}
	gmMu.Unlock()
}

func nmeaDeg(v, hemi string, dd int) (float64, bool) {
	if len(v) < dd+2 {
		return 0, false
	}
	d, err1 := strconv.ParseFloat(v[:dd], 64)
	m, err2 := strconv.ParseFloat(v[dd:], 64)
	if err1 != nil || err2 != nil {
		return 0, false
	}
	x := d + m/60
	if hemi == "S" || hemi == "W" {
		x = -x
	}
	return x, true
}

// büyük daire uzaklığı (deniz mili)
func gmNM(lat1, lon1, lat2, lon2 float64) float64 {
	r := math.Pi / 180
	a := math.Sin((lat2-lat1)*r/2)*math.Sin((lat2-lat1)*r/2) + math.Cos(lat1*r)*math.Cos(lat2*r)*math.Sin((lon2-lon1)*r/2)*math.Sin((lon2-lon1)*r/2)
	return 2 * 3440.065 * math.Asin(math.Min(1, math.Sqrt(a)))
}

// ---------- durum ----------

func gmState(local bool) map[string]any {
	now := time.Now()
	st := map[string]any{"voyage": gm.Voyage, "clock": gm.Clock, "watches": gm.Watches, "items": gm.Items, "cur": gm.Cur, "now": now.UnixMilli()}
	if gm.Watches == nil {
		st["watches"] = []any{}
	}
	if gm.Items == nil {
		st["items"] = []any{}
	}
	if gm.Clock.Changes == nil {
		c := gm.Clock
		c.Changes = []*gmChange{}
		st["clock"] = c
	}
	an := []*gmAnons{}
	for i := len(gm.Anons) - 1; i >= 0 && len(an) < 20; i-- {
		an = append(an, gm.Anons[i])
	}
	st["anons"] = an
	if gmPos.At > 0 && now.UnixMilli()-gmPos.At < 10*60*1000 {
		p := map[string]any{"lat": gmPos.Lat, "lon": gmPos.Lon, "sog": gmPos.SOG, "cog": gmPos.COG, "at": gmPos.At, "src": gmPos.Src}
		if v := gm.Voyage; v.DestLat != nil && v.DestLon != nil {
			d := gmNM(gmPos.Lat, gmPos.Lon, *v.DestLat, *v.DestLon)
			p["dist"] = math.Round(d*10) / 10
			if gmPos.SOG > 0.5 {
				p["eta"] = now.Unix() + int64(d/gmPos.SOG*3600)
			}
		}
		st["pos"] = p
	}
	if local {
		s := gm.Sales
		if s == nil {
			s = []*gmSale{}
		}
		st["sales"] = s
		st["paid"] = gm.Paid
		st["nmea_on"] = gm.Voyage.NMEA != ""
	}
	return st
}

func validHM(s string) bool {
	if len(s) != 5 || s[2] != ':' {
		return false
	}
	h, e1 := strconv.Atoi(s[:2])
	m, e2 := strconv.Atoi(s[3:])
	return e1 == nil && e2 == nil && h >= 0 && h < 24 && m >= 0 && m < 60
}

func handleGemi(w http.ResponseWriter, r *http.Request) {
	a := accessOf(r)
	if !a.General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	if r.Method == http.MethodGet {
		gmMu.Lock()
		b, _ := json.Marshal(gmState(a.Local))
		gmMu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(b)
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "desteklenmiyor", 405)
		return
	}
	if !a.Local {
		http.Error(w, "Bunu yalnızca laptop değiştirebilir", 403)
		return
	}
	var q struct {
		Act, Name, Text, Note, Start, End, Person, Month, Cur, Item string
		ID, At                                                      int64
		Delta, Offset, Qty                                          int
		Price                                                       float64
		People                                                      []string
		On                                                          bool
		Voyage                                                      *gmVoyage
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&q); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	bad := func(m string) { http.Error(w, m, 400) }
	var bcast func()
	gmMu.Lock()
	switch q.Act {
	case "voyage.set":
		if q.Voyage == nil {
			gmMu.Unlock()
			bad("geçersiz istek")
			return
		}
		v := *q.Voyage
		v.From, v.To, v.Weather, v.Note = clip(v.From, 60), clip(v.To, 60), clip(v.Weather, 200), clip(v.Note, 400)
		v.NMEA = strings.TrimSpace(v.NMEA)
		if v.NMEA != "" {
			okSpec := false
			if p := strings.TrimPrefix(v.NMEA, "udp:"); p != v.NMEA {
				n, err := strconv.Atoi(p)
				okSpec = err == nil && n > 0 && n < 65536
			} else if p := strings.TrimPrefix(v.NMEA, "tcp:"); p != v.NMEA {
				_, port, err := net.SplitHostPort(p)
				okSpec = err == nil && port != ""
			}
			if !okSpec {
				gmMu.Unlock()
				bad("NMEA adresi geçersiz (ör. udp:10110 ya da tcp:192.168.1.50:10110)")
				return
			}
		}
		for _, p := range []*float64{v.DestLat, v.DestLon} {
			if p != nil && (math.IsNaN(*p) || math.Abs(*p) > 180) {
				gmMu.Unlock()
				bad("Koordinat geçersiz")
				return
			}
		}
		if v.DestLat != nil && math.Abs(*v.DestLat) > 90 {
			gmMu.Unlock()
			bad("Koordinat geçersiz")
			return
		}
		if v.Left < 0 || v.Left > 30000 {
			v.Left = 0
		}
		v.Updated = time.Now().Unix()
		gm.Voyage = v
		spec := v.NMEA
		defer gmNmeaRestart(spec)
		bcast = func() { akBroadcast("gemi", map[string]any{"t": "voyage"}) }
	case "clock.set":
		if q.Offset < -12*60 || q.Offset > 14*60 {
			gmMu.Unlock()
			bad("Saat farkı -12 ile +14 saat arasında olmalı")
			return
		}
		gm.Clock.Set, gm.Clock.Offset = true, q.Offset
	case "clock.add":
		if q.Delta == 0 || q.Delta < -180 || q.Delta > 180 || q.At < time.Now().Unix()-60 || q.At > time.Now().Unix()+30*86400 {
			gmMu.Unlock()
			bad("Saat değişimi geçersiz")
			return
		}
		c := &gmChange{ID: gmID(), At: q.At, Delta: q.Delta, Note: clip(q.Note, 200)}
		gm.Clock.Changes = append(gm.Clock.Changes, c)
		sort.Slice(gm.Clock.Changes, func(i, j int) bool { return gm.Clock.Changes[i].At < gm.Clock.Changes[j].At })
		if !gm.Clock.Set {
			_, off := time.Now().Zone()
			gm.Clock.Set, gm.Clock.Offset = true, off/60
		}
		bcast = func() {
			akBroadcast("gemi", map[string]any{"t": "clock.add", "id": c.ID, "at": c.At, "delta": c.Delta, "note": c.Note})
		}
	case "clock.del":
		for i, c := range gm.Clock.Changes {
			if c.ID == q.ID {
				gm.Clock.Changes = append(gm.Clock.Changes[:i], gm.Clock.Changes[i+1:]...)
				break
			}
		}
		bcast = func() { akBroadcast("gemi", map[string]any{"t": "clock.del", "id": q.ID}) }
	case "watch.add":
		name := clip(q.Name, 40)
		if name == "" || !validHM(q.Start) || !validHM(q.End) || len(gm.Watches) >= 40 {
			gmMu.Unlock()
			bad("Nöbet adı ve saatleri (SS:DD) gerekli")
			return
		}
		ppl := []string{}
		for _, p := range q.People {
			if p = clip(p, 40); p != "" && len(ppl) < 12 {
				ppl = append(ppl, p)
			}
		}
		if q.ID != 0 { // düzenleme
			for _, x := range gm.Watches {
				if x.ID == q.ID {
					x.Name, x.Start, x.End, x.People = name, q.Start, q.End, ppl
				}
			}
		} else {
			gm.Watches = append(gm.Watches, &gmWatch{ID: gmID(), Name: name, Start: q.Start, End: q.End, People: ppl})
		}
		sort.Slice(gm.Watches, func(i, j int) bool { return gm.Watches[i].Start < gm.Watches[j].Start })
		bcast = func() { akBroadcast("gemi", map[string]any{"t": "watches"}) }
	case "watch.del":
		for i, x := range gm.Watches {
			if x.ID == q.ID {
				gm.Watches = append(gm.Watches[:i], gm.Watches[i+1:]...)
				break
			}
		}
		bcast = func() { akBroadcast("gemi", map[string]any{"t": "watches"}) }
	case "anons.add":
		t := clip(q.Text, 500)
		if t == "" {
			gmMu.Unlock()
			bad("Anons boş")
			return
		}
		an := &gmAnons{ID: gmID(), Text: t, At: time.Now().Unix()}
		gm.Anons = append(gm.Anons, an)
		if len(gm.Anons) > 100 {
			gm.Anons = gm.Anons[len(gm.Anons)-100:]
		}
		log.Printf("Anons: %s", t)
		bcast = func() {
			akBroadcast("anons", an)
			tzMu.Lock()
			tzEventLocked("*", map[string]any{"t": "anons", "text": t})
			tzMu.Unlock()
		}
	case "anons.del":
		for i, x := range gm.Anons {
			if x.ID == q.ID {
				gm.Anons = append(gm.Anons[:i], gm.Anons[i+1:]...)
				break
			}
		}
	case "item.add":
		n := clip(q.Name, 50)
		if n == "" || q.Price < 0 || q.Price > 100000 || len(gm.Items) >= 200 {
			gmMu.Unlock()
			bad("Ürün adı ve fiyatı gerekli")
			return
		}
		if q.ID != 0 {
			for _, x := range gm.Items {
				if x.ID == q.ID {
					x.Name, x.Price = n, q.Price
				}
			}
		} else {
			gm.Items = append(gm.Items, &gmItem{ID: gmID(), Name: n, Price: q.Price})
		}
		sort.Slice(gm.Items, func(i, j int) bool { return strings.ToLower(gm.Items[i].Name) < strings.ToLower(gm.Items[j].Name) })
	case "item.del":
		for i, x := range gm.Items {
			if x.ID == q.ID {
				gm.Items = append(gm.Items[:i], gm.Items[i+1:]...)
				break
			}
		}
	case "sale.add":
		p := clip(q.Person, 40)
		var it *gmItem
		for _, x := range gm.Items {
			if x.ID == q.ID {
				it = x
			}
		}
		if p == "" || it == nil || q.Qty < 1 || q.Qty > 999 {
			gmMu.Unlock()
			bad("Kişi, ürün ve adet gerekli")
			return
		}
		at := time.Now().Unix()
		if q.At > 0 && q.At <= at {
			at = q.At
		}
		gm.Sales = append(gm.Sales, &gmSale{ID: gmID(), Person: p, Item: it.Name, Qty: q.Qty, Price: it.Price, At: at})
	case "sale.del":
		for i, x := range gm.Sales {
			if x.ID == q.ID {
				gm.Sales = append(gm.Sales[:i], gm.Sales[i+1:]...)
				break
			}
		}
	case "paid":
		if q.Person == "" || len(q.Month) != 7 {
			gmMu.Unlock()
			bad("geçersiz istek")
			return
		}
		k := clip(q.Person, 40) + "|" + q.Month
		if q.On {
			gm.Paid[k] = true
		} else {
			delete(gm.Paid, k)
		}
	case "cur":
		if c := clip(q.Cur, 4); c != "" {
			gm.Cur = c
		}
	default:
		gmMu.Unlock()
		bad("bilinmeyen işlem")
		return
	}
	saveGemiLocked()
	b, _ := json.Marshal(gmState(true))
	gmMu.Unlock()
	if bcast != nil {
		bcast()
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(b)
}

// ---------- telefondan fotoğraf yedeği ----------

func backupDir() string {
	n := "Telefon Yedekleri"
	if dirPhotos == "Photos" {
		n = "Phone Backups"
	}
	return filepath.Join(baseDir, n)
}

// handleYedek: Android uygulaması yeni fotoğrafları gönderir → <Telefon Yedekleri>/<cihaz>/<yıl-ay>/<dosya>.
// Aynı ad ve boyutta dosya varsa tekrar yazılmaz. GET ile "var mı" sorulur.
func handleYedek(w http.ResponseWriter, r *http.Request) {
	a := accessOf(r)
	if !a.General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	q := r.URL.Query()
	dev, fn, month := safeFileName(clip(q.Get("n"), 40)), safeFileName(q.Get("f")), q.Get("d")
	size, _ := strconv.ParseInt(q.Get("s"), 10, 64)
	if !keyRe.MatchString(q.Get("k")) || dev == "" || fn == "" || len(month) != 7 || month[4] != '-' || size <= 0 {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	if _, err := strconv.Atoi(month[:4] + month[5:]); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	dir := filepath.Join(backupDir(), dev, month)
	dst := filepath.Join(dir, fn)
	if fi, err := os.Stat(dst); err == nil && fi.Size() == size {
		writeJSON(w, map[string]any{"have": true})
		return
	}
	if r.Method == http.MethodGet {
		writeJSON(w, map[string]any{"have": false})
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "desteklenmiyor", 405)
		return
	}
	s := getSettings()
	if size > 2<<30 || r.ContentLength != size {
		http.Error(w, "geçersiz boyut", 400)
		return
	}
	os.MkdirAll(dir, 0o755)
	if free, _, ok := diskFree(dir); ok {
		minFree := uint64(s.MinFreeGB) << 30
		if free < minFree || uint64(size) > free-minFree {
			http.Error(w, "Laptopta yer kalmadı, yedek durduruldu", http.StatusInsufficientStorage)
			return
		}
	}
	if _, err := os.Stat(dst); err == nil { // aynı ad, farklı dosya
		ext := filepath.Ext(fn)
		for i := 2; ; i++ {
			dst = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(fn, ext), i, ext))
			if fi, err := os.Stat(dst); err != nil {
				break
			} else if fi.Size() == size {
				writeJSON(w, map[string]any{"have": true})
				return
			}
		}
	}
	tmp := dst + ".yarim"
	f, err := os.Create(tmp)
	if err != nil {
		http.Error(w, "dosya yazılamadı", 500)
		return
	}
	n, err := io.CopyN(f, r.Body, size)
	f.Close()
	if err != nil || n != size {
		os.Remove(tmp)
		http.Error(w, "yükleme kesildi", 400)
		return
	}
	if err := os.Rename(tmp, dst); err != nil {
		os.Remove(tmp)
		http.Error(w, "dosya yazılamadı", 500)
		return
	}
	if mt, err := strconv.ParseInt(q.Get("m"), 10, 64); err == nil && mt > 0 {
		t := time.UnixMilli(mt)
		os.Chtimes(dst, t, t)
	}
	writeJSON(w, map[string]any{"saved": true})
}
