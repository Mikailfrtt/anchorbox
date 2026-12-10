package main

// Aktar: gemideki cihazlar arasında dosya ve yazı gönderme. Uygulama gerekmez: portalı açık olan her tarayıcı
// (telefon, tablet, laptop) "yakındaki cihaz" olarak görünür. Gönderen dosyaları portala yükler, alıcı kabul
// edince indirir (yükleme sürerken bile indirmeye başlayabilir). Laptop kabul ederse dosyalar doğrudan
// "Gelen Dosyalar" klasörüne kaydedilir. LocalSend uygulaması olan cihazlarla da konuşur (localsend.go).
//
// Aktarımlar bellekte tutulur, dosyalar _veri/aktar altında 24 saat bekler; portal yeniden açılınca silinir.

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	akTTL       = 24 * time.Hour
	akOfferTTL  = 10 * time.Minute
	laptopID    = "laptop"
	akMaxFiles  = 1000
	akMaxText   = 100 << 10
	akMaxActive = 30
)

type akEvent struct {
	name string
	data []byte
}

// akDev: portalı açık bir tarayıcı. Gizli anahtar tarayıcıda (localStorage) durur; diğer cihazlar yalnızca
// anahtarın özetinden türeyen kimliği görür, yani bir cihaz başkasının yerine geçemez.
type akDev struct {
	ID     string
	Name   string
	Kind   string // mobile | desktop
	key    string
	local  bool // laptopun kendisi (localhost)
	hidden bool // gizli mod: başkalarının listesinde görünmez (kendisi gönderebilir)
	ip     string
	chans  map[chan akEvent]struct{}
	gone   *time.Timer
}

type akFile struct {
	Name    string `json:"name"`
	Size    int64  `json:"size"`
	Type    string `json:"type"`
	Got     int64  `json:"got"`
	Done    bool   `json:"done"`
	Saved   string `json:"saved,omitempty"` // laptopa kaydedildiği ad (Gelen Dosyalar)
	path    string
	saving  bool
	sha     string // LocalSend gönderdiyse beklenen SHA-256
	lsID    string // LocalSend dosya kimliği
	lsToken string
	lib     bool // kütüphanedeki dosya (yüklenmez, yerinden okunur; asla silinmez)
}

type akRecv struct {
	Dev    string `json:"dev"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Via    string `json:"via"`   // web | laptop | localsend
	State  string `json:"state"` // bekliyor kabul gonderiliyor bitti red iptal hata
	Note   string `json:"note,omitempty"`
	Sent   int64  `json:"sent,omitempty"` // LocalSend cihazına iletilen bayt
	token  string
	hidden bool
	at     time.Time
	ls     *lsPeer
	cancel context.CancelFunc
	ans    chan bool // LocalSend'den gelen istekte laptopun cevabı
}

type akTr struct {
	ID       string    `json:"id"`
	From     string    `json:"from"`
	FromName string    `json:"from_name"`
	FromKind string    `json:"from_kind"`
	FromVia  string    `json:"from_via"`
	Files    []*akFile `json:"files"`
	Text     string    `json:"text,omitempty"`
	State    string    `json:"state"` // bekliyor aktariliyor tamam iptal hata
	Note     string    `json:"note,omitempty"`
	Created  int64     `json:"created"`
	Recv     []*akRecv `json:"-"`
	fromIP   string
	dir      string
	created  time.Time
	lastPush time.Time
	pushT    *time.Timer
}

// akInbox: laptopun kabul ettiği dosyalar (kütüphanede görünmez, yalnızca laptopta); adı chooseDirs'te seçilir.
var akInbox = "Gelen Dosyalar"

var (
	akMu    sync.Mutex
	akDevs  = map[string]*akDev{} // kimlik → cihaz
	akByKey = map[string]*akDev{}
	akTrs   = map[string]*akTr{}
	akDevT  *time.Timer
)

func akDir() string { return filepath.Join(dataDir, "aktar") }

// startAktar: önceki çalışmadan kalan aktarım dosyalarını siler, temizlikçiyi başlatır.
func startAktar() {
	os.RemoveAll(akDir())
	os.MkdirAll(akDir(), 0o755)
	safeGo("aktar temizliği", func() {
		for {
			time.Sleep(5 * time.Minute)
			akJanitor()
		}
	})
}

func akJanitor() {
	now := time.Now()
	var drop []*akTr
	akMu.Lock()
	for id, tr := range akTrs {
		changed := false
		for _, rc := range tr.Recv {
			if rc.State == "bekliyor" && now.Sub(rc.at) > akOfferTTL {
				rc.State, rc.Note, changed = "red", "Cevap gelmedi", true
				if rc.ans != nil {
					select {
					case rc.ans <- false:
					default:
					}
				}
			}
		}
		if changed {
			akSettle(tr)
			akPushLocked(tr, true)
		}
		if now.Sub(tr.created) > akTTL {
			delete(akTrs, id)
			drop = append(drop, tr)
		}
	}
	for id, p := range lsPeers {
		if now.Sub(p.seen) > 30*time.Minute {
			delete(lsPeers, id)
		}
	}
	akMu.Unlock()
	for _, tr := range drop {
		os.RemoveAll(tr.dir)
	}
	if len(drop) > 0 {
		akDevicesChanged()
	}
}

// ---------- Cihazlar ----------

func akPub(key string) string {
	h := sha256.Sum256([]byte("gp-aktar:" + key))
	return hex.EncodeToString(h[:6])
}

func akValidKey(k string) bool {
	if len(k) != 32 {
		return false
	}
	_, err := hex.DecodeString(k)
	return err == nil
}

func akCleanName(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 32 || r == 0x7f {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	if utf8.RuneCountInString(s) > 32 {
		s = string([]rune(s)[:32])
	}
	if s == "" {
		s = "Adsız cihaz"
	}
	return s
}

func akJoin(key, name, kind string, local, hidden bool, ip string, ch chan akEvent) *akDev {
	akMu.Lock()
	d := akByKey[key]
	if d == nil {
		d = &akDev{ID: akPub(key), key: key, chans: map[chan akEvent]struct{}{}}
		akByKey[key] = d
		akDevs[d.ID] = d
	}
	d.Name, d.Kind, d.local, d.hidden, d.ip = name, kind, local, hidden, ip
	d.chans[ch] = struct{}{}
	if d.gone != nil {
		d.gone.Stop()
		d.gone = nil
	}
	akMu.Unlock()
	akDevicesChanged()
	return d
}

func akLeave(d *akDev, ch chan akEvent) {
	akMu.Lock()
	delete(d.chans, ch)
	if len(d.chans) == 0 && d.gone == nil {
		// sayfa yenilenirken cihaz listeden bir an kaybolup gelmesin
		d.gone = time.AfterFunc(8*time.Second, func() {
			akMu.Lock()
			if len(d.chans) == 0 {
				delete(akDevs, d.ID)
				delete(akByKey, d.key)
			}
			d.gone = nil
			akMu.Unlock()
			akDevicesChanged()
		})
	}
	akMu.Unlock()
}

func akLaptopOnline() bool {
	for _, d := range akDevs {
		if d.local && len(d.chans) > 0 {
			return true
		}
	}
	return false
}

type akDevView struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Via  string `json:"via"`
}

// akDeviceList: izleyen cihazın göreceği liste (kendisi hariç). Laptoptaki sekmeler tek bir "Laptop" olarak görünür.
func akDeviceList(me *akDev) []akDevView {
	out := []akDevView{}
	if !me.local {
		out = append(out, akDevView{ID: laptopID, Name: "Laptop (Anchorbox)", Kind: "desktop", Via: "laptop"})
	}
	for _, d := range akDevs {
		if d == me || d.local || d.hidden || len(d.chans) == 0 {
			continue
		}
		out = append(out, akDevView{ID: d.ID, Name: d.Name, Kind: d.Kind, Via: "web"})
	}
	for _, p := range lsPeers {
		out = append(out, akDevView{ID: p.ID, Name: p.Alias, Kind: lsKind(p.Type), Via: "localsend"})
	}
	return out
}

// akDevicesChanged: cihaz listesi değişince herkese (kısa bir bekleme ile topluca) gönderilir.
func akDevicesChanged() {
	akMu.Lock()
	defer akMu.Unlock()
	if akDevT != nil {
		return
	}
	akDevT = time.AfterFunc(250*time.Millisecond, func() {
		akMu.Lock()
		akDevT = nil
		for _, d := range akDevs {
			b, _ := json.Marshal(akDeviceList(d))
			d.send(akEvent{"devs", b})
		}
		akMu.Unlock()
	})
}

// send: kilit tutulurken çağrılır; dolu kanal beklenmez (sayfa yeniden bağlanınca tam durumu alır).
func (d *akDev) send(e akEvent) {
	for ch := range d.chans {
		select {
		case ch <- e:
		default:
		}
	}
}

// ---------- Aktarım görünümü ve bildirimler ----------

func (rc *akRecv) matches(d *akDev) bool {
	return rc.Dev == d.ID || (rc.Dev == laptopID && d.local)
}

func (tr *akTr) recvFor(d *akDev) *akRecv {
	for _, rc := range tr.Recv {
		if rc.matches(d) {
			return rc
		}
	}
	return nil
}

// akView: aktarımın bir cihaza göre görünümü (gönderen tüm alıcıları, alıcı yalnızca kendi durumunu görür).
func akView(tr *akTr, d *akDev) map[string]any {
	v := map[string]any{"id": tr.ID, "from_name": tr.FromName, "from_kind": tr.FromKind, "from_via": tr.FromVia,
		"files": tr.Files, "text": tr.Text, "state": tr.State, "note": tr.Note, "created": tr.Created}
	if tr.From == d.ID {
		v["role"] = "out"
		v["recv"] = tr.Recv
		return v
	}
	rc := tr.recvFor(d)
	if rc == nil {
		return nil
	}
	v["role"] = "in"
	my := map[string]any{"state": rc.State, "note": rc.Note, "hidden": rc.hidden}
	if rc.State == "kabul" || rc.State == "bitti" || rc.State == "gonderiliyor" {
		my["token"] = rc.token
	}
	v["my"] = my
	v["laptop"] = rc.Dev == laptopID
	return v
}

// akPushLocked: aktarımın güncel halini ilgili cihazlara gönderir; ilerleme olaylarını 300 ms'de bire indirir.
func akPushLocked(tr *akTr, now bool) {
	if !now && time.Since(tr.lastPush) < 300*time.Millisecond {
		if tr.pushT == nil {
			tr.pushT = time.AfterFunc(300*time.Millisecond, func() {
				akMu.Lock()
				tr.pushT = nil
				akPushLocked(tr, true)
				akMu.Unlock()
			})
		}
		return
	}
	tr.lastPush = time.Now()
	for _, d := range akDevs {
		if v := akView(tr, d); v != nil {
			if b, err := json.Marshal(v); err == nil {
				d.send(akEvent{"tr", b})
			}
		}
	}
}

// akOfferLocked: alıcılara "gelen aktarım" olayını gönderir (kabul/ret penceresi ya da mesaj).
func akOfferLocked(tr *akTr) {
	for _, d := range akDevs {
		if tr.From == d.ID {
			continue
		}
		if v := akView(tr, d); v != nil {
			if b, err := json.Marshal(v); err == nil {
				d.send(akEvent{"offer", b})
			}
		}
	}
}

// akSettle: alıcıların durumuna göre aktarımın genel durumunu günceller.
func akSettle(tr *akTr) {
	if tr.State == "iptal" || tr.State == "hata" {
		return
	}
	live := false
	for _, rc := range tr.Recv {
		if rc.State != "red" && rc.State != "iptal" && rc.State != "hata" {
			live = true
		}
	}
	if !live && !akAllDone(tr) {
		tr.State = "iptal"
		tr.Note = "Alıcı kabul etmedi"
		go os.RemoveAll(tr.dir)
	}
}

func akAllDone(tr *akTr) bool {
	for _, f := range tr.Files {
		if !f.Done {
			return false
		}
	}
	return true
}

// ---------- Uç noktaları (portal portu) ----------

func akDevFromReq(r *http.Request, key string) *akDev {
	if !akValidKey(key) {
		return nil
	}
	akMu.Lock()
	defer akMu.Unlock()
	return akByKey[key]
}

func handleAkEvents(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return
	}
	q := r.URL.Query()
	key := q.Get("k")
	if !akValidKey(key) {
		http.Error(w, "geçersiz cihaz", 400)
		return
	}
	kind := q.Get("t")
	if kind != "mobile" {
		kind = "desktop"
	}
	rc := http.NewResponseController(w)
	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	ch := make(chan akEvent, 256)
	d := akJoin(key, akCleanName(q.Get("n")), kind, isLocalReq(r) && akLocalHost(r.Host), q.Get("h") == "1", clientIP(r), ch)
	defer akLeave(d, ch)

	akMu.Lock()
	trs := []map[string]any{}
	for _, tr := range akTrs {
		if v := akView(tr, d); v != nil {
			trs = append(trs, v)
		}
	}
	hello, _ := json.Marshal(map[string]any{"id": d.ID, "name": d.Name, "devs": akDeviceList(d), "trs": trs,
		"ls": lsStatus(), "local": d.local})
	akMu.Unlock()
	write := func(e akEvent) bool {
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.name, e.data); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	fmt.Fprint(w, "retry: 3000\n\n")
	if !write(akEvent{"hello", hello}) {
		return
	}
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case e := <-ch:
			if !write(e) {
				return
			}
		case <-tick.C:
			if _, err := fmt.Fprint(w, ": canli\n\n"); err != nil || rc.Flush() != nil {
				return
			}
		}
	}
}

// akLocalHost: laptopun kendi penceresi (localhost). Laptopta IP adresiyle açılan sekme ayrı bir cihaz sayılır.
func akLocalHost(h string) bool {
	if hh, _, err := net.SplitHostPort(h); err == nil {
		h = hh
	}
	h = strings.Trim(h, "[]")
	return strings.EqualFold(h, "localhost") || h == "127.0.0.1" || h == "::1"
}

func akReadJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if r.Method != http.MethodPost {
		http.Error(w, "POST gerekli", http.StatusMethodNotAllowed)
		return false
	}
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return false
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(v); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return false
	}
	return true
}

// akDiskOK: aktarım için laptopta yer var mı (ayarlardaki "en az boş alan" korunur).
func akDiskOK(need int64) bool {
	free, _, ok := diskFree(dataDir)
	if !ok {
		return true
	}
	min := uint64(getSettings().MinFreeGB) << 30
	return free >= min && uint64(need) <= free-min
}

func handleAkOffer(w http.ResponseWriter, r *http.Request) {
	var req struct {
		K     string   `json:"k"`
		To    []string `json:"to"`
		Text  string   `json:"text"`
		Lib   []string `json:"lib"` // kütüphaneden gönderilecek dosyalar (portal yolu)
		Files []struct {
			Name string `json:"name"`
			Size int64  `json:"size"`
			Type string `json:"type"`
		} `json:"files"`
	}
	if !akReadJSON(w, r, &req) {
		return
	}
	me := akDevFromReq(r, req.K)
	if me == nil {
		http.Error(w, "Bağlantı yenileniyor, birkaç saniye sonra tekrar dene", http.StatusConflict)
		return
	}
	req.Text = strings.TrimSpace(req.Text)
	if len(req.Files) == 0 && len(req.Lib) == 0 && req.Text == "" {
		http.Error(w, "Gönderilecek bir şey yok", 400)
		return
	}
	if len(req.Files)+len(req.Lib) > akMaxFiles || len(req.Text) > akMaxText || len(req.To) == 0 || len(req.To) > 30 {
		http.Error(w, "Çok fazla dosya ya da alıcı", 400)
		return
	}
	var total int64
	for _, f := range req.Files {
		if f.Size < 0 || f.Size > 1<<42 {
			http.Error(w, "geçersiz dosya boyutu", 400)
			return
		}
		total += f.Size
	}
	if total > 0 && !akDiskOK(total) {
		http.Error(w, "Laptopta yeterli boş yer yok", http.StatusInsufficientStorage)
		return
	}
	id := randHex(6)
	tr := &akTr{ID: id, From: me.ID, FromName: me.Name, FromKind: me.Kind, FromVia: "web", Text: req.Text,
		State: "bekliyor", Created: time.Now().Unix(), created: time.Now(), dir: filepath.Join(akDir(), id)}
	if me.local {
		tr.FromVia, tr.FromName = "laptop", "Laptop"
	}
	for i, f := range req.Files {
		name := akSafeRel(f.Name)
		tr.Files = append(tr.Files, &akFile{Name: name, Size: f.Size, Type: akType(f.Type, name), path: filepath.Join(tr.dir, strconv.Itoa(i))})
	}
	acc := accessOf(r)
	for _, lp := range req.Lib {
		abs, sec, ok := resolve(lp)
		st, err := os.Stat(abs)
		if !ok || !canRead(acc, sec) || err != nil || st.IsDir() {
			http.Error(w, "Kütüphanedeki dosya bulunamadı", http.StatusNotFound)
			return
		}
		n := safeFileName(filepath.Base(abs))
		tr.Files = append(tr.Files, &akFile{Name: n, Size: st.Size(), Type: akType("", n), path: abs, Got: st.Size(), Done: true, lib: true})
	}
	textOnly := len(tr.Files) == 0
	if !textOnly {
		if err := os.MkdirAll(tr.dir, 0o755); err != nil {
			http.Error(w, "aktarım klasörü oluşturulamadı", 500)
			return
		}
	}

	akMu.Lock()
	active := 0
	for _, t := range akTrs {
		if t.From == me.ID && (t.State == "bekliyor" || t.State == "aktariliyor") {
			active++
		}
	}
	if active >= akMaxActive {
		akMu.Unlock()
		http.Error(w, "Çok fazla süren aktarım var; birkaçı bitince tekrar dene", http.StatusTooManyRequests)
		return
	}
	seen := map[string]bool{}
	var lsRecv []*akRecv
	toLaptop := false
	for _, to := range req.To {
		if seen[to] {
			continue
		}
		seen[to] = true
		rc := &akRecv{Dev: to, State: "bekliyor", at: time.Now()}
		switch {
		case to == laptopID && !me.local && akBlocked(me.ID):
			continue // laptop bu cihazı engelledi
		case to == laptopID && !me.local:
			rc.Name, rc.Kind, rc.Via = "Laptop", "desktop", "laptop"
			toLaptop = true
			if !textOnly && akTrusted(me.ID) {
				rc.State, rc.token, rc.Note = "kabul", randHex(12), "otomatik"
			}
		case akDevs[to] != nil && akDevs[to] != me && !akDevs[to].local:
			d := akDevs[to]
			rc.Name, rc.Kind, rc.Via = d.Name, d.Kind, "web"
		case lsPeers[to] != nil:
			p := lsPeers[to]
			rc.Name, rc.Kind, rc.Via, rc.ls = p.Alias, lsKind(p.Type), "localsend", p
			lsRecv = append(lsRecv, rc)
		default:
			continue
		}
		if textOnly && rc.Via != "localsend" {
			rc.State, rc.token = "bitti", randHex(12) // yazı kabul gerektirmez, doğrudan gösterilir
		}
		tr.Recv = append(tr.Recv, rc)
	}
	if len(tr.Recv) == 0 {
		akMu.Unlock()
		os.RemoveAll(tr.dir)
		http.Error(w, "Seçilen cihaz artık bağlı değil", http.StatusGone)
		return
	}
	for _, rc := range tr.Recv {
		if rc.State == "kabul" && tr.State == "bekliyor" {
			tr.State = "aktariliyor"
		}
	}
	if textOnly || (tr.State == "aktariliyor" && akAllDone(tr)) {
		tr.State = "tamam"
	}
	akTrs[id] = tr
	for _, rc := range tr.Recv {
		if rc.Dev == laptopID && rc.State == "kabul" {
			for _, f := range tr.Files {
				if f.Done {
					akSaveLaptopLocked(tr, f)
				}
			}
		}
	}
	akOfferLocked(tr)
	akPushLocked(tr, true)
	laptopOnline := akLaptopOnline()
	akMu.Unlock()

	for _, rc := range lsRecv {
		rc := rc
		safeGo("LocalSend gönder", func() { lsSendTo(tr, rc) })
	}
	if toLaptop {
		if textOnly {
			akSaveText(tr.FromName, tr.Text)
		}
		if !laptopOnline {
			akTrayOffer(tr)
		}
	}
	log.Printf("Aktar: %s → %d alıcı, %d dosya (%s)%s", tr.FromName, len(tr.Recv), len(tr.Files), akSize(total), map[bool]string{true: " + yazı"}[tr.Text != ""])
	writeJSON(w, map[string]any{"id": id})
}

// akTrayOffer: laptopta portal penceresi kapalıyken gelen aktarımı Windows bildirimiyle haber verir.
func akTrayOffer(tr *akTr) {
	if tr.Text != "" && len(tr.Files) == 0 {
		t := tr.Text
		if utf8.RuneCountInString(t) > 180 {
			t = string([]rune(t)[:180]) + "…"
		}
		trayNotify(tr.FromName+" mesaj gönderdi", t)
		return
	}
	var total int64
	for _, f := range tr.Files {
		total += f.Size
	}
	trayNotify(tr.FromName+" dosya göndermek istiyor", fmt.Sprintf("%d dosya (%s). Kabul etmek için buraya tıkla.", len(tr.Files), akSize(total)))
}

func handleAkAnswer(w http.ResponseWriter, r *http.Request) {
	var req struct {
		K      string `json:"k"`
		ID     string `json:"id"`
		Accept bool   `json:"accept"`
		Trust  bool   `json:"trust"` // laptop: bu göndericiden gelenleri hep kabul et
		Block  bool   `json:"block"` // laptop: bu göndericiyi engelle
	}
	if !akReadJSON(w, r, &req) {
		return
	}
	me := akDevFromReq(r, req.K)
	akMu.Lock()
	defer akMu.Unlock()
	tr := akTrs[req.ID]
	if me == nil || tr == nil {
		http.Error(w, "Aktarım bulunamadı (süresi dolmuş olabilir)", http.StatusNotFound)
		return
	}
	rc := tr.recvFor(me)
	if rc == nil {
		http.Error(w, "Bu aktarım sana değil", http.StatusForbidden)
		return
	}
	if tr.State == "iptal" || tr.State == "hata" {
		http.Error(w, "Gönderen aktarımı iptal etti", http.StatusGone)
		return
	}
	if rc.State == "bekliyor" {
		if req.Accept {
			rc.State, rc.token = "kabul", randHex(12)
			if tr.State == "bekliyor" {
				tr.State = "aktariliyor"
			}
			if len(tr.Files) > 0 && akAllDone(tr) {
				tr.State = "tamam"
			}
			if req.Trust && rc.Dev == laptopID {
				go akTrustAdd(tr.From, tr.FromName)
			}
			if rc.Dev == laptopID {
				for _, f := range tr.Files {
					if f.Done {
						akSaveLaptopLocked(tr, f)
					}
				}
			}
		} else {
			rc.State = "red"
			if req.Block && rc.Dev == laptopID {
				go akBlockAdd(tr.From, tr.FromName)
			}
		}
		if rc.ans != nil {
			select {
			case rc.ans <- req.Accept:
			default:
			}
		}
		akSettle(tr)
		akPushLocked(tr, true)
	}
	writeJSON(w, akView(tr, me))
}

func handleAkCancel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		K  string `json:"k"`
		ID string `json:"id"`
	}
	if !akReadJSON(w, r, &req) {
		return
	}
	me := akDevFromReq(r, req.K)
	akMu.Lock()
	tr := akTrs[req.ID]
	if me == nil || tr == nil {
		akMu.Unlock()
		writeJSON(w, map[string]any{"ok": true})
		return
	}
	if tr.From == me.ID {
		if tr.State == "bekliyor" || tr.State == "aktariliyor" {
			akCancelLocked(tr, "Gönderen iptal etti")
		} else {
			delete(akTrs, tr.ID) // listeden kaldır
			go os.RemoveAll(tr.dir)
		}
	} else if rc := tr.recvFor(me); rc != nil {
		if rc.State == "bekliyor" {
			rc.State = "red"
			if rc.ans != nil {
				select {
				case rc.ans <- false:
				default:
				}
			}
			akSettle(tr)
		}
		rc.hidden = true
	}
	akPushLocked(tr, true)
	akMu.Unlock()
	writeJSON(w, map[string]any{"ok": true})
}

func akCancelLocked(tr *akTr, note string) {
	tr.State, tr.Note = "iptal", note
	for _, rc := range tr.Recv {
		if rc.cancel != nil {
			rc.cancel()
		}
		if rc.ans != nil {
			select {
			case rc.ans <- false:
			default:
			}
		}
		if rc.State == "bekliyor" || rc.State == "kabul" || rc.State == "gonderiliyor" {
			rc.State = "iptal"
		}
	}
	dir := tr.dir
	time.AfterFunc(3*time.Second, func() { os.RemoveAll(dir) }) // açık indirmeler kapanınca
}

func handleAkRename(w http.ResponseWriter, r *http.Request) {
	var req struct {
		K    string `json:"k"`
		Name string `json:"name"`
	}
	if !akReadJSON(w, r, &req) {
		return
	}
	if d := akDevFromReq(r, req.K); d != nil {
		akMu.Lock()
		d.Name = akCleanName(req.Name)
		akMu.Unlock()
		akDevicesChanged()
	}
	writeJSON(w, map[string]any{"ok": true})
}

func handleAkScan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || !accessOf(r).General {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	lsAnnounceAll()
	writeJSON(w, map[string]any{"ok": true, "ls": lsStatus()})
}

// handleAkUpload: gönderen tarayıcı dosyayı gövde olarak yollar (PUT ?id=&f=, başlıkta cihaz anahtarı).
func handleAkUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut && r.Method != http.MethodGet {
		http.Error(w, "PUT gerekli", http.StatusMethodNotAllowed)
		return
	}
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return
	}
	me := akDevFromReq(r, r.Header.Get("X-Gp-Key"))
	q := r.URL.Query()
	fi, _ := strconv.Atoi(q.Get("f"))
	akMu.Lock()
	tr := akTrs[q.Get("id")]
	if me == nil || tr == nil || tr.From != me.ID || fi < 0 || fi >= len(tr.Files) {
		akMu.Unlock()
		http.Error(w, "Aktarım bulunamadı", http.StatusNotFound)
		return
	}
	if tr.State == "iptal" || tr.State == "hata" {
		akMu.Unlock()
		http.Error(w, "Aktarım iptal edildi", http.StatusGone)
		return
	}
	f := tr.Files[fi]
	got, done := f.Got, f.Done
	akMu.Unlock()
	if r.Method == http.MethodGet || done { // GET: kopan yükleme nereden sürecek
		writeJSON(w, map[string]any{"ok": true, "got": got, "done": done})
		return
	}
	off, _ := strconv.ParseInt(q.Get("off"), 10, 64)
	if off < 0 || off > got {
		http.Error(w, "geçersiz devam noktası", http.StatusConflict)
		return
	}
	if r.ContentLength >= 0 && r.ContentLength != f.Size-off {
		http.Error(w, "dosya boyutu uyuşmuyor", 400)
		return
	}
	if err := akReceive(tr, f, r.Body, off); err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

var (
	errAkHash = errors.New("dosya bozuk geldi (özet tutmadı)")
	errAkOver = errors.New("dosya bildirilenden büyük")
)

// akSafeRel: klasörle gönderilen dosyanın göreli yolu ("Tatil/Gün 1/foto.jpg"); her parça temizlenir, ".." atılır.
func akSafeRel(n string) string {
	var out []string
	for _, p := range strings.Split(strings.ReplaceAll(n, "\\", "/"), "/") {
		if p = strings.TrimSpace(p); p == "" || p == "." || p == ".." {
			continue
		}
		out = append(out, safeFileName(p))
	}
	if len(out) > 8 {
		out = out[len(out)-8:]
	}
	if len(out) == 0 {
		return "dosya"
	}
	return strings.Join(out, "/")
}

// akReceive: dosya gövdesini aktarım klasörüne yazar; ilerlemeyi bildirir, disk dolarsa durur.
// off > 0 ise bağlantısı kopan yükleme kaldığı yerden sürer.
func akReceive(tr *akTr, f *akFile, body io.Reader, off int64) error {
	if f.lib {
		return errors.New("kütüphane dosyası yüklenemez")
	}
	flags := os.O_CREATE | os.O_WRONLY
	if off == 0 {
		flags |= os.O_TRUNC
	}
	fh, err := os.OpenFile(f.path, flags, 0o644)
	if err != nil {
		return errors.New("dosya yazılamadı")
	}
	if off > 0 {
		if fh.Truncate(off) != nil {
			fh.Close()
			return errors.New("dosya sürdürülemedi")
		}
		if _, err := fh.Seek(off, io.SeekStart); err != nil {
			fh.Close()
			return errors.New("dosya sürdürülemedi")
		}
	}
	akMu.Lock()
	f.Got, f.Done = off, false
	if tr.State == "bekliyor" {
		tr.State = "aktariliyor"
	}
	akMu.Unlock()
	var hs = sha256.New()
	buf := make([]byte, 256<<10)
	var sinceCheck int64
	src := io.LimitReader(body, f.Size-off+1)
	if off > 0 {
		f.sha = "" // özet yalnızca baştan gönderimde doğrulanır (LocalSend sürdürme yapmaz)
	}
	fail := func(e error) error {
		// yazılan kısım saklanır: gönderen kaldığı yerden sürdürebilir
		fh.Close()
		akMu.Lock()
		if e == errAkHash || e == errAkOver {
			f.Got = 0
		}
		akPushLocked(tr, true)
		akMu.Unlock()
		return e
	}
	for {
		n, rerr := src.Read(buf)
		if n > 0 {
			if _, werr := fh.Write(buf[:n]); werr != nil {
				return fail(errors.New("laptopa yazılamadı (disk dolu olabilir)"))
			}
			if f.sha != "" {
				hs.Write(buf[:n])
			}
			sinceCheck += int64(n)
			akMu.Lock()
			f.Got += int64(n)
			over := f.Got > f.Size
			dead := tr.State == "iptal" || tr.State == "hata"
			akPushLocked(tr, false)
			akMu.Unlock()
			if over {
				return fail(errAkOver)
			}
			if dead {
				return fail(errors.New("aktarım iptal edildi"))
			}
			if sinceCheck > 256<<20 {
				sinceCheck = 0
				if !akDiskOK(0) {
					return fail(errors.New("Laptopta yer kalmadı, aktarım durduruldu"))
				}
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return fail(errors.New("bağlantı koptu"))
		}
	}
	if err := fh.Close(); err != nil {
		return fail(errors.New("dosya kaydedilemedi"))
	}
	akMu.Lock()
	if f.Got != f.Size {
		akMu.Unlock()
		return fail(errors.New("dosya eksik geldi"))
	}
	if f.sha != "" && !strings.EqualFold(hex.EncodeToString(hs.Sum(nil)), f.sha) {
		akMu.Unlock()
		return fail(errAkHash)
	}
	f.Done = true
	for _, rc := range tr.Recv {
		if rc.Dev == laptopID && (rc.State == "kabul" || rc.State == "gonderiliyor") {
			akSaveLaptopLocked(tr, f)
		}
	}
	if akAllDone(tr) {
		tr.State = "tamam"
		for _, rc := range tr.Recv {
			if rc.Via == "web" && rc.State == "kabul" {
				rc.State = "bitti"
			}
		}
	}
	akPushLocked(tr, true)
	akMu.Unlock()
	return nil
}

// akSaveLaptopLocked: tamamlanan dosyayı "Gelen Dosyalar"a koyar (aynı diskte anında: sabit bağlantı).
func akSaveLaptopLocked(tr *akTr, f *akFile) {
	if f.saving || f.Saved != "" || !f.Done {
		return
	}
	f.saving = true
	from := tr.FromName
	segs := strings.Split(f.Name, "/")
	name := segs[len(segs)-1]
	go func() {
		dir := filepath.Join(append([]string{baseDir, akInbox}, segs[:len(segs)-1]...)...)
		os.MkdirAll(dir, 0o755)
		dst, out, err := reserveUpload(dir, name)
		if err == nil {
			out.Close()
			tmp := dst + ".yukleniyor"
			os.Remove(tmp)
			if os.Link(f.path, dst) != nil {
				err = akCopy(f.path, tmp)
				if err == nil {
					err = os.Rename(tmp, dst)
				}
				if err != nil {
					os.Remove(tmp)
				}
			}
		}
		akMu.Lock()
		f.saving = false
		if err != nil {
			tr.Note = "Laptopa kaydedilemedi: " + err.Error()
			log.Printf("Aktar: %s kaydedilemedi: %v", name, err)
		} else {
			f.Saved = strings.Join(append(append([]string{}, segs[:len(segs)-1]...), filepath.Base(dst)), "/")
			log.Printf("Aktar: %s → %s (%s)", from, filepath.Join(akInbox, f.Saved), akSize(f.Size))
			all := true
			for _, x := range tr.Files {
				if x.Saved == "" {
					all = false
				}
			}
			if all {
				for _, rc := range tr.Recv {
					if rc.Dev == laptopID && rc.State == "kabul" {
						rc.State = "bitti"
					}
				}
			}
		}
		akPushLocked(tr, true)
		akMu.Unlock()
	}()
}

func akCopy(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// akSaveText: laptopa gelen yazılar Gelen Dosyalar/Mesajlar.txt'ye de eklenir (pencere kapalıyken gelse bile kaybolmaz).
func akSaveText(from, text string) {
	dir := filepath.Join(baseDir, akInbox)
	os.MkdirAll(dir, 0o755)
	f, err := os.OpenFile(filepath.Join(dir, "Mesajlar.txt"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s · %s\r\n%s\r\n\r\n", time.Now().Format("2006-01-02 15:04"), from, strings.ReplaceAll(text, "\n", "\r\n"))
}

// akFollow: dosya hâlâ yüklenirken indirmeyi başlatır; yeni veri geldikçe okur.
type akFollow struct {
	ctx context.Context
	tr  *akTr
	f   *akFile
	fh  *os.File
	off int64
}

func (r *akFollow) Read(p []byte) (int, error) {
	for {
		akMu.Lock()
		got, done, size := r.f.Got, r.f.Done, r.f.Size
		dead := r.tr.State == "iptal" || r.tr.State == "hata"
		akMu.Unlock()
		if r.off >= size && done {
			return 0, io.EOF
		}
		if r.off < got {
			n := int64(len(p))
			if got-r.off < n {
				n = got - r.off
			}
			k, err := r.fh.ReadAt(p[:n], r.off)
			r.off += int64(k)
			if k > 0 {
				return k, nil
			}
			if err != nil && err != io.EOF {
				return 0, err
			}
		}
		if dead {
			return 0, errors.New("aktarım iptal edildi")
		}
		select {
		case <-r.ctx.Done():
			return 0, r.ctx.Err()
		case <-time.After(120 * time.Millisecond):
		}
	}
}

func akType(t, name string) string {
	if t != "" && len(t) < 100 && !strings.ContainsAny(t, "\r\n") {
		return t
	}
	if m := mime.TypeByExtension(strings.ToLower(filepath.Ext(name))); m != "" {
		return m
	}
	return "application/octet-stream"
}

// akInlineOK: tarayıcıda "Aç" ile gösterilmesi güvenli türler (HTML/SVG gibi betik çalıştırabilenler asla).
func akInlineOK(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".mp4", ".m4v":
		return "video/mp4"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".mp3":
		return "audio/mpeg"
	case ".m4a":
		return "audio/mp4"
	case ".wav":
		return "audio/wav"
	case ".pdf":
		return "application/pdf"
	case ".txt":
		return "text/plain; charset=utf-8"
	}
	return ""
}

func akRecvByToken(tr *akTr, tok string) *akRecv {
	if tok == "" {
		return nil
	}
	for _, rc := range tr.Recv {
		if rc.token == tok && (rc.State == "kabul" || rc.State == "bitti" || rc.State == "gonderiliyor") {
			return rc
		}
	}
	return nil
}

// handleAkDownload: alıcı dosyayı indirir (?id=&f=&t=jeton). Tamamlanmışsa sürdürülebilir (Range) indirme;
// yükleme sürüyorsa gelen veriyi takip ederek akıtır.
func handleAkDownload(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return
	}
	q := r.URL.Query()
	fi, _ := strconv.Atoi(q.Get("f"))
	akMu.Lock()
	tr := akTrs[q.Get("id")]
	var f *akFile
	ok := tr != nil && akRecvByToken(tr, q.Get("t")) != nil && fi >= 0 && fi < len(tr.Files)
	if ok {
		f = tr.Files[fi]
		ok = f.Done || (tr.State != "iptal" && tr.State != "hata")
	}
	akMu.Unlock()
	if !ok {
		http.Error(w, "Dosya bulunamadı (süresi dolmuş ya da iptal edilmiş olabilir)", http.StatusNotFound)
		return
	}
	h := w.Header()
	h.Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; media-src 'self'")
	h.Set("Cache-Control", "no-store")
	disp, ct := "attachment", "application/octet-stream"
	if q.Get("inline") == "1" {
		if t := akInlineOK(f.Name); t != "" {
			disp, ct = "inline", t
		}
	}
	h.Set("Content-Type", ct)
	h.Set("Content-Disposition", mime.FormatMediaType(disp, map[string]string{"filename": filepath.Base(filepath.FromSlash(f.Name))}))
	fh, err := os.Open(f.path)
	if err != nil {
		http.Error(w, "Dosya henüz gelmedi; biraz sonra tekrar dene", http.StatusConflict)
		return
	}
	defer fh.Close()
	akMu.Lock()
	done := f.Done
	akMu.Unlock()
	if done {
		http.ServeContent(plainWriter{w}, r, "", time.Unix(tr.Created, 0), fh)
		return
	}
	h.Set("Content-Length", strconv.FormatInt(f.Size, 10))
	io.CopyBuffer(plainWriter{w}, &akFollow{ctx: r.Context(), tr: tr, f: f, fh: fh}, make([]byte, 256<<10))
}

// handleAkZip: birden çok dosyayı tek ZIP olarak indirir (sıkıştırmadan; hızlı).
func handleAkZip(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return
	}
	q := r.URL.Query()
	akMu.Lock()
	tr := akTrs[q.Get("id")]
	ok := tr != nil && akRecvByToken(tr, q.Get("t")) != nil && akAllDone(tr) && len(tr.Files) > 0
	var files []*akFile
	if ok {
		files = append(files, tr.Files...)
	}
	akMu.Unlock()
	if !ok {
		http.Error(w, "Dosyalar hazır değil", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": "Anchorbox " + time.Now().Format("2006-01-02 15.04") + ".zip"}))
	w.Header().Set("Cache-Control", "no-store")
	zw := zip.NewWriter(plainWriter{w})
	used := map[string]int{}
	for _, f := range files {
		name := f.Name
		if n := used[strings.ToLower(name)]; n > 0 {
			ext := filepath.Ext(name)
			name = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), n+1, ext)
		}
		used[strings.ToLower(f.Name)]++
		fw, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store, Modified: time.Now()})
		if err != nil {
			return
		}
		in, err := os.Open(f.path)
		if err != nil {
			return
		}
		_, err = io.Copy(fw, in)
		in.Close()
		if err != nil {
			return
		}
	}
	zw.Close()
}

// handleAkOpenInbox: laptopta Gelen Dosyalar klasörünü açar.
func handleAkOpenInbox(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST gerekli", http.StatusMethodNotAllowed)
		return
	}
	dir := filepath.Join(baseDir, akInbox)
	os.MkdirAll(dir, 0o755)
	var c *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		c = exec.Command("explorer.exe", dir)
	case "darwin":
		c = exec.Command("open", dir)
	default:
		c = exec.Command("xdg-open", dir)
	}
	if c.Start() == nil {
		go c.Wait()
	}
	writeJSON(w, map[string]any{"ok": true})
}

func akSize(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%d KB", n>>10)
	}
	return fmt.Sprintf("%d B", n)
}
