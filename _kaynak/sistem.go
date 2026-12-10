package main

// Laptop ayarları (yalnızca laptoptan): USB'ye yedekleme, Windows açılınca portalı başlatma ve kapak kapanınca
// (fişe takılıyken) uyumama. Windows ayarları kullanıcının Ayarlar sayfasındaki düğmesiyle değişir.

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

// L: laptop tarafındaki (tepsi, ileti kutusu) yazılar kurulum diline göre.
func L(tr, en string) string {
	if langTR {
		return tr
	}
	return en
}

func sysCmd(name string, args ...string) (string, error) {
	c := exec.Command(name, args...)
	noWindow(c)
	b, err := c.CombinedOutput()
	return string(b), err
}

// autostartCmd: Windows açılışında çalışacak komut (pencere açmadan, çapa simgesinde başlar).
func autostartCmd() string {
	exe, _ := os.Executable()
	cmd := fmt.Sprintf(`"%s" -no-browser`, exe)
	if !strings.EqualFold(filepath.Dir(exe), baseDir) {
		cmd += fmt.Sprintf(` -dir "%s"`, baseDir)
	}
	return cmd
}

func autostartOn() bool {
	if runtime.GOOS != "windows" {
		return false
	}
	out, err := sysCmd("reg", "query", runKey, "/v", "Anchorbox")
	return err == nil && strings.Contains(out, "Anchorbox")
}

func setAutostart(on bool) error {
	if runtime.GOOS != "windows" {
		return errors.New("yalnızca Windows'ta")
	}
	var err error
	if on {
		_, err = sysCmd("reg", "add", runKey, "/v", "Anchorbox", "/t", "REG_SZ", "/d", autostartCmd(), "/f")
	} else if autostartOn() {
		_, err = sysCmd("reg", "delete", runKey, "/v", "Anchorbox", "/f")
	}
	sysCmd("reg", "delete", runKey, "/v", "GemiPortali", "/f") // eski adla kalan kayıt
	return err
}

var hexIdx = regexp.MustCompile(`0x([0-9a-fA-F]{8})\s*$`)

// lidAction: fişe takılıyken kapak kapanınca ne olur (0 hiçbir şey, 1 uyku, 2 hazırda beklet, 3 kapat; -1 bilinmiyor).
// powercfg çıktısı Windows diline göre değişir; son iki onaltılık satır sırayla AC ve pil değeridir.
func lidAction() int {
	if runtime.GOOS != "windows" {
		return -1
	}
	// LIDACTION bazı laptoplarda "gizli" ayardır: /q göstermez, /qh gösterir
	out, err := sysCmd("powercfg", "/qh", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION")
	if err != nil || !hexIdx.MatchString(strings.TrimSpace(out)) {
		out, err = sysCmd("powercfg", "/q", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION")
	}
	if err != nil {
		return -1
	}
	var vals []int64
	for _, ln := range strings.Split(out, "\n") {
		if m := hexIdx.FindStringSubmatch(strings.TrimSpace(ln)); m != nil {
			v, _ := strconv.ParseInt(m[1], 16, 64)
			vals = append(vals, v)
		}
	}
	if len(vals) < 2 {
		return -1
	}
	return int(vals[len(vals)-2])
}

func setLidStay(stay bool) error {
	v := "1" // uyku (Windows varsayılanı)
	if stay {
		v = "0"
	}
	if _, err := sysCmd("powercfg", "/setacvalueindex", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", v); err != nil {
		return errors.New("güç ayarı değiştirilemedi")
	}
	_, err := sysCmd("powercfg", "/setactive", "SCHEME_CURRENT")
	return err
}

// handleSystem (laptop): GET durum; POST {autostart} ya da {lid_stay}.
func handleSystem(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var req struct {
			Autostart *bool `json:"autostart"`
			LidStay   *bool `json:"lid_stay"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&req) != nil {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		var err error
		if req.Autostart != nil {
			err = setAutostart(*req.Autostart)
			log.Printf("Windows açılışında başlatma: %v", *req.Autostart)
		}
		if req.LidStay != nil && err == nil {
			err = setLidStay(*req.LidStay)
			log.Printf("Kapak kapanınca uyumasın (fişte): %v", *req.LidStay)
		}
		if err != nil {
			http.Error(w, "Ayar değiştirilemedi: "+err.Error(), 500)
			return
		}
	}
	writeJSON(w, map[string]any{"windows": runtime.GOOS == "windows", "autostart": autostartOn(), "lid": lidAction()})
}

// ---------- Yedekleme ----------

type bkDrive struct {
	Path  string `json:"path"`
	Kind  string `json:"kind"` // usb | disk
	Free  uint64 `json:"free"`
	Total uint64 `json:"total"`
}

func backupDrives() []bkDrive {
	var out []bkDrive
	for _, d := range listDrives() {
		free, total, ok := diskFree(d)
		if !ok || total == 0 {
			continue
		}
		k := "disk"
		if driveRemovable(d) {
			k = "usb"
		}
		out = append(out, bkDrive{d, k, free, total})
	}
	return out
}

// backupItems: yedeğe girenler (kaynak → yedekteki ad). Filmler/fotoğraflar gibi içerik girmez; o diskler zaten ayrı.
func backupItems() [][2]string {
	items := [][2]string{
		{filepath.Join(baseDir, "ayarlar.json"), "ayarlar.json"},
		{filepath.Join(dataDir, "pano.json"), "_veri/pano.json"},
		{filepath.Join(dataDir, "izleme.json"), "_veri/izleme.json"},
		{filepath.Join(dataDir, "aktar.json"), "_veri/aktar.json"},
		{filepath.Join(baseDir, akInbox, "Mesajlar.txt"), "Gelen Dosyalar/Mesajlar.txt"},
		{filepath.Join(baseDir, "NASIL KULLANILIR.txt"), "NASIL KULLANILIR.txt"},
	}
	if home, err := os.UserHomeDir(); err == nil { // Android uygulamasının imza anahtarı (kaybolursa uygulama güncellenemez)
		sdk := filepath.Join(home, "android-sdk")
		for _, k := range []string{"anchorbox.keystore", "anchorbox.keystore.sifre", "gemiportali.keystore", "gemiportali.keystore.sifre"} {
			items = append(items, [2]string{filepath.Join(sdk, k), "android_imza/" + k})
		}
	}
	return items
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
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

const bkReadme = `ANCHORBOX YEDEĞİ / BACKUP
===================
Bu klasör portalın ayarlarını ve kayıtlarını içerir (filmler, fotoğraflar gibi içerik dosyaları DEĞİL).

GERİ YÜKLEME (yeni laptop ya da yeniden kurulum):
  1. Portalı kapat (saat yanındaki çapa simgesi → sağ tık → Portalı kapat).
  2. ayarlar.json'u portal klasörüne, _veri klasöründekileri portal klasöründeki _veri'ye kopyala.
  3. android_imza klasöründeki iki dosyayı C:\Users\<kullanıcı>\android-sdk\ içine kopyala
     (Android uygulamasını güncelleyebilmek için gerekir; KAYBETME).
  4. Portalı yeniden aç.
`

// handleBackup (laptop): GET → sürücüler ve yedeğe girecekler; POST {drive} → <sürücü>\Anchorbox_Yedek\<tarih> klasörüne kopyalar.
func handleBackup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		var have []string
		for _, it := range backupItems() {
			if _, err := os.Stat(it[0]); err == nil {
				have = append(have, it[1])
			}
		}
		writeJSON(w, map[string]any{"drives": backupDrives(), "items": have})
		return
	}
	var req struct {
		Drive string `json:"drive"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&req) != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	ok := false
	for _, d := range backupDrives() {
		if d.Path == req.Drive {
			ok = true
		}
	}
	if !ok {
		http.Error(w, "Sürücü bulunamadı (USB takılı mı?)", http.StatusNotFound)
		return
	}
	dst := filepath.Join(req.Drive, L("Anchorbox_Yedek", "Anchorbox_Backup"), time.Now().Format("2006-01-02_15.04"))
	var done []string
	for _, it := range backupItems() {
		if _, err := os.Stat(it[0]); err != nil {
			continue
		}
		if err := copyFile(it[0], filepath.Join(dst, filepath.FromSlash(it[1]))); err != nil {
			http.Error(w, "Yedeklenemedi ("+it[1]+"): "+err.Error(), 500)
			return
		}
		done = append(done, it[1])
	}
	os.WriteFile(filepath.Join(dst, "GERI YUKLEME.txt"), []byte(strings.ReplaceAll(bkReadme, "\n", "\r\n")), 0o644)
	log.Printf("Yedek alındı: %s (%d dosya)", dst, len(done))
	writeJSON(w, map[string]any{"path": dst, "files": done})
}
