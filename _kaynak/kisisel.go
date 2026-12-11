package main

// "Kendim için": cihaza özel günlük ve "limana varınca gönder" kutusu, EPUB okuyucu, çevrimdışı Vikipedi (Kiwix).
// Günlük ve giden kutusu yalnızca onu yazan cihazın anahtarıyla okunur (_veri/kisisel/<anahtar özeti>/).
// Laptoptaki içerik klasörlerine hiçbir şey yazılmaz.

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type benEntry struct {
	ID   int64  `json:"id"`
	Day  string `json:"day"` // 2026-12-11
	Mood string `json:"mood"`
	Text string `json:"text"`
	Time int64  `json:"time"`
}

type benFile struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Size int64  `json:"size"`
}

type benMsg struct {
	ID    int64     `json:"id"`
	To    string    `json:"to"`
	Text  string    `json:"text"`
	Files []benFile `json:"files"`
	Time  int64     `json:"time"`
	Sent  bool      `json:"sent"`
}

type benData struct {
	Gunluk []benEntry `json:"gunluk"`
	Giden  []*benMsg  `json:"giden"`
}

var benMu sync.Mutex

const benMaxTotal = 4 << 30 // cihaz başına giden kutusu en fazla 4 GB

var keyRe = regexp.MustCompile(`^[0-9a-f]{32}$`)

func benDir(k string) string {
	h := sha256.Sum256([]byte("anchorbox-ben:" + k))
	return filepath.Join(dataDir, "kisisel", hex.EncodeToString(h[:8]))
}

func benLoad(k string) *benData {
	d := &benData{}
	if b, err := os.ReadFile(filepath.Join(benDir(k), "veri.json")); err == nil {
		json.Unmarshal(b, d)
	}
	return d
}

func benSave(k string, d *benData) error {
	dir := benDir(k)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	b, _ := json.Marshal(d)
	tmp := filepath.Join(dir, "veri.json.tmp")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, "veri.json"))
}

func benKey(r *http.Request) string {
	k := r.URL.Query().Get("k")
	if keyRe.MatchString(k) {
		return k
	}
	return ""
}

func handleBen(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	k := benKey(r)
	if r.Method == http.MethodPost && k == "" {
		var peek struct{ K string }
		body, _ := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		json.Unmarshal(body, &peek)
		if keyRe.MatchString(peek.K) {
			k = peek.K
		}
		r.Body = io.NopCloser(strings.NewReader(string(body)))
	}
	if k == "" {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	benMu.Lock()
	defer benMu.Unlock()
	d := benLoad(k)
	if r.Method == http.MethodPost {
		var q struct {
			Act, Day, Mood, Text, To string
			ID                       int64
		}
		if err := json.NewDecoder(r.Body).Decode(&q); err != nil {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		switch q.Act {
		case "g.add":
			t := clip(q.Text, 5000)
			if t == "" {
				http.Error(w, "Boş not kaydedilmez", 400)
				return
			}
			if _, err := time.Parse("2006-01-02", q.Day); err != nil {
				q.Day = time.Now().Format("2006-01-02")
			}
			if q.ID > 0 { // düzenleme
				for i := range d.Gunluk {
					if d.Gunluk[i].ID == q.ID {
						d.Gunluk[i].Text, d.Gunluk[i].Mood, d.Gunluk[i].Day = t, clip(q.Mood, 8), q.Day
					}
				}
			} else {
				if len(d.Gunluk) >= 5000 {
					http.Error(w, "Günlük dolu", 400)
					return
				}
				d.Gunluk = append(d.Gunluk, benEntry{ID: time.Now().UnixMilli(), Day: q.Day, Mood: clip(q.Mood, 8), Text: t, Time: time.Now().Unix()})
			}
		case "g.del":
			for i, e := range d.Gunluk {
				if e.ID == q.ID {
					d.Gunluk = append(d.Gunluk[:i], d.Gunluk[i+1:]...)
					break
				}
			}
		case "o.add":
			if len(d.Giden) >= 500 {
				http.Error(w, "Giden kutusu dolu", 400)
				return
			}
			m := &benMsg{ID: time.Now().UnixMilli(), To: clip(q.To, 80), Text: clip(q.Text, 10000), Time: time.Now().Unix(), Files: []benFile{}}
			d.Giden = append(d.Giden, m)
		case "o.edit":
			if m := benFind(d, q.ID); m != nil {
				m.To, m.Text = clip(q.To, 80), clip(q.Text, 10000)
			}
		case "o.sent":
			if m := benFind(d, q.ID); m != nil {
				m.Sent = !m.Sent
			}
		case "o.del":
			for i, m := range d.Giden {
				if m.ID == q.ID {
					os.RemoveAll(filepath.Join(benDir(k), "giden", strconv.FormatInt(m.ID, 10)))
					d.Giden = append(d.Giden[:i], d.Giden[i+1:]...)
					break
				}
			}
		case "o.fdel":
			for _, m := range d.Giden {
				for i, f := range m.Files {
					if f.ID == q.ID {
						os.Remove(filepath.Join(benDir(k), "giden", strconv.FormatInt(m.ID, 10), strconv.FormatInt(f.ID, 10)))
						m.Files = append(m.Files[:i], m.Files[i+1:]...)
						break
					}
				}
			}
		default:
			http.Error(w, "geçersiz işlem", 400)
			return
		}
		if err := benSave(k, d); err != nil {
			http.Error(w, "Kaydedilemedi", 500)
			return
		}
	}
	sort.Slice(d.Gunluk, func(i, j int) bool {
		if d.Gunluk[i].Day != d.Gunluk[j].Day {
			return d.Gunluk[i].Day > d.Gunluk[j].Day
		}
		return d.Gunluk[i].ID > d.Gunluk[j].ID
	})
	if d.Gunluk == nil {
		d.Gunluk = []benEntry{}
	}
	if d.Giden == nil {
		d.Giden = []*benMsg{}
	}
	writeJSON(w, d)
}

func benFind(d *benData, id int64) *benMsg {
	for _, m := range d.Giden {
		if m.ID == id {
			return m
		}
	}
	return nil
}

// handleBenUp: giden kutusundaki bir mesaja dosya ekler (gövde = dosyanın kendisi).
func handleBenUp(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	k := benKey(r)
	id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	name := safeFileName(r.URL.Query().Get("name"))
	if k == "" || r.Method != http.MethodPost {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	s := getSettings()
	max := int64(s.UploadMaxMB) << 20
	if r.ContentLength > max {
		http.Error(w, "Dosya çok büyük", http.StatusRequestEntityTooLarge)
		return
	}
	benMu.Lock()
	d := benLoad(k)
	m := benFind(d, id)
	var total int64
	for _, x := range d.Giden {
		for _, f := range x.Files {
			total += f.Size
		}
	}
	benMu.Unlock()
	if m == nil {
		http.Error(w, "Mesaj bulunamadı", 404)
		return
	}
	if total+r.ContentLength > benMaxTotal {
		http.Error(w, "Giden kutusu dolu (en fazla 4 GB)", 400)
		return
	}
	if free, _, okd := diskFree(dataDir); okd && int64(free)-r.ContentLength < int64(s.MinFreeGB)<<30 {
		http.Error(w, "Laptopta yer kalmadı", http.StatusInsufficientStorage)
		return
	}
	dir := filepath.Join(benDir(k), "giden", strconv.FormatInt(id, 10))
	os.MkdirAll(dir, 0o755)
	fid := time.Now().UnixMicro() // JavaScript sayı sınırının (2^53) altında kalır
	dst := filepath.Join(dir, strconv.FormatInt(fid, 10))
	f, err := os.Create(dst + ".tmp")
	if err != nil {
		http.Error(w, "Kaydedilemedi", 500)
		return
	}
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, max))
	f.Close()
	if err != nil {
		os.Remove(dst + ".tmp")
		http.Error(w, "Yükleme yarıda kaldı", 400)
		return
	}
	os.Rename(dst+".tmp", dst)
	benMu.Lock()
	d = benLoad(k)
	if m = benFind(d, id); m != nil {
		m.Files = append(m.Files, benFile{ID: fid, Name: name, Size: n})
		benSave(k, d)
	}
	benMu.Unlock()
	writeJSON(w, map[string]any{"ok": true})
}

// handleBenFile: giden kutusundaki dosyayı yalnızca sahibine verir.
func handleBenFile(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	k := benKey(r)
	fid, _ := strconv.ParseInt(r.URL.Query().Get("f"), 10, 64)
	if k == "" {
		http.NotFound(w, r)
		return
	}
	benMu.Lock()
	d := benLoad(k)
	benMu.Unlock()
	for _, m := range d.Giden {
		for _, f := range m.Files {
			if f.ID == fid {
				p := filepath.Join(benDir(k), "giden", strconv.FormatInt(m.ID, 10), strconv.FormatInt(fid, 10))
				ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(f.Name)))
				if ct == "" || strings.Contains(ct, "html") || strings.Contains(ct, "svg") || strings.Contains(ct, "xml") || strings.Contains(ct, "javascript") {
					ct = "application/octet-stream"
				}
				w.Header().Set("Content-Type", ct)
				w.Header().Set("X-Content-Type-Options", "nosniff")
				w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+strings.ReplaceAll(urlPathEscape(f.Name), "+", "%20"))
				http.ServeFile(w, r, p)
				return
			}
		}
	}
	http.NotFound(w, r)
}

func urlPathEscape(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		if c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || strings.IndexByte("-._~", c) >= 0 {
			b.WriteByte(c)
		} else {
			b.WriteString("%" + strings.ToUpper(hex.EncodeToString([]byte{c})))
		}
	}
	return b.String()
}

// ---------- EPUB okuyucu ----------
// /epub/<kitap yolu>/!/            → {title, spine:[...]} (JSON)
// /epub/<kitap yolu>/!/<iç dosya>  → kitabın içindeki dosya (betikler çalışmaz)

func handleEpub(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/epub/")
	i := strings.Index(rest, "/!/")
	if i < 0 {
		http.NotFound(w, r)
		return
	}
	p, sec, ok := resolve(rest[:i])
	if !ok || !strings.EqualFold(filepath.Ext(p), ".epub") {
		http.NotFound(w, r)
		return
	}
	if !canRead(accessOf(r), sec) {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	if st, err := os.Stat(p); err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	zr, err := zip.OpenReader(p)
	if err != nil {
		http.Error(w, "Kitap açılamadı", 400)
		return
	}
	defer zr.Close()
	entry := rest[i+3:]
	if entry == "" {
		meta, err := epubMeta(&zr.Reader)
		if err != nil {
			http.Error(w, "Kitap okunamadı: "+err.Error(), 400)
			return
		}
		writeJSON(w, meta)
		return
	}
	entry = path.Clean("/" + entry)[1:]
	for _, f := range zr.File {
		if f.Name == entry {
			rc, err := f.Open()
			if err != nil {
				http.Error(w, "okunamadı", 400)
				return
			}
			defer rc.Close()
			ext := strings.ToLower(path.Ext(entry))
			ct := map[string]string{".xhtml": "text/html; charset=utf-8", ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css",
				".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp",
				".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2"}[ext]
			if ct == "" {
				ct = "application/octet-stream"
			}
			h := w.Header()
			h.Set("Content-Type", ct)
			h.Set("X-Content-Type-Options", "nosniff")
			// kitabın içindeki betikler hiçbir koşulda çalışmaz; yalnızca kitabın kendi görsel ve stilleri yüklenir
			h.Set("Content-Security-Policy", "default-src 'self' data:; script-src 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; form-action 'none'")
			h.Set("Cache-Control", "max-age=3600")
			io.Copy(w, rc)
			return
		}
	}
	http.NotFound(w, r)
}

func epubMeta(zr *zip.Reader) (map[string]any, error) {
	read := func(name string) ([]byte, error) {
		for _, f := range zr.File {
			if f.Name == name {
				rc, err := f.Open()
				if err != nil {
					return nil, err
				}
				defer rc.Close()
				return io.ReadAll(io.LimitReader(rc, 4<<20))
			}
		}
		return nil, os.ErrNotExist
	}
	c, err := read("META-INF/container.xml")
	if err != nil {
		return nil, err
	}
	var cont struct {
		Rootfiles []struct {
			Path string `xml:"full-path,attr"`
		} `xml:"rootfiles>rootfile"`
	}
	if xml.Unmarshal(c, &cont) != nil || len(cont.Rootfiles) == 0 {
		return nil, os.ErrInvalid
	}
	opfPath := cont.Rootfiles[0].Path
	o, err := read(opfPath)
	if err != nil {
		return nil, err
	}
	var opf struct {
		Title    []string `xml:"metadata>title"`
		Creator  []string `xml:"metadata>creator"`
		Manifest []struct {
			ID   string `xml:"id,attr"`
			Href string `xml:"href,attr"`
			Type string `xml:"media-type,attr"`
		} `xml:"manifest>item"`
		Spine []struct {
			IDRef string `xml:"idref,attr"`
		} `xml:"spine>itemref"`
	}
	if err := xml.Unmarshal(o, &opf); err != nil {
		return nil, err
	}
	base := path.Dir(opfPath)
	href := map[string]string{}
	for _, m := range opf.Manifest {
		h := m.Href
		if j := strings.IndexAny(h, "#?"); j >= 0 {
			h = h[:j]
		}
		if base != "." {
			h = path.Join(base, h)
		}
		href[m.ID] = path.Clean(h)
	}
	spine := []string{}
	for _, s := range opf.Spine {
		if h, ok := href[s.IDRef]; ok {
			spine = append(spine, h)
		}
	}
	if len(spine) == 0 {
		return nil, os.ErrInvalid
	}
	t, a := "", ""
	if len(opf.Title) > 0 {
		t = strings.TrimSpace(opf.Title[0])
	}
	if len(opf.Creator) > 0 {
		a = strings.TrimSpace(opf.Creator[0])
	}
	return map[string]any{"title": t, "author": a, "spine": spine}, nil
}

// ---------- Çevrimdışı Vikipedi: kiwix-serve ayrı bir portta (aynı kaynakta betik çalışmasın diye) ----------

const kiwixPort = 8090

var (
	kiwixMu   sync.Mutex
	kiwixCmd  *exec.Cmd
	kiwixZims []string
	kiwixExe  string
	kiwixErr  string
)

func kiwixDir() string {
	for _, n := range []string{"Vikipedi", "Wikipedia", "Kiwix"} {
		if isDir(filepath.Join(baseDir, n)) {
			return filepath.Join(baseDir, n)
		}
	}
	return ""
}

// kiwixScan: klasördeki .zim dosyalarını ve kiwix-serve.exe'yi bulur.
func kiwixScan() {
	kiwixZims, kiwixExe = nil, ""
	dir := kiwixDir()
	if dir == "" {
		return
	}
	filepath.Walk(dir, func(p string, fi os.FileInfo, err error) error {
		if err != nil || fi.IsDir() {
			return nil
		}
		n := strings.ToLower(fi.Name())
		if strings.HasSuffix(n, ".zim") {
			kiwixZims = append(kiwixZims, p)
		}
		if n == "kiwix-serve.exe" || n == "kiwix-serve" {
			kiwixExe = p
		}
		return nil
	})
	sort.Strings(kiwixZims)
}

func kiwixUp() bool {
	c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(kiwixPort), 300*time.Millisecond)
	if err == nil {
		c.Close()
		return true
	}
	return false
}

// kiwixStart: varsa kiwix-serve'ü başlatır (zaten çalışıyorsa dokunmaz).
func kiwixStart() {
	kiwixMu.Lock()
	defer kiwixMu.Unlock()
	kiwixScan()
	kiwixErr = ""
	if kiwixExe == "" || len(kiwixZims) == 0 || kiwixUp() {
		return
	}
	args := append([]string{"--port=" + strconv.Itoa(kiwixPort)}, kiwixZims...)
	cmd := exec.Command(kiwixExe, args...)
	noWindow(cmd)
	if err := cmd.Start(); err != nil {
		kiwixErr = err.Error()
		log.Printf("Vikipedi (kiwix-serve) başlatılamadı: %v", err)
		return
	}
	kiwixCmd = cmd
	log.Printf("Çevrimdışı Vikipedi hazır: port %d (%d ZIM dosyası)", kiwixPort, len(kiwixZims))
	go func() {
		cmd.Wait()
		kiwixMu.Lock()
		if kiwixCmd == cmd {
			kiwixCmd = nil
		}
		kiwixMu.Unlock()
	}()
}

func kiwixStop() {
	kiwixMu.Lock()
	defer kiwixMu.Unlock()
	if kiwixCmd != nil && kiwixCmd.Process != nil {
		kiwixCmd.Process.Kill()
		kiwixCmd = nil
	}
}

func handleKiwix(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	if r.Method == http.MethodPost {
		if !isLocalReq(r) {
			http.Error(w, "Bu işlem yalnızca laptoptan yapılabilir", 403)
			return
		}
		kiwixStart()
		time.Sleep(1500 * time.Millisecond)
	}
	kiwixMu.Lock()
	zims := []string{}
	for _, z := range kiwixZims {
		zims = append(zims, filepath.Base(z))
	}
	out := map[string]any{"dir": kiwixDir() != "", "exe": kiwixExe != "", "zims": zims, "up": kiwixUp(), "port": kiwixPort, "err": kiwixErr}
	kiwixMu.Unlock()
	writeJSON(w, out)
}
