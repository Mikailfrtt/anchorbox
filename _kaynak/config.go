package main

import (
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Source: başka bir klasörü (ör. SSD) portalın bir bölümüne bağlar.
type Source struct {
	ID      string `json:"id"`
	Path    string `json:"path"`
	Section string `json:"section"`
	Label   string `json:"label"`
}

type Settings struct {
	// Şifreler diskte PBKDF2 özetiyle tutulur. PIN / DocsPIN yalnızca eski sürümlerden
	// kalan düz metin içindir; açılışta özete çevrilip silinir.
	PIN         string   `json:"pin,omitempty"`
	DocsPIN     string   `json:"docs_pin,omitempty"`
	PINHash     string   `json:"pin_hash,omitempty"` // genel şifre özeti ("" = kapalı)
	PINSalt     string   `json:"pin_salt,omitempty"`
	DocsPINHash string   `json:"docs_pin_hash,omitempty"` // Belgeler + Araçlar şifresi özeti
	DocsPINSalt string   `json:"docs_pin_salt,omitempty"`
	UploadsOn   bool     `json:"uploads_on"`    // telefonlardan yükleme
	UploadMaxMB int      `json:"upload_max_mb"` // tek dosya üst sınırı
	MinFreeGB   int      `json:"min_free_gb"`   // bunun altına düşerse yükleme durur
	KeepAwake   bool     `json:"keep_awake"`    // portal açıkken uykuyu engelle
	BoardOn     bool     `json:"board_on"`      // gemi panosu
	Sources     []Source `json:"sources"`
	Secret      string   `json:"secret"`
}

var (
	setMu    sync.RWMutex
	saveMu   sync.Mutex
	settings Settings
	dataDir  string
)

func defaultSettings() Settings {
	return Settings{UploadsOn: true, UploadMaxMB: 8192, MinFreeGB: 5, KeepAwake: true, BoardOn: true}
}

func settingsPath() string { return filepath.Join(baseDir, "ayarlar.json") }

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// ---------- Şifre özeti ----------

const pinIter = 120000

func derivePIN(pin string, salt []byte) string {
	k, err := pbkdf2.Key(sha256.New, pin, salt, pinIter, 32)
	if err != nil {
		return ""
	}
	return hex.EncodeToString(k)
}

// hashPIN: yeni tuzla şifre özeti üretir.
func hashPIN(pin string) (hash, salt string) {
	sb := make([]byte, 16)
	rand.Read(sb)
	return derivePIN(pin, sb), hex.EncodeToString(sb)
}

// checkPIN: girilen şifre kayıtlı özetle eşleşiyor mu?
func checkPIN(pin, hash, salt string) bool {
	if hash == "" {
		return false
	}
	sb, err := hex.DecodeString(salt)
	if err != nil {
		return false
	}
	got := derivePIN(pin, sb)
	return got != "" && subtle.ConstantTimeCompare([]byte(got), []byte(hash)) == 1
}

// setPIN: kind "g" (genel) ya da "d" (belgeler). pin boşsa şifre kapatılır.
func setPIN(s *Settings, kind, pin string) {
	var h, sl string
	if pin != "" {
		h, sl = hashPIN(pin)
	}
	if kind == "g" {
		s.PIN, s.PINHash, s.PINSalt = "", h, sl
	} else {
		s.DocsPIN, s.DocsPINHash, s.DocsPINSalt = "", h, sl
	}
}

// ---------- Ayar dosyası ----------

func readSettingsFile() Settings {
	for _, p := range []string{settingsPath(), settingsPath() + ".bak"} {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		s := defaultSettings()
		if err := json.Unmarshal(b, &s); err != nil {
			log.Printf("%s okunamadı: %v", filepath.Base(p), err)
			continue
		}
		if filepath.Base(p) != "ayarlar.json" {
			log.Printf("ayarlar.json bozuk ya da yok, yedekten (%s) okundu", filepath.Base(p))
		}
		return s
	}
	return defaultSettings()
}

func loadSettings() {
	s := readSettingsFile()
	if s.Secret == "" {
		s.Secret = randHex(16)
	}
	if s.UploadMaxMB <= 0 {
		s.UploadMaxMB = 8192
	}
	// Eski sürümden düz metin şifre kaldıysa özete çevir
	if s.PIN != "" {
		setPIN(&s, "g", s.PIN)
		log.Printf("Portal şifresi güvenli özete çevrildi")
	}
	if s.DocsPIN != "" {
		setPIN(&s, "d", s.DocsPIN)
		log.Printf("Belgeler şifresi güvenli özete çevrildi")
	}
	// Sürücü kökünden gelen "\ (E:)" gibi bozuk etiketleri düzelt
	for i := range s.Sources {
		if strings.HasPrefix(s.Sources[i].Label, `\ (`) || s.Sources[i].Label == `\` {
			if vol := filepath.VolumeName(s.Sources[i].Path); vol != "" {
				s.Sources[i].Label = "Sürücü " + vol
			}
		}
	}
	setMu.Lock()
	settings = s
	setMu.Unlock()
	saveSettings()
}

func saveSettings() error {
	saveMu.Lock()
	defer saveMu.Unlock()
	setMu.RLock()
	b, _ := json.MarshalIndent(settings, "", "  ")
	setMu.RUnlock()
	tmp := settingsPath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, settingsPath()); err != nil {
		return err
	}
	// Yedek kopya: dosya bozulursa ya da silinirse açılışta buradan okunur
	_ = os.WriteFile(settingsPath()+".bak", b, 0o600)
	return nil
}

func getSettings() Settings {
	setMu.RLock()
	defer setMu.RUnlock()
	s := settings
	s.Sources = append([]Source(nil), settings.Sources...)
	return s
}

func updateSettings(fn func(s *Settings)) error {
	setMu.Lock()
	fn(&settings)
	setMu.Unlock()
	invalidate()
	return saveSettings()
}

func findSource(id string) *Source {
	for _, s := range getSettings().Sources {
		if s.ID == id {
			sc := s
			return &sc
		}
	}
	return nil
}

// ---------- Erişim ----------

func isLocalReq(r *http.Request) bool {
	ip := net.ParseIP(clientIP(r))
	return ip != nil && ip.IsLoopback()
}

// authToken: çerez değeri. Şifre özetine bağlıdır; şifre değişince eski çerezler geçersiz olur.
func authToken(kind string) string {
	s := getSettings()
	h := s.PINHash
	if kind == "d" {
		h = s.DocsPINHash
	}
	m := hmac.New(sha256.New, []byte(s.Secret))
	m.Write([]byte(kind + ":" + h))
	return hex.EncodeToString(m.Sum(nil))[:32]
}

type access struct {
	Local    bool `json:"local"`
	General  bool `json:"general"`
	Docs     bool `json:"docs"`
	NeedPin  bool `json:"need_pin"`
	NeedDocs bool `json:"need_docs"`
}

func cookieIs(r *http.Request, name, val string) bool {
	c, err := r.Cookie(name)
	return err == nil && hmac.Equal([]byte(c.Value), []byte(val))
}

func accessOf(r *http.Request) access {
	s := getSettings()
	a := access{Local: isLocalReq(r), NeedPin: s.PINHash != "", NeedDocs: s.DocsPINHash != ""}
	if a.Local {
		a.General, a.Docs = true, true
		return a
	}
	a.General = !a.NeedPin || cookieIs(r, "gp_g", authToken("g"))
	a.Docs = a.General && (!a.NeedDocs || cookieIs(r, "gp_d", authToken("d")))
	return a
}

func docsSection(sec string) bool { return sec == dirDocs || sec == dirTools }

func canRead(a access, section string) bool {
	if !a.General {
		return false
	}
	if docsSection(section) {
		return a.Docs
	}
	return true
}

var (
	loginMu    sync.Mutex
	loginFails = map[string][]time.Time{}
)

// pruneLoginFails: son dakikada denemesi olmayan IP kayıtlarını siler (loginMu tutulurken çağır).
func pruneLoginFails() {
	for ip, ts := range loginFails {
		keep := false
		for _, t := range ts {
			if time.Since(t) < time.Minute {
				keep = true
				break
			}
		}
		if !keep {
			delete(loginFails, ip)
		}
	}
}

func handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST gerekli", 405)
		return
	}
	var req struct{ Kind, Pin string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	ip := clientIP(r)
	loginMu.Lock()
	if len(loginFails) > 500 {
		pruneLoginFails()
	}
	var recent []time.Time
	for _, t := range loginFails[ip] {
		if time.Since(t) < time.Minute {
			recent = append(recent, t)
		}
	}
	if len(recent) == 0 {
		delete(loginFails, ip)
	} else {
		loginFails[ip] = recent
	}
	if len(recent) >= 5 {
		loginMu.Unlock()
		http.Error(w, "Çok fazla yanlış deneme. 1 dakika bekle.", 429)
		return
	}
	loginMu.Unlock()

	s := getSettings()
	var hash, salt, name string
	switch req.Kind {
	case "g":
		hash, salt, name = s.PINHash, s.PINSalt, "gp_g"
	case "d":
		hash, salt, name = s.DocsPINHash, s.DocsPINSalt, "gp_d"
	default:
		http.Error(w, "geçersiz istek", 400)
		return
	}
	pin := strings.TrimSpace(req.Pin)
	if hash == "" || !checkPIN(pin, hash, salt) {
		loginMu.Lock()
		loginFails[ip] = append(loginFails[ip], time.Now())
		loginMu.Unlock()
		log.Printf("Yanlış şifre denemesi (%s): %s", req.Kind, ip)
		http.Error(w, "Şifre yanlış", 403)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: name, Value: authToken(req.Kind), Path: "/",
		MaxAge: 365 * 24 * 3600, HttpOnly: true, SameSite: http.SameSiteLaxMode})
	writeJSON(w, map[string]any{"ok": true})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}
