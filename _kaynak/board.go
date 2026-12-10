package main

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

type Post struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Text   string `json:"text"`
	Time   int64  `json:"time"`
	Pinned bool   `json:"pinned"`
	Laptop bool   `json:"laptop"`
}

var (
	boardMu  sync.Mutex
	posts    []Post
	lastPost = map[string]time.Time{}
	lastID   int64
)

func boardPath() string { return filepath.Join(dataDir, "pano.json") }

func loadBoard() {
	b, err := os.ReadFile(boardPath())
	if err != nil {
		return
	}
	boardMu.Lock()
	json.Unmarshal(b, &posts)
	for _, p := range posts {
		if p.ID > lastID {
			lastID = p.ID
		}
	}
	boardMu.Unlock()
}

func saveBoardLocked() {
	b, _ := json.Marshal(posts)
	tmp := boardPath() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, boardPath())
	}
}

func sortedPosts() []Post {
	out := append([]Post(nil), posts...)
	sort.Slice(out, func(i, j int) bool {
		if out[i].Pinned != out[j].Pinned {
			return out[i].Pinned
		}
		return out[i].ID > out[j].ID
	})
	if len(out) > 300 {
		out = out[:300]
	}
	return out
}

func handleBoard(w http.ResponseWriter, r *http.Request) {
	a := accessOf(r)
	s := getSettings()
	if !a.General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	if !s.BoardOn && !a.Local {
		http.Error(w, "Pano kapalı", 403)
		return
	}
	switch r.Method {
	case http.MethodGet:
		boardMu.Lock()
		out := sortedPosts()
		boardMu.Unlock()
		writeJSON(w, map[string]any{"posts": out})
	case http.MethodPost:
		var req struct{ Name, Text string }
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&req); err != nil {
			http.Error(w, "geçersiz istek", 400)
			return
		}
		text := strings.TrimSpace(req.Text)
		name := strings.TrimSpace(req.Name)
		if text == "" {
			http.Error(w, "Mesaj boş", 400)
			return
		}
		if utf8.RuneCountInString(text) > 1000 {
			http.Error(w, "Mesaj çok uzun (en fazla 1000 karakter)", 400)
			return
		}
		if name == "" {
			name = "Anonim"
		}
		if utf8.RuneCountInString(name) > 40 {
			name = string([]rune(name)[:40])
		}
		ip := clientIP(r)
		boardMu.Lock()
		if !a.Local && time.Since(lastPost[ip]) < 5*time.Second {
			boardMu.Unlock()
			http.Error(w, "Biraz yavaş: 5 saniyede bir mesaj", 429)
			return
		}
		if len(lastPost) > 500 { // eski IP kayıtlarını temizle
			for k, t := range lastPost {
				if time.Since(t) > time.Minute {
					delete(lastPost, k)
				}
			}
		}
		lastPost[ip] = time.Now()
		id := time.Now().UnixMilli()
		if id <= lastID {
			id = lastID + 1
		}
		lastID = id
		posts = append(posts, Post{ID: id, Name: name, Text: text, Time: time.Now().Unix(), Laptop: a.Local})
		// En fazla 1000 mesaj tut (sabitlenenler kalır)
		if len(posts) > 1000 {
			sort.Slice(posts, func(i, j int) bool { return posts[i].ID < posts[j].ID })
			var keep []Post
			drop := len(posts) - 1000
			for _, p := range posts {
				if drop > 0 && !p.Pinned {
					drop--
					continue
				}
				keep = append(keep, p)
			}
			posts = keep
		}
		saveBoardLocked()
		out := sortedPosts()
		boardMu.Unlock()
		// Yanıt kilit DIŞINDA yazılır: yavaş bir telefon panoyu bekletmez
		writeJSON(w, map[string]any{"posts": out})
	default:
		http.Error(w, "desteklenmiyor", 405)
	}
}

func handleBoardAdmin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action string
		ID     int64
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	boardMu.Lock()
	switch req.Action {
	case "delete":
		var keep []Post
		for _, p := range posts {
			if p.ID != req.ID {
				keep = append(keep, p)
			}
		}
		posts = keep
	case "pin", "unpin":
		for i := range posts {
			if posts[i].ID == req.ID {
				posts[i].Pinned = req.Action == "pin"
			}
		}
	case "clear":
		var keep []Post
		for _, p := range posts {
			if p.Pinned {
				keep = append(keep, p)
			}
		}
		posts = keep
	default:
		boardMu.Unlock()
		http.Error(w, "geçersiz işlem", 400)
		return
	}
	saveBoardLocked()
	out := sortedPosts()
	boardMu.Unlock()
	writeJSON(w, map[string]any{"posts": out})
}
