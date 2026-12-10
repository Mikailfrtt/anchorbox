package main

// İzleme senkronu: aynı "profil" adını kullanan cihazlar (telefon, tablet, laptop) filmde/dizide kaldıkları
// yeri paylaşır. Kayıt _veri/izleme.json'da; her öğede en yeni zaman damgası kazanır.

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

type izItem struct {
	T    float64 `json:"t"`
	D    float64 `json:"d"`
	Done bool    `json:"done,omitempty"`
	TS   int64   `json:"ts"`
}

var (
	izMu    sync.Mutex
	izData  = map[string]map[string]izItem{} // profil → dosya yolu → kayıt
	izTimer *time.Timer
)

func izPath() string { return filepath.Join(dataDir, "izleme.json") }

func loadIzleme() {
	b, err := os.ReadFile(izPath())
	if err != nil {
		return
	}
	izMu.Lock()
	json.Unmarshal(b, &izData)
	if izData == nil {
		izData = map[string]map[string]izItem{}
	}
	izMu.Unlock()
}

// izSaveLocked: yazmalar 3 sn'de bire toplanır (her saniye ilerleme kaydı diske yazılmasın).
func izSaveLocked() {
	if izTimer != nil {
		return
	}
	izTimer = time.AfterFunc(3*time.Second, func() {
		izMu.Lock()
		izTimer = nil
		b, _ := json.Marshal(izData)
		izMu.Unlock()
		tmp := izPath() + ".tmp"
		if os.WriteFile(tmp, b, 0o644) == nil {
			os.Rename(tmp, izPath())
		}
	})
}

func izProfile(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" || utf8.RuneCountInString(s) > 32 || strings.ContainsAny(s, "\x00\r\n") {
		return ""
	}
	return s
}

func handleIzleme(w http.ResponseWriter, r *http.Request) {
	if !accessOf(r).General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return
	}
	var req struct {
		P     string            `json:"p"`
		Items map[string]izItem `json:"items"`
	}
	if r.Method == http.MethodPost {
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req) != nil {
			http.Error(w, "geçersiz istek", 400)
			return
		}
	} else {
		req.P = r.URL.Query().Get("p")
	}
	p := izProfile(req.P)
	if p == "" {
		http.Error(w, "geçersiz profil adı", 400)
		return
	}
	izMu.Lock()
	defer izMu.Unlock()
	m := izData[p]
	if len(req.Items) > 0 {
		if m == nil {
			if len(izData) >= 100 {
				http.Error(w, "Çok fazla profil", http.StatusTooManyRequests)
				return
			}
			m = map[string]izItem{}
			izData[p] = m
		}
		now := time.Now().UnixMilli()
		for k, it := range req.Items {
			if k == "" || len(k) > 1024 || it.TS <= 0 || it.TS > now+24*3600*1000 {
				continue
			}
			if old, ok := m[k]; !ok || it.TS > old.TS {
				m[k] = it
			}
		}
		if len(m) > 3000 { // en eski kayıtlar düşer
			keys := make([]string, 0, len(m))
			for k := range m {
				keys = append(keys, k)
			}
			sort.Slice(keys, func(i, j int) bool { return m[keys[i]].TS < m[keys[j]].TS })
			for _, k := range keys[:len(m)-3000] {
				delete(m, k)
			}
		}
		izSaveLocked()
	}
	if m == nil {
		m = map[string]izItem{}
	}
	writeJSON(w, map[string]any{"items": m})
}
