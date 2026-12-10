package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

type sourceView struct {
	Source
	Online bool `json:"online"`
}

func adminSettingsView() map[string]any {
	s := getSettings()
	var srcs []sourceView
	for _, x := range s.Sources {
		st, err := os.Stat(x.Path)
		srcs = append(srcs, sourceView{Source: x, Online: err == nil && st.IsDir()})
	}
	free, total, _ := diskFree(baseDir)
	return map[string]any{
		// Şifreler özet olarak saklanır, geri okunamaz: yalnızca "ayarlı mı" bilgisi gider
		"pin_set": s.PINHash != "", "docs_pin_set": s.DocsPINHash != "",
		"uploads_on": s.UploadsOn, "upload_max_mb": s.UploadMaxMB,
		"min_free_gb": s.MinFreeGB, "keep_awake": s.KeepAwake, "board_on": s.BoardOn,
		"sources": srcs, "base_dir": baseDir, "disk_free": free, "disk_total": total,
		"ffmpeg": findBin("ffmpeg") != "", "version": version, "sections": allDirs, "os": runtime.GOOS,
	}
}

func handleAdminSettings(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		writeJSON(w, adminSettingsView())
		return
	}
	// pin / docs_pin: alan yoksa değişmez, "" gönderilirse şifre kapatılır, dolu ise yeni şifre olur
	var req struct {
		PIN         *string `json:"pin"`
		DocsPIN     *string `json:"docs_pin"`
		UploadsOn   *bool   `json:"uploads_on"`
		UploadMaxMB *int    `json:"upload_max_mb"`
		MinFreeGB   *int    `json:"min_free_gb"`
		KeepAwake   *bool   `json:"keep_awake"`
		BoardOn     *bool   `json:"board_on"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	for _, p := range []*string{req.PIN, req.DocsPIN} {
		if p != nil {
			*p = strings.TrimSpace(*p)
			if *p != "" && (len([]rune(*p)) < 6 || len([]rune(*p)) > 20) {
				http.Error(w, "Şifre 6–20 karakter olmalı", 400)
				return
			}
		}
	}
	err := updateSettings(func(s *Settings) {
		if req.PIN != nil {
			setPIN(s, "g", *req.PIN)
		}
		if req.DocsPIN != nil {
			setPIN(s, "d", *req.DocsPIN)
		}
		if req.UploadsOn != nil {
			s.UploadsOn = *req.UploadsOn
		}
		if req.UploadMaxMB != nil && *req.UploadMaxMB >= 10 {
			s.UploadMaxMB = *req.UploadMaxMB
		}
		if req.MinFreeGB != nil && *req.MinFreeGB >= 0 {
			s.MinFreeGB = *req.MinFreeGB
		}
		if req.KeepAwake != nil {
			s.KeepAwake = *req.KeepAwake
		}
		if req.BoardOn != nil {
			s.BoardOn = *req.BoardOn
		}
	})
	if err != nil {
		http.Error(w, "Ayarlar kaydedilemedi: "+err.Error(), 500)
		return
	}
	if req.PIN != nil {
		log.Printf("Ayar: portal şifresi değiştirildi (%t)", *req.PIN != "")
	}
	if req.DocsPIN != nil {
		log.Printf("Ayar: Belgeler şifresi değiştirildi (%t)", *req.DocsPIN != "")
	}
	setKeepAwake(getSettings().KeepAwake)
	writeJSON(w, adminSettingsView())
}

func handleAdminSources(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action, ID, Path, Section, Label string
		AllowRoot                        bool `json:"allow_root"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	switch req.Action {
	case "add":
		raw := strings.TrimSpace(req.Path)
		if raw == "" || !filepath.IsAbs(raw) {
			http.Error(w, "Geçerli bir klasör yolu gerekli", 400)
			return
		}
		p := filepath.Clean(raw)
		st, err := os.Stat(p)
		if err != nil || !st.IsDir() {
			http.Error(w, "Klasör bulunamadı: "+p, 400)
			return
		}
		ok := false
		for _, d := range allDirs {
			if d == req.Section {
				ok = true
			}
		}
		if !ok {
			http.Error(w, "Geçersiz bölüm", 400)
			return
		}
		sep := string(filepath.Separator)
		if rel, err := filepath.Rel(baseDir, p); err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+sep) {
			http.Error(w, "Bu klasör zaten portal klasörünün içinde", 400)
			return
		}
		// Portal klasörünü İÇEREN bir klasör eklenemez (ayarlar.json ve program dosyaları açılırdı)
		if rel, err := filepath.Rel(p, baseDir); err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+sep) {
			http.Error(w, "Portal klasörünü içeren bir klasör eklenemez. Alt klasörlerden birini seç.", 400)
			return
		}
		// Sürücü kökü: bütün diskin ağdan görünmesi demektir, açık onay iste
		if filepath.Dir(p) == p && !req.AllowRoot {
			http.Error(w, "Sürücü kökü seçtin: diskteki her şey telefonlara açılır. Mümkünse bir alt klasör seç.", http.StatusConflict)
			return
		}
		label := strings.TrimSpace(req.Label)
		if label == "" {
			label = filepath.Base(p)
			vol := filepath.VolumeName(p)
			if label == string(filepath.Separator) || label == "." || label == "" {
				label = "Sürücü " + vol
			} else if vol != "" {
				label += " (" + vol + ")"
			}
		}
		for _, s := range getSettings().Sources {
			if strings.EqualFold(filepath.Clean(s.Path), p) && s.Section == req.Section {
				http.Error(w, "Bu klasör zaten ekli", 400)
				return
			}
		}
		updateSettings(func(s *Settings) {
			s.Sources = append(s.Sources, Source{ID: randHex(3), Path: p, Section: req.Section, Label: label})
		})
		log.Printf("Ek klasör eklendi: %s → %s", p, req.Section)
	case "remove":
		updateSettings(func(s *Settings) {
			var keep []Source
			for _, x := range s.Sources {
				if x.ID != req.ID {
					keep = append(keep, x)
				}
			}
			s.Sources = keep
		})
		log.Printf("Ek klasör kaldırıldı: %s", req.ID)
	default:
		http.Error(w, "geçersiz işlem", 400)
		return
	}
	writeJSON(w, adminSettingsView())
}

type dirEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

func handleAdminBrowse(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimSpace(r.URL.Query().Get("path"))
	if p == "" {
		var out []dirEntry
		for _, d := range listDrives() {
			out = append(out, dirEntry{Name: d, Path: d})
		}
		if home, err := os.UserHomeDir(); err == nil {
			for _, n := range []string{"Desktop", "Videos", "Pictures", "Music", "Documents", "Downloads"} {
				hp := filepath.Join(home, n)
				if st, err := os.Stat(hp); err == nil && st.IsDir() {
					out = append(out, dirEntry{Name: n, Path: hp})
				}
			}
		}
		writeJSON(w, map[string]any{"path": "", "parent": nil, "dirs": out})
		return
	}
	p = filepath.Clean(p)
	ents, err := os.ReadDir(p)
	if err != nil {
		http.Error(w, "Klasör açılamadı", 400)
		return
	}
	var out []dirEntry
	for _, e := range ents {
		n := e.Name()
		if !e.IsDir() || strings.HasPrefix(n, ".") || strings.HasPrefix(n, "$") || skipDirs[strings.ToLower(n)] {
			continue
		}
		out = append(out, dirEntry{Name: n, Path: filepath.Join(p, n)})
	}
	sort.Slice(out, func(i, j int) bool { return natLess(out[i].Name, out[j].Name) })
	parent := filepath.Dir(p)
	var par any = parent
	if parent == p {
		par = ""
	}
	writeJSON(w, map[string]any{"path": p, "parent": par, "dirs": out})
}

func handleAdminDelete(w http.ResponseWriter, r *http.Request) {
	var req struct{ Path string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	// Ek klasörlerdeki (ör. SSD) dosyalar bu uçtan SİLİNEMEZ; yalnızca portal klasöründeki yüklemeler
	if strings.HasPrefix(strings.TrimPrefix(req.Path, "/"), "+") {
		http.Error(w, "Ek klasördeki dosyalar buradan silinemez", 403)
		return
	}
	abs, sec, ok := resolve(req.Path)
	if !ok || (sec != dirUploads && sec != dirPhotos) {
		http.Error(w, "Bu dosya buradan silinemez", 403)
		return
	}
	st, err := os.Stat(abs)
	if err != nil || st.IsDir() {
		http.Error(w, "Dosya bulunamadı", 404)
		return
	}
	if err := os.Remove(abs); err != nil {
		http.Error(w, "Silinemedi: "+err.Error(), 500)
		return
	}
	log.Printf("Silindi: %s", abs)
	invalidate()
	writeJSON(w, map[string]any{"ok": true})
}
