package main

// LocalSend uyumu (protokol v2): portal, LocalSend uygulaması kurulu telefon ve bilgisayarlarda "Anchorbox"
// adıyla görünür. O uygulamayla gönderilen dosyalar laptopun onayıyla "Gelen Dosyalar"a gelir; portaldaki Aktar
// sayfasından da LocalSend cihazlarına dosya ve yazı gönderilebilir.
// Keşif: UDP çoklu yayın 224.0.0.167:53317 (yedek: cihazlar ağı tararken /register). Aktarım: HTTP, port 53317.
// Laptopta LocalSend uygulamasının kendisi açıksa aynı portu kullandığı için uyum kendiliğinden kapanır.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const lsPort = 53317

var lsGroup = &net.UDPAddr{IP: net.IPv4(224, 0, 0, 167), Port: lsPort}

type lsPeer struct {
	ID    string
	Alias string
	Model string
	Type  string
	FP    string
	Proto string
	IP    string
	Port  int
	seen  time.Time
}

// lsMsg: LocalSend'in cihaz bilgisi (duyuru, /register, prepare-upload içindeki "info").
type lsMsg struct {
	Alias       string `json:"alias"`
	Version     string `json:"version"`
	DeviceModel string `json:"deviceModel"`
	DeviceType  string `json:"deviceType"`
	Fingerprint string `json:"fingerprint"`
	Port        int    `json:"port"`
	Protocol    string `json:"protocol"`
	Download    bool   `json:"download"`
	Announce    bool   `json:"announce"`
	OldAnnounce bool   `json:"announcement"` // LocalSend v1 adı
}

type lsConn struct {
	c    *net.UDPConn
	nets []*net.IPNet
	sig  string
}

var (
	lsPeers   = map[string]*lsPeer{} // akMu ile korunur
	lsOn      int32
	lsNote    atomic.Value
	lsFP      string
	lsMu      sync.Mutex
	lsLive    = map[string]*lsConn{}
	lsLastAnn time.Time
	// LocalSend cihazları kendinden imzalı sertifika kullanır; yerel ağda doğrulanacak bir kök yoktur.
	lsClient = &http.Client{Transport: &http.Transport{
		TLSClientConfig:     &tls.Config{InsecureSkipVerify: true},
		MaxIdleConnsPerHost: 4,
		IdleConnTimeout:     60 * time.Second,
		DialContext:         (&net.Dialer{Timeout: 5 * time.Second}).DialContext,
	}}
)

func lsKind(t string) string {
	if t == "mobile" {
		return "mobile"
	}
	return "desktop"
}

func lsStatus() map[string]any {
	n, _ := lsNote.Load().(string)
	return map[string]any{"on": atomic.LoadInt32(&lsOn) == 1, "note": n, "inbox": akInbox}
}

func lsSelf(announce *bool) map[string]any {
	m := map[string]any{"alias": "Anchorbox", "version": "2.1", "deviceModel": "Anchorbox", "deviceType": "desktop",
		"fingerprint": lsFP, "port": lsPort, "protocol": "http", "download": false}
	if announce != nil {
		m["announce"], m["announcement"] = *announce, *announce
	}
	return m
}

func startLocalSend() {
	h := sha256.Sum256([]byte("gp-localsend:" + getSettings().Secret))
	lsFP = hex.EncodeToString(h[:16])
	if akGetSettings().LSOff {
		lsNote.Store(lsOffNote)
		log.Printf("LocalSend uyumu kapalı (ayar)")
		return
	}
	lsStart()
}

const lsOffNote = "LocalSend uyumu kapalı. Aşağıdaki düğmeyle açabilirsin."

var (
	lsCtl  sync.Mutex
	lsSrv  *http.Server
	lsQuit chan struct{}
)

// lsStart: LocalSend sunucusunu ve keşfi başlatır (zaten açıksa bir şey yapmaz).
func lsStart() bool {
	lsCtl.Lock()
	defer lsCtl.Unlock()
	if lsSrv != nil {
		return true
	}
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", lsPort))
	if err != nil {
		lsNote.Store("Laptopta LocalSend uygulaması açık olduğu için (53317 portu dolu) LocalSend uyumu kapalı. Uygulamayı kapatıp tekrar dene.")
		log.Printf("LocalSend uyumu kapalı: %d portu kullanımda (laptopta LocalSend açık olabilir)", lsPort)
		return false
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/localsend/v2/register", lsHandleRegister)
	mux.HandleFunc("/api/localsend/v2/info", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, lsSelf(nil)) })
	mux.HandleFunc("/api/localsend/v2/prepare-upload", lsHandlePrepare)
	mux.HandleFunc("/api/localsend/v2/upload", lsHandleUpload)
	mux.HandleFunc("/api/localsend/v2/cancel", lsHandleCancel)
	mux.HandleFunc("/api/localsend/v2/prepare-download", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "Rejected", http.StatusForbidden) })
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// tarayıcıyla bu porta gelen olursa portalın Aktar sayfasına yönlendir
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil || r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		http.Redirect(w, r, fmt.Sprintf("http://%s/#/aktar", net.JoinHostPort(host, strconv.Itoa(listenPort))), http.StatusFound)
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 1 << 16}
	quit := make(chan struct{})
	lsSrv, lsQuit = srv, quit
	atomic.StoreInt32(&lsOn, 1)
	lsNote.Store("")
	safeGo("LocalSend sunucusu", func() {
		if err := srv.Serve(lanListener{ln}); err != nil && err != http.ErrServerClosed {
			atomic.StoreInt32(&lsOn, 0)
			log.Printf("LocalSend sunucusu durdu: %v", err)
		}
	})
	safeGo("LocalSend keşfi", func() {
		for {
			lsScan()
			select {
			case <-quit:
				return
			case <-time.After(30 * time.Second):
			}
		}
	})
	log.Printf("LocalSend uyumu açık (port %d)", lsPort)
	return true
}

// lsStop: portu bırakır (laptopta LocalSend uygulaması kullanılabilsin), keşfi ve LocalSend cihaz listesini kapatır.
func lsStop() {
	lsCtl.Lock()
	if lsSrv == nil {
		lsCtl.Unlock()
		return
	}
	lsSrv.Close()
	close(lsQuit)
	lsSrv, lsQuit = nil, nil
	atomic.StoreInt32(&lsOn, 0)
	lsNote.Store(lsOffNote)
	lsCtl.Unlock()
	lsMu.Lock()
	for n, lc := range lsLive {
		lc.c.Close()
		delete(lsLive, n)
	}
	lsMu.Unlock()
	akMu.Lock()
	lsPeers = map[string]*lsPeer{}
	akMu.Unlock()
	akDevicesChanged()
	log.Printf("LocalSend uyumu kapatıldı")
}

// ---------- Keşif ----------

func lsScan() {
	ifaces, _ := net.Interfaces()
	seen := map[string]bool{}
	for i := range ifaces {
		ifc := ifaces[i]
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 || ifc.Flags&net.FlagMulticast == 0 || virtualIface(ifc.Name) {
			continue
		}
		var nets []*net.IPNet
		var sig []string
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			if ipn, ok := a.(*net.IPNet); ok {
				if ip4 := ipn.IP.To4(); ip4 != nil && !ip4.IsLoopback() && !ip4.IsLinkLocalUnicast() && !vpnIP(ip4) {
					nets = append(nets, &net.IPNet{IP: ip4, Mask: ipn.Mask})
					sig = append(sig, ipn.String())
				}
			}
		}
		if len(nets) == 0 {
			continue
		}
		seen[ifc.Name] = true
		s := strings.Join(sig, ",")
		lsMu.Lock()
		old := lsLive[ifc.Name]
		lsMu.Unlock()
		if old != nil && old.sig == s {
			continue
		}
		if old != nil {
			old.c.Close()
		}
		if atomic.LoadInt32(&lsOn) == 0 {
			return
		}
		c, err := net.ListenMulticastUDP("udp4", &ifc, lsGroup)
		if err != nil {
			lsMu.Lock()
			delete(lsLive, ifc.Name)
			lsMu.Unlock()
			continue
		}
		setMulticastLoop(c) // aynı makinedeki LocalSend duyurularını da duy (kendi duyurumuz parmak iziyle elenir)
		lc := &lsConn{c: c, nets: nets, sig: s}
		lsMu.Lock()
		lsLive[ifc.Name] = lc
		lsMu.Unlock()
		name := ifc.Name
		safeGo("LocalSend "+name, func() { lsServeUDP(name, lc) })
		lsSendUDP(lc, true) // açılışta duyur: açık olan LocalSend uygulamaları bizi hemen görsün
	}
	lsMu.Lock()
	for name, lc := range lsLive {
		if !seen[name] {
			lc.c.Close()
			delete(lsLive, name)
		}
	}
	lsMu.Unlock()
}

func lsSendUDP(lc *lsConn, announce bool) {
	b, _ := json.Marshal(lsSelf(&announce))
	lc.c.WriteToUDP(b, lsGroup)
}

// lsAnnounceAll: Aktar sayfasındaki "Yenile": LocalSend cihazları kendilerini yeniden bildirsin.
func lsAnnounceAll() {
	akMu.Lock()
	if time.Since(lsLastAnn) < 3*time.Second {
		akMu.Unlock()
		return
	}
	lsLastAnn = time.Now()
	akMu.Unlock()
	lsMu.Lock()
	conns := make([]*lsConn, 0, len(lsLive))
	for _, lc := range lsLive {
		conns = append(conns, lc)
	}
	lsMu.Unlock()
	for _, lc := range conns {
		lsSendUDP(lc, true)
	}
}

func lsServeUDP(name string, lc *lsConn) {
	buf := make([]byte, 8192)
	for {
		n, src, err := lc.c.ReadFromUDP(buf)
		if err != nil {
			lsMu.Lock()
			if lsLive[name] == lc {
				delete(lsLive, name)
			}
			lsMu.Unlock()
			return
		}
		var m lsMsg
		if json.Unmarshal(buf[:n], &m) != nil || m.Fingerprint == "" || m.Fingerprint == lsFP || src.IP.To4() == nil {
			continue
		}
		mine := false
		for _, nw := range lc.nets {
			if nw.Contains(src.IP) {
				mine = true
				break
			}
		}
		if !mine {
			continue // aynı paketi bu ağın dinleyicisi işler
		}
		akMu.Lock()
		p, isNew := lsUpsert(m, src.IP.String())
		var cp lsPeer
		if p != nil {
			cp = *p
		}
		akMu.Unlock()
		if p == nil {
			continue
		}
		if isNew {
			akDevicesChanged()
		}
		if m.Announce || m.OldAnnounce {
			go lsReply(cp, lc)
		}
	}
}

// lsUpsert: cihazı kaydeder/günceller (akMu tutulurken). İkinci dönüş: listeye yeni mi girdi.
func lsUpsert(m lsMsg, ip string) (*lsPeer, bool) {
	if m.Fingerprint == lsFP {
		return nil, false
	}
	key := m.Fingerprint
	if key == "" {
		key = ip
	}
	h := sha256.Sum256([]byte("ls:" + key))
	id := "ls-" + hex.EncodeToString(h[:5])
	p := lsPeers[id]
	isNew := p == nil
	if isNew {
		p = &lsPeer{ID: id}
		lsPeers[id] = p
	}
	p.Alias = akCleanName(m.Alias)
	p.Model, p.Type, p.FP, p.IP = m.DeviceModel, m.DeviceType, m.Fingerprint, ip
	if m.Port > 0 && m.Port < 65536 {
		p.Port = m.Port
	} else if p.Port == 0 {
		p.Port = lsPort
	}
	if m.Protocol == "http" || m.Protocol == "https" {
		p.Proto = m.Protocol
	} else if p.Proto == "" {
		p.Proto = "https"
	}
	if !isNew && p.Alias != m.Alias {
		isNew = true // ad değişti: listeyi yenile
	}
	p.seen = time.Now()
	return p, isNew
}

func (p lsPeer) base() string {
	return fmt.Sprintf("%s://%s/api/localsend/v2", p.Proto, net.JoinHostPort(p.IP, strconv.Itoa(p.Port)))
}

// lsReply: duyuru yapan cihaza kendimizi tanıtırız (önce HTTP, olmazsa çoklu yayınla).
func lsReply(p lsPeer, lc *lsConn) {
	b, _ := json.Marshal(lsSelf(nil))
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, p.base()+"/register", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	if resp, err := lsClient.Do(req); err == nil {
		io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
		resp.Body.Close()
		if resp.StatusCode < 300 {
			return
		}
	}
	lsSendUDP(lc, false)
}

// ---------- LocalSend'den laptopa (sunucu uç noktaları) ----------

func lsHandleRegister(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST", http.StatusMethodNotAllowed)
		return
	}
	var m lsMsg
	if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&m) != nil {
		http.Error(w, "Invalid body", 400)
		return
	}
	akMu.Lock()
	_, isNew := lsUpsert(m, clientIP(r))
	akMu.Unlock()
	if isNew {
		akDevicesChanged()
	}
	writeJSON(w, lsSelf(nil))
}

type lsFileMeta struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
	Size     int64  `json:"size"`
	FileType string `json:"fileType"`
	SHA256   string `json:"sha256"`
	Preview  string `json:"preview"`
}

func lsHandlePrepare(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Info  lsMsg                 `json:"info"`
		Files map[string]lsFileMeta `json:"files"`
	}
	if json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(&req) != nil || len(req.Files) == 0 || len(req.Files) > akMaxFiles {
		http.Error(w, "Invalid body", 400)
		return
	}
	ip := clientIP(r)
	akMu.Lock()
	p, isNew := lsUpsert(req.Info, ip)
	var peer lsPeer
	if p != nil {
		peer = *p
	}
	pending := 0
	for _, t := range akTrs {
		if t.FromVia == "localsend" && t.State == "bekliyor" {
			pending++
		}
	}
	akMu.Unlock()
	if p == nil || akBlocked(peer.ID) {
		http.Error(w, "Rejected", http.StatusForbidden)
		return
	}
	if isNew {
		akDevicesChanged()
	}
	if pending >= 5 {
		http.Error(w, "Too many requests", http.StatusTooManyRequests)
		return
	}
	id := randHex(6)
	tr := &akTr{ID: id, From: peer.ID, FromName: peer.Alias, FromKind: lsKind(peer.Type), FromVia: "localsend", fromIP: ip,
		State: "bekliyor", Created: time.Now().Unix(), created: time.Now(), dir: filepath.Join(akDir(), id)}

	// Yalnızca yazı (LocalSend "mesaj"): onay gerekmez, laptopta gösterilir ve Mesajlar.txt'ye eklenir.
	// Birden çok yazı aynı anda gelirse (LocalSend her yazıyı ayrı "dosya" yapar) hepsi tek mesajda birleşir.
	if text, ok := lsTextOnly(req.Files); ok {
		tr.Text, tr.State = text, "tamam"
		tr.Recv = []*akRecv{{Dev: laptopID, Name: "Laptop", Kind: "desktop", Via: "laptop", State: "bitti", token: randHex(12), at: time.Now()}}
		akMu.Lock()
		akTrs[id] = tr
		akOfferLocked(tr)
		online := akLaptopOnline()
		akMu.Unlock()
		akSaveText(tr.FromName, tr.Text)
		if !online {
			akTrayOffer(tr)
		}
		log.Printf("LocalSend: %s mesaj gönderdi", tr.FromName)
		w.WriteHeader(http.StatusNoContent)
		return
	}

	keys := make([]string, 0, len(req.Files))
	var total int64
	for k, f := range req.Files {
		if f.Size < 0 || f.Size > 1<<42 {
			http.Error(w, "Invalid body", 400)
			return
		}
		total += f.Size
		keys = append(keys, k)
	}
	if !akDiskOK(total) {
		log.Printf("LocalSend: %s'den gelen %s reddedildi (laptopta yer yok)", peer.Alias, akSize(total))
		http.Error(w, "Rejected", http.StatusForbidden)
		return
	}
	sort.Strings(keys)
	for i, k := range keys {
		f := req.Files[k]
		name := akSafeRel(f.FileName)
		sh := strings.ToLower(f.SHA256)
		if len(sh) != 64 {
			sh = ""
		}
		tr.Files = append(tr.Files, &akFile{Name: name, Size: f.Size, Type: akType(f.FileType, name), path: filepath.Join(tr.dir, strconv.Itoa(i)),
			sha: sh, lsID: k, lsToken: randHex(12)})
	}
	if err := os.MkdirAll(tr.dir, 0o755); err != nil {
		http.Error(w, "Unknown error", 500)
		return
	}
	rc := &akRecv{Dev: laptopID, Name: "Laptop", Kind: "desktop", Via: "laptop", State: "bekliyor", at: time.Now(), ans: make(chan bool, 1)}
	tr.Recv = []*akRecv{rc}
	if akTrusted(peer.ID) { // güvenilen cihaz: sormadan kabul
		rc.State, rc.token, rc.Note = "kabul", randHex(12), "otomatik"
		tr.State = "aktariliyor"
		rc.ans <- true
	}
	akMu.Lock()
	akTrs[id] = tr
	akOfferLocked(tr)
	online := akLaptopOnline()
	akMu.Unlock()
	if !online {
		akTrayOffer(tr)
	}
	log.Printf("LocalSend: %s %d dosya göndermek istiyor (%s)", peer.Alias, len(tr.Files), akSize(total))

	select {
	case ok := <-rc.ans:
		if !ok {
			http.Error(w, "Rejected", http.StatusForbidden)
			return
		}
		akMu.Lock()
		files := map[string]string{}
		for _, f := range tr.Files {
			files[f.lsID] = f.lsToken
		}
		akMu.Unlock()
		writeJSON(w, map[string]any{"sessionId": id, "files": files})
	case <-r.Context().Done():
		akMu.Lock()
		if tr.State == "bekliyor" {
			akCancelLocked(tr, "Gönderen vazgeçti")
			akPushLocked(tr, true)
		}
		akMu.Unlock()
	case <-time.After(akOfferTTL):
		akMu.Lock()
		if rc.State == "bekliyor" {
			rc.State, rc.Note = "red", "Cevap gelmedi"
			akSettle(tr)
			akPushLocked(tr, true)
		}
		akMu.Unlock()
		http.Error(w, "Rejected", http.StatusForbidden)
	}
}

// lsTextOnly: istekteki her öğe önizlemesi olan bir yazıysa, hepsini sırayla birleştirir.
func lsTextOnly(files map[string]lsFileMeta) (string, bool) {
	if len(files) == 0 || len(files) > 20 {
		return "", false
	}
	keys := make([]string, 0, len(files))
	for k, f := range files {
		if !strings.HasPrefix(f.FileType, "text/") || f.Preview == "" {
			return "", false
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, files[k].Preview)
	}
	text := strings.Join(parts, "\n\n")
	return text, len(text) <= akMaxText
}

func lsHandleUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST", http.StatusMethodNotAllowed)
		return
	}
	q := r.URL.Query()
	akMu.Lock()
	tr := akTrs[q.Get("sessionId")]
	var f *akFile
	if tr != nil && tr.FromVia == "localsend" && tr.fromIP == clientIP(r) {
		for _, x := range tr.Files {
			if x.lsID == q.Get("fileId") && x.lsToken == q.Get("token") && x.lsToken != "" {
				f = x
			}
		}
	}
	accepted := tr != nil && len(tr.Recv) > 0 && (tr.Recv[0].State == "kabul" || tr.Recv[0].State == "bitti")
	dead := tr != nil && (tr.State == "iptal" || tr.State == "hata")
	akMu.Unlock()
	if f == nil || !accepted {
		http.Error(w, "Invalid token or IP address", http.StatusForbidden)
		return
	}
	if dead {
		http.Error(w, "Blocked by another session", http.StatusConflict)
		return
	}
	if f.Done {
		w.WriteHeader(http.StatusOK)
		return
	}
	if err := akReceive(tr, f, r.Body, 0); err != nil {
		// LocalSend yarım kalan dosyayı yeniden göndermez: aktarım hata olarak kapanır
		akMu.Lock()
		if tr.State != "iptal" {
			tr.State, tr.Note = "hata", "Dosya yarım geldi: "+err.Error()
			akPushLocked(tr, true)
		}
		akMu.Unlock()
		if err == errAkHash {
			http.Error(w, "Checksum mismatch", http.StatusUnprocessableEntity)
			return
		}
		http.Error(w, "Unknown error", 500)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func lsHandleCancel(w http.ResponseWriter, r *http.Request) {
	akMu.Lock()
	if tr := akTrs[r.URL.Query().Get("sessionId")]; tr != nil && tr.FromVia == "localsend" && tr.fromIP == clientIP(r) &&
		(tr.State == "bekliyor" || tr.State == "aktariliyor") {
		akCancelLocked(tr, "Gönderen iptal etti")
		akPushLocked(tr, true)
	}
	akMu.Unlock()
	w.WriteHeader(http.StatusOK)
}

// ---------- Portaldan LocalSend cihazına ----------

type lsCounter struct {
	r  io.Reader
	tr *akTr
	rc *akRecv
}

func (c *lsCounter) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	if n > 0 {
		akMu.Lock()
		c.rc.Sent += int64(n)
		akPushLocked(c.tr, false)
		akMu.Unlock()
	}
	return n, err
}

// lsSendTo: gönderenin seçtiği dosyaları/yazıyı LocalSend cihazına iletir. Cihazdaki kişi kabul edince
// gönderen tarayıcı yüklemeye başlar; portal gelen veriyi beklemeden cihaza akıtır.
func lsSendTo(tr *akTr, rc *akRecv) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	akMu.Lock()
	rc.cancel = cancel
	p := *rc.ls
	text := tr.Text
	files := append([]*akFile(nil), tr.Files...)
	akMu.Unlock()
	set := func(state, note string) {
		akMu.Lock()
		if rc.State != "iptal" {
			rc.State, rc.Note = state, note
		}
		akSettle(tr)
		akPushLocked(tr, true)
		akMu.Unlock()
	}
	meta := map[string]any{}
	if text != "" {
		meta["t"] = map[string]any{"id": "t", "fileName": "mesaj.txt", "size": len(text), "fileType": "text/plain", "sha256": nil, "preview": text}
	}
	for i, f := range files {
		id := strconv.Itoa(i)
		meta[id] = map[string]any{"id": id, "fileName": f.Name, "size": f.Size, "fileType": f.Type, "sha256": nil, "preview": nil}
	}
	body, _ := json.Marshal(map[string]any{"info": lsSelf(nil), "files": meta})
	pctx, pcancel := context.WithTimeout(ctx, akOfferTTL)
	defer pcancel()
	req, _ := http.NewRequestWithContext(pctx, http.MethodPost, p.base()+"/prepare-upload", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := lsClient.Do(req)
	if err != nil {
		if ctx.Err() == nil {
			set("hata", "Cihaza ulaşılamadı (LocalSend açık mı?)")
		}
		return
	}
	var pr struct {
		SessionID string            `json:"sessionId"`
		Files     map[string]string `json:"files"`
	}
	json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&pr)
	resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNoContent:
		set("bitti", "")
		return
	case http.StatusForbidden:
		set("red", "")
		return
	case http.StatusUnauthorized:
		set("hata", "Cihaz PIN istiyor (LocalSend ayarlarından PIN'i kapat)")
		return
	case http.StatusConflict:
		set("hata", "Cihaz başka bir aktarımla meşgul")
		return
	default:
		set("hata", fmt.Sprintf("Cihaz kabul etmedi (kod %d)", resp.StatusCode))
		return
	}
	akMu.Lock()
	if rc.State == "iptal" || tr.State == "iptal" {
		akMu.Unlock()
		return
	}
	rc.State = "gonderiliyor"
	if tr.State == "bekliyor" {
		tr.State = "aktariliyor"
	}
	akPushLocked(tr, true)
	akMu.Unlock()

	ids := make([]string, 0, len(pr.Files))
	for id := range pr.Files {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		var src io.Reader
		var size int64
		var fh *os.File
		if id == "t" {
			src, size = strings.NewReader(text), int64(len(text))
		} else {
			i, err := strconv.Atoi(id)
			if err != nil || i < 0 || i >= len(files) {
				continue
			}
			f := files[i]
			// gönderen yüklemeye başlayana kadar dosya oluşmamış olabilir
			for fh == nil {
				if fh, err = os.Open(f.path); err == nil {
					break
				}
				akMu.Lock()
				dead := tr.State == "iptal" || tr.State == "hata"
				akMu.Unlock()
				if dead || ctx.Err() != nil {
					return
				}
				time.Sleep(200 * time.Millisecond)
			}
			src, size = &akFollow{ctx: ctx, tr: tr, f: f, fh: fh}, f.Size
		}
		v := url.Values{"sessionId": {pr.SessionID}, "fileId": {id}, "token": {pr.Files[id]}}
		ureq, _ := http.NewRequestWithContext(ctx, http.MethodPost, p.base()+"/upload?"+v.Encode(), &lsCounter{r: src, tr: tr, rc: rc})
		ureq.ContentLength = size
		ureq.Header.Set("Content-Type", "application/octet-stream")
		uresp, err := lsClient.Do(ureq)
		if fh != nil {
			fh.Close()
		}
		if err != nil || uresp.StatusCode >= 300 {
			if uresp != nil {
				uresp.Body.Close()
			}
			if ctx.Err() == nil {
				set("hata", "Gönderim yarıda kesildi")
				lsCancelRemote(p, pr.SessionID)
			} else {
				lsCancelRemote(p, pr.SessionID)
			}
			return
		}
		io.Copy(io.Discard, io.LimitReader(uresp.Body, 1<<16))
		uresp.Body.Close()
	}
	set("bitti", "")
	log.Printf("Aktar: %s → %s (LocalSend) tamam", tr.FromName, p.Alias)
}

func lsCancelRemote(p lsPeer, session string) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, p.base()+"/cancel?sessionId="+url.QueryEscape(session), nil)
	if resp, err := lsClient.Do(req); err == nil {
		resp.Body.Close()
	}
}
