package main

// Aktar ayarları (_veri/aktar.json): LocalSend uyumu açık/kapalı ve laptopun güvendiği cihazlar
// (bu cihazlardan gelen dosyalar sorulmadan Gelen Dosyalar'a kaydedilir). ayarlar.json'a dokunulmaz.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

type akTrust struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type akSettings struct {
	LSOff   bool      `json:"ls_off"`
	Trusted []akTrust `json:"trusted"`
	Blocked []akTrust `json:"blocked"`
}

var (
	akSetMu sync.Mutex
	akSet   akSettings
)

func akSettingsPath() string { return filepath.Join(dataDir, "aktar.json") }

func loadAkSettings() {
	b, err := os.ReadFile(akSettingsPath())
	if err != nil {
		return
	}
	akSetMu.Lock()
	json.Unmarshal(b, &akSet)
	akSetMu.Unlock()
}

func akGetSettings() akSettings {
	akSetMu.Lock()
	defer akSetMu.Unlock()
	s := akSet
	s.Trusted = append([]akTrust{}, akSet.Trusted...)
	s.Blocked = append([]akTrust{}, akSet.Blocked...)
	return s
}

// saveAkSettings: akSetMu tutulurken çağrılır; önce geçici dosyaya yazılır (yarım dosya kalmasın).
func saveAkSettings() {
	b, _ := json.MarshalIndent(akSet, "", "  ")
	tmp := akSettingsPath() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, akSettingsPath())
	}
}

func akTrusted(id string) bool {
	akSetMu.Lock()
	defer akSetMu.Unlock()
	for _, t := range akSet.Trusted {
		if t.ID == id {
			return true
		}
	}
	return false
}

func akTrustAdd(id, name string) {
	if id == "" || id == laptopID {
		return
	}
	akSetMu.Lock()
	defer akSetMu.Unlock()
	for i, t := range akSet.Trusted {
		if t.ID == id {
			akSet.Trusted[i].Name = name
			saveAkSettings()
			return
		}
	}
	if len(akSet.Trusted) >= 100 {
		akSet.Trusted = akSet.Trusted[1:]
	}
	akSet.Trusted = append(akSet.Trusted, akTrust{ID: id, Name: akCleanName(name)})
	saveAkSettings()
}

func akBlocked(id string) bool {
	akSetMu.Lock()
	defer akSetMu.Unlock()
	for _, t := range akSet.Blocked {
		if t.ID == id {
			return true
		}
	}
	return false
}

// akBlockAdd: laptop bu cihazdan gelenleri artık görmez (güvenilenlerden de çıkar).
func akBlockAdd(id, name string) {
	if id == "" || id == laptopID || akBlocked(id) {
		return
	}
	akSetMu.Lock()
	defer akSetMu.Unlock()
	out := akSet.Trusted[:0]
	for _, t := range akSet.Trusted {
		if t.ID != id {
			out = append(out, t)
		}
	}
	akSet.Trusted = out
	akSet.Blocked = append(akSet.Blocked, akTrust{ID: id, Name: akCleanName(name)})
	saveAkSettings()
}

func akDel(list []akTrust, id string) []akTrust {
	out := list[:0]
	for _, t := range list {
		if t.ID != id {
			out = append(out, t)
		}
	}
	return out
}

// handleAkSettings (yalnızca laptop): GET ayarları verir; POST {ls_off, trust_del} değiştirir.
func handleAkSettings(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var req struct {
			LSOff    *bool  `json:"ls_off"`
			TrustDel string `json:"trust_del"`
			BlockDel string `json:"block_del"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req) != nil {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		if req.TrustDel != "" || req.BlockDel != "" {
			akSetMu.Lock()
			akSet.Trusted = akDel(akSet.Trusted, req.TrustDel)
			akSet.Blocked = akDel(akSet.Blocked, req.BlockDel)
			saveAkSettings()
			akSetMu.Unlock()
		}
		if req.LSOff != nil {
			akSetMu.Lock()
			akSet.LSOff = *req.LSOff
			saveAkSettings()
			akSetMu.Unlock()
			if *req.LSOff {
				lsStop()
			} else {
				lsStart()
			}
		}
	}
	s := akGetSettings()
	writeJSON(w, map[string]any{"ls_off": s.LSOff, "trusted": s.Trusted, "blocked": s.Blocked, "ls": lsStatus()})
}
