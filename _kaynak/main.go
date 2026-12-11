// Anchorbox — internetsiz yerel ağ medya, belge ve dosya paylaşım portalı (gemiler, şantiyeler, kamplar…).
// Tek dosya: çalıştırıldığı klasördeki Filmler, Diziler, Müzik, Fotoğraflar,
// Kitaplar, Belgeler, Araçlar ve Yüklenenler klasörlerini (ve ayarlardan
// eklenen ek klasörleri) yerel ağda yayınlar. İnternet gerektirmez.
//
// Derleme (siyah konsol penceresi olmadan; portal saat yanındaki çapa simgesinden yönetilir):
//
//	go run ./tools/rsrc -ico app.ico -ver 3.2 -out rsrc_windows_amd64.syso   (exe simgesi + sürüm bilgisi)
//	go build -trimpath -ldflags "-H=windowsgui" -o Anchorbox_yeni.exe .
//	node test/calistir.mjs ../Anchorbox_yeni.exe                            (test paketi)
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

//go:embed web
var webFS embed.FS

const version = "3.2"

// snapFormat: _veri\library.json kaydının biçimi. Sürümden ayrıdır: güncellemeden sonra ilk açılış, eski kayıt
// hâlâ okunabildiği için taramayı beklemeden hızlı açılır. Library yapısı değişirse bu değeri artır.
const snapFormat = "s1"

// procStart: yetim dosya temizliği bu andan SONRA oluşan (yani bu çalışmanın kendi) geçici dosyalarına dokunmaz.
var procStart = time.Now()

var (
	baseDir    string
	listenPort int
)

// Klasör adları (kullanıcının gördüğü)
const ()

// Bölüm klasörleri: kurulumda Türkçe klasörler varsa onlar (Filmler…), İngilizceler varsa onlar (Movies…);
// hiçbiri yoksa Windows dili Türkçeyse Türkçe, değilse İngilizce adlarla oluşturulur (chooseDirs).
var (
	dirFilms, dirSeries, dirMusic, dirPhotos, dirBooks, dirDocs, dirTools, dirUploads string
	dirShared                                                                         string // Fotoğraflar içindeki "Paylaşılanlar"
	allDirs                                                                           []string
	langTR                                                                            = true
)

type dirPair struct {
	key    string
	p      *string
	tr, en string
}

var dirPairs = []dirPair{
	{"films", &dirFilms, "Filmler", "Movies"}, {"series", &dirSeries, "Diziler", "Series"}, {"music", &dirMusic, "Müzik", "Music"},
	{"photos", &dirPhotos, "Fotoğraflar", "Photos"}, {"books", &dirBooks, "Kitaplar", "Books"}, {"docs", &dirDocs, "Belgeler", "Documents"},
	{"tools", &dirTools, "Araçlar", "Tools"}, {"uploads", &dirUploads, "Yüklenenler", "Uploads"},
}

func isDir(p string) bool { st, err := os.Stat(p); return err == nil && st.IsDir() }

func chooseDirs() {
	trN, enN := 0, 0
	for _, d := range dirPairs {
		if isDir(filepath.Join(baseDir, d.tr)) {
			trN++
		}
		if isDir(filepath.Join(baseDir, d.en)) {
			enN++
		}
	}
	langTR = trN > 0 || (enN == 0 && sysLangTR())
	allDirs = allDirs[:0]
	for _, d := range dirPairs {
		switch {
		case isDir(filepath.Join(baseDir, d.tr)):
			*d.p = d.tr
		case isDir(filepath.Join(baseDir, d.en)):
			*d.p = d.en
		case langTR:
			*d.p = d.tr
		default:
			*d.p = d.en
		}
		allDirs = append(allDirs, *d.p)
	}
	pick := func(tr, en string) string {
		if isDir(filepath.Join(baseDir, tr)) || (langTR && !isDir(filepath.Join(baseDir, en))) {
			return tr
		}
		return en
	}
	akInbox = pick("Gelen Dosyalar", "Incoming")
	dirShared = "Shared"
	if langTR {
		dirShared = "Paylaşılanlar"
	}
}

// dirInfo: arayüzdeki "şu klasöre koy" ipuçları gerçek klasör adlarını göstersin.
func dirInfo() map[string]string {
	m := map[string]string{"inbox": akInbox}
	for _, d := range dirPairs {
		m[d.key] = *d.p
	}
	return m
}

var videoExt = setOf(".mp4", ".m4v", ".mkv", ".webm", ".avi", ".mov", ".ts", ".wmv", ".mpg", ".mpeg", ".3gp")
var audioExt = setOf(".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".wav", ".wma")
var subExt = setOf(".srt", ".vtt")
var imgExt = setOf(".jpg", ".jpeg", ".png", ".webp")

var mimeMap = map[string]string{
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mkv": "video/x-matroska", ".webm": "video/webm",
	".avi": "video/x-msvideo", ".mov": "video/quicktime", ".ts": "video/mp2t", ".wmv": "video/x-ms-wmv",
	".mpg": "video/mpeg", ".mpeg": "video/mpeg", ".3gp": "video/3gpp",
	".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac",
	".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".wma": "audio/x-ms-wma",
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
	".pdf": "application/pdf", ".epub": "application/epub+zip", ".mobi": "application/x-mobipocket-ebook",
	".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8", ".json": "application/json", ".txt": "text/plain; charset=utf-8",
	".srt": "text/plain; charset=utf-8", ".vtt": "text/vtt; charset=utf-8", ".webmanifest": "application/manifest+json",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".apk":  "application/vnd.android.package-archive", ".zip": "application/zip",
}

func setOf(xs ...string) map[string]bool {
	m := map[string]bool{}
	for _, x := range xs {
		m[x] = true
	}
	return m
}

// ---------- Veri yapıları ----------

type Sub struct {
	Path  string `json:"path"`
	Label string `json:"label"`
}

type Video struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Year    string `json:"year,omitempty"`
	Poster  string `json:"poster,omitempty"`
	Subs    []Sub  `json:"subs,omitempty"`
	Size    int64  `json:"size"`
	Mtime   int64  `json:"mtime"`
	Ext     string `json:"ext"`
	Season  int    `json:"season,omitempty"`
	Episode int    `json:"episode,omitempty"`
	abs     string
}

type Show struct {
	Name     string  `json:"name"`
	Poster   string  `json:"poster,omitempty"`
	Mtime    int64   `json:"mtime"`
	Episodes []Video `json:"episodes"`
	topDirs  []string
}

type Track struct {
	Path  string `json:"path"`
	Title string `json:"title"`
	Size  int64  `json:"size"`
}

type Album struct {
	Name   string  `json:"name"`
	Cover  string  `json:"cover,omitempty"`
	Mtime  int64   `json:"mtime"`
	Tracks []Track `json:"tracks"`
}

type FileItem struct {
	Path   string `json:"path"`
	Name   string `json:"name"`
	Folder string `json:"folder"`
	Ext    string `json:"ext"`
	Size   int64  `json:"size"`
	Mtime  int64  `json:"mtime"`
}

type Library struct {
	Films      []Video      `json:"films"`
	Series     []Show       `json:"series"`
	Music      []Album      `json:"music"`
	Photos     []PhotoAlbum `json:"photos"`
	Books      []FileItem   `json:"books"`
	Docs       []FileItem   `json:"docs"`
	Tools      []FileItem   `json:"tools"`
	Uploads    []FileItem   `json:"uploads"`
	DocsLocked bool         `json:"docs_locked"`
	Missing    []string     `json:"missing_sources,omitempty"`
	Scanned    int64        `json:"scanned"`
	Refreshing bool         `json:"refreshing,omitempty"` // arkada yeni tarama sürüyor; arayüz biraz sonra tekrar sorabilir
	started    time.Time    // taramanın başladığı an (eşzamanlı istekleri birleştirmek için)
	at         time.Time    // dış kaynaklı bölümlerin en son tam taranma anı (bayatlık bundan hesaplanır)
	gen        int64        // taramanın başladığı andaki libGen; değiştiyse önbellek bayattır
	partial    bool         // hızlı yenileme: dış kaynaklı bölümler eski taramadan alındı
}

// ---------- Kökler (portal klasörü + ek klasörler) ----------

type root struct {
	abs    string // diskteki klasör
	prefix string // URL yolu öneki: "Filmler" ya da "+id"
	label  string // ek klasörlerde görünen ad
}

func sectionRoots(section string) []root {
	rs := []root{{abs: filepath.Join(baseDir, section), prefix: section}}
	for _, s := range getSettings().Sources {
		if s.Section != section {
			continue
		}
		if st, err := os.Stat(s.Path); err == nil && st.IsDir() {
			rs = append(rs, root{abs: s.Path, prefix: "+" + s.ID, label: s.Label})
		}
	}
	return rs
}

func missingSources() []string {
	var out []string
	for _, s := range getSettings().Sources {
		if st, err := os.Stat(s.Path); err != nil || !st.IsDir() {
			out = append(out, s.Label+" ("+s.Path+")")
		}
	}
	return out
}

// ---------- Tarama ----------

type fileEntry struct {
	abs   string
	rel   string
	name  string
	ext   string
	size  int64
	mtime int64
}

var skipDirs = setOf("_orijinaller", "_veri", "$recycle.bin", "system volume information")

// scanSkip: yalnızca taramada atlanır (sürücü kökü eklenirse sistem klasörlerini gezmesin)
var scanSkip = setOf("windows", "program files", "program files (x86)", "programdata", "appdata", "$windows.~bt", "$windows.~ws", "recovery", "node_modules")

// dropShadowed: aynı klasörde aynı adlı MP4 varsa (dönüştürülmüş kopya) orijinal MKV vb. listeden gizlenir;
// "X (web).mp4" varsa "X" gizlenir. Böylece orijinal açıkken taşınamasa da film iki kez görünmez.
func dropShadowed(files []fileEntry) []fileEntry {
	web := map[string]bool{}
	for _, f := range files {
		if f.ext == ".mp4" {
			web[strings.ToLower(stem(f.name))] = true
		}
	}
	if len(web) == 0 {
		return files
	}
	out := make([]fileEntry, 0, len(files))
	for _, f := range files {
		if videoExt[f.ext] {
			st := strings.ToLower(stem(f.name))
			if (f.ext != ".mp4" && web[st]) || web[st+" (web)"] {
				continue
			}
		}
		out = append(out, f)
	}
	return out
}

// collect: bir kökteki tüm dosyaları klasörlerine göre gruplar.
func collect(rt root) (map[string][]fileEntry, []string) {
	byDir := map[string][]fileEntry{}
	var dirs []string
	_ = filepath.WalkDir(rt.abs, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() && p != rt.abs {
				return filepath.SkipDir
			}
			return nil
		}
		name := d.Name()
		low := strings.ToLower(name)
		if p != rt.abs && (strings.HasPrefix(name, ".") || (d.IsDir() && (skipDirs[low] || scanSkip[low]))) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if atomic.LoadInt32(&sweeping) == 1 && isOrphanName(low) {
			noteOrphan(p) // açılıştaki ilk tarama yetim geçici dosyaları da toplar; ayrı bir disk gezisi gerekmez
		}
		if low == "thumbs.db" || low == "desktop.ini" || strings.HasSuffix(low, ".yukleniyor") ||
			strings.Contains(low, ".donusuyor.") || strings.HasPrefix(low, "~$") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		r, err := filepath.Rel(rt.abs, p)
		if err != nil {
			return nil
		}
		dir := filepath.Dir(p)
		if _, ok := byDir[dir]; !ok {
			dirs = append(dirs, dir)
		}
		byDir[dir] = append(byDir[dir], fileEntry{
			abs: p, rel: rt.prefix + "/" + filepath.ToSlash(r), name: name, ext: strings.ToLower(filepath.Ext(name)),
			size: info.Size(), mtime: info.ModTime().Unix(),
		})
		return nil
	})
	return byDir, dirs
}

func stem(name string) string { return strings.TrimSuffix(name, filepath.Ext(name)) }

var yearRe = regexp.MustCompile(`^(.*?)[\s._\-\[(]+((?:19|20)\d{2})(?:[\s._\-\])]|$)`)
var epRe = regexp.MustCompile(`(?i)\bs(\d{1,2})[\s._-]*e(\d{1,3})\b`)
var epRe2 = regexp.MustCompile(`(?i)\b(\d{1,2})x(\d{2,3})\b`)
var epRe3 = regexp.MustCompile(`(?i)(?:bölüm|bolum|episode|ep)[\s._-]*(\d{1,3})`)
var seasonRe = regexp.MustCompile(`(?i)(?:season|sezon|s)[\s._-]*(\d{1,2})`)
var junkRe = regexp.MustCompile(`(?i)[\s._-]*(?:\b(?:480p|720p|1080p|2160p|4k|x264|x265|h264|h265|hevc|web-?dl|webrip|bluray|brrip|hdrip|dvdrip|aac|ac3|dts|türkçe|turkce|dublaj|altyazılı|altyazili)\b).*$`)

func cleanName(s string) string {
	if !strings.Contains(s, " ") {
		s = strings.NewReplacer(".", " ", "_", " ").Replace(s)
	}
	return strings.TrimSpace(strings.Trim(s, " -._[("))
}

func parseTitle(name string) (title, year string) {
	base := stem(name)
	if m := yearRe.FindStringSubmatch(base); m != nil && strings.TrimSpace(m[1]) != "" {
		title, year = m[1], m[2]
	} else {
		title = junkRe.ReplaceAllString(base, "")
	}
	title = cleanName(title)
	if title == "" {
		title = base
	}
	return
}

func findImage(files []fileEntry, names ...string) string {
	for _, want := range names {
		for _, f := range files {
			if imgExt[f.ext] && strings.EqualFold(stem(f.name), want) {
				return f.rel
			}
		}
	}
	return ""
}

func findSubs(files []fileEntry, base string, onlyVideo bool) []Sub {
	var subs []Sub
	lb := strings.ToLower(base)
	for _, f := range files {
		if !subExt[f.ext] {
			continue
		}
		ls := strings.ToLower(stem(f.name))
		if strings.HasPrefix(ls, lb) || onlyVideo {
			label := "Altyazı"
			if strings.HasPrefix(ls, lb) {
				suf := strings.Trim(stem(f.name)[len(base):], " ._-")
				if suf != "" {
					label = strings.ToUpper(suf)
				}
			} else {
				label = stem(f.name)
			}
			subs = append(subs, Sub{Path: f.rel, Label: label})
		}
	}
	sort.Slice(subs, func(i, j int) bool {
		ti := isTurkishLabel(subs[i].Label)
		tj := isTurkishLabel(subs[j].Label)
		if ti != tj {
			return ti
		}
		return natLess(subs[i].Label, subs[j].Label)
	})
	return subs
}

func isTurkishLabel(l string) bool {
	l = strings.ToLower(l)
	return l == "tr" || l == "tur" || strings.Contains(l, "türk") || strings.Contains(l, "turk") || strings.HasPrefix(l, "tr.") || strings.HasSuffix(l, ".tr") || l == "altyazı"
}

func countVideos(files []fileEntry) int {
	n := 0
	for _, f := range files {
		if videoExt[f.ext] {
			n++
		}
	}
	return n
}

func scanFilms() []Video {
	var out []Video
	for _, rt := range sectionRoots(dirFilms) {
		byDir, dirs := collect(rt)
		for _, d := range dirs {
			files := dropShadowed(byDir[d])
			only := countVideos(files) == 1 && d != rt.abs
			for _, f := range files {
				if !videoExt[f.ext] {
					continue
				}
				base := stem(f.name)
				v := Video{Path: f.rel, Size: f.size, Mtime: f.mtime, Ext: strings.TrimPrefix(f.ext, "."), abs: f.abs}
				v.Title, v.Year = parseTitle(f.name)
				if only && (v.Year == "" || v.Title == base) {
					t, y := parseTitle(filepath.Base(d) + ".x")
					if t != "" {
						v.Title = t
					}
					if y != "" {
						v.Year = y
					}
				}
				v.Poster = findImage(files, base, base+"-poster", base+".poster")
				if v.Poster == "" && only {
					v.Poster = findImage(files, "poster", "folder", "cover", "afis", "afiş")
				}
				v.Subs = findSubs(files, base, only)
				out = append(out, v)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return natLess(out[i].Title, out[j].Title) })
	return out
}

func parseEpisode(name, parentDir string) (season, episode int, title string) {
	base := stem(name)
	if m := epRe.FindStringSubmatchIndex(base); m != nil {
		season, _ = strconv.Atoi(base[m[2]:m[3]])
		episode, _ = strconv.Atoi(base[m[4]:m[5]])
		title = cleanName(junkRe.ReplaceAllString(base[m[1]:], ""))
	} else if m := epRe2.FindStringSubmatchIndex(base); m != nil {
		season, _ = strconv.Atoi(base[m[2]:m[3]])
		episode, _ = strconv.Atoi(base[m[4]:m[5]])
		title = cleanName(junkRe.ReplaceAllString(base[m[1]:], ""))
	} else {
		if m := epRe3.FindStringSubmatch(base); m != nil {
			episode, _ = strconv.Atoi(m[1])
		}
		title = cleanName(junkRe.ReplaceAllString(base, ""))
	}
	if season == 0 {
		if m := seasonRe.FindStringSubmatch(filepath.Base(parentDir)); m != nil {
			season, _ = strconv.Atoi(m[1])
		}
	}
	return
}

func scanSeries() []Show {
	shows := map[string]*Show{}
	var order []string
	allFiles := map[string][]fileEntry{}
	for _, rt := range sectionRoots(dirSeries) {
		byDir, dirs := collect(rt)
		for k, v := range byDir {
			byDir[k] = dropShadowed(v)
			allFiles[k] = byDir[k]
		}
		for _, d := range dirs {
			r, _ := filepath.Rel(rt.abs, d)
			if r == "." {
				for _, f := range byDir[d] {
					if !videoExt[f.ext] {
						continue
					}
					name := stem(f.name)
					if m := epRe.FindStringIndex(name); m != nil {
						name = name[:m[0]]
					}
					addEpisode(shows, &order, cleanName(name), f, byDir[d], d, "")
				}
				continue
			}
			showName := strings.Split(filepath.ToSlash(r), "/")[0]
			top := filepath.Join(rt.abs, showName)
			for _, f := range byDir[d] {
				if videoExt[f.ext] {
					addEpisode(shows, &order, showName, f, byDir[d], d, top)
				}
			}
		}
	}
	var out []Show
	for _, name := range order {
		s := shows[name]
		for _, top := range s.topDirs {
			if p := findImage(allFiles[top], "poster", "folder", "cover", "afis", "afiş"); p != "" {
				s.Poster = p
				break
			}
		}
		if s.Poster == "" {
			for _, e := range s.Episodes {
				if p := findImage(allFiles[filepath.Dir(e.abs)], "poster", "folder", "cover"); p != "" {
					s.Poster = p
					break
				}
			}
		}
		sort.SliceStable(s.Episodes, func(i, j int) bool {
			a, b := s.Episodes[i], s.Episodes[j]
			if a.Season != b.Season {
				return a.Season < b.Season
			}
			if a.Episode != b.Episode {
				return a.Episode < b.Episode
			}
			return natLess(a.Path, b.Path)
		})
		out = append(out, *s)
	}
	sort.Slice(out, func(i, j int) bool { return natLess(out[i].Name, out[j].Name) })
	return out
}

func addEpisode(shows map[string]*Show, order *[]string, name string, f fileEntry, files []fileEntry, dir, top string) {
	if name == "" {
		name = "Diğer"
	}
	s, ok := shows[name]
	if !ok {
		s = &Show{Name: name}
		shows[name] = s
		*order = append(*order, name)
	}
	if top != "" {
		found := false
		for _, t := range s.topDirs {
			if t == top {
				found = true
			}
		}
		if !found {
			s.topDirs = append(s.topDirs, top)
		}
	}
	season, ep, title := parseEpisode(f.name, dir)
	base := stem(f.name)
	v := Video{Path: f.rel, Title: title, Size: f.size, Mtime: f.mtime, Ext: strings.TrimPrefix(f.ext, "."),
		Season: season, Episode: ep, abs: f.abs}
	v.Subs = findSubs(files, base, false)
	v.Poster = findImage(files, base)
	if f.mtime > s.Mtime {
		s.Mtime = f.mtime
	}
	s.Episodes = append(s.Episodes, v)
}

func folderLabel(rt root, d string) string {
	r, _ := filepath.Rel(rt.abs, d)
	sub := ""
	if r != "." {
		sub = filepath.ToSlash(r)
	}
	if rt.label != "" {
		if sub == "" {
			return rt.label
		}
		return rt.label + "/" + sub
	}
	return sub
}

func scanMusic() []Album {
	var out []Album
	for _, rt := range sectionRoots(dirMusic) {
		byDir, dirs := collect(rt)
		for _, d := range dirs {
			files := byDir[d]
			var tracks []Track
			var mt int64
			for _, f := range files {
				if audioExt[f.ext] {
					tracks = append(tracks, Track{Path: f.rel, Title: cleanName(stem(f.name)), Size: f.size})
					if f.mtime > mt {
						mt = f.mtime
					}
				}
			}
			if len(tracks) == 0 {
				continue
			}
			sort.Slice(tracks, func(i, j int) bool { return natLess(tracks[i].Path, tracks[j].Path) })
			name := strings.ReplaceAll(folderLabel(rt, d), "/", " · ")
			if name == "" {
				name = "Karışık"
			}
			cover := findImage(files, "cover", "folder", "kapak", "album", "front")
			if cover == "" {
				for _, f := range files {
					if imgExt[f.ext] {
						cover = f.rel
						break
					}
				}
			}
			out = append(out, Album{Name: name, Cover: cover, Mtime: mt, Tracks: tracks})
		}
	}
	sort.Slice(out, func(i, j int) bool { return natLess(out[i].Name, out[j].Name) })
	return out
}

func scanFiles(section string, filter func(ext string) bool) []FileItem {
	var out []FileItem
	for _, rt := range sectionRoots(section) {
		byDir, dirs := collect(rt)
		for _, d := range dirs {
			folder := folderLabel(rt, d)
			for _, f := range byDir[d] {
				if filter != nil && !filter(f.ext) {
					continue
				}
				out = append(out, FileItem{Path: f.rel, Name: f.name, Folder: folder,
					Ext: strings.TrimPrefix(f.ext, "."), Size: f.size, Mtime: f.mtime})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Folder != out[j].Folder {
			return natLess(out[i].Folder, out[j].Folder)
		}
		return natLess(out[i].Name, out[j].Name)
	})
	return out
}

func scanTools() []FileItem {
	items := scanFiles(dirTools, func(ext string) bool { return ext == ".html" || ext == ".htm" })
	hasIndex := map[string]bool{}
	for _, it := range items {
		if it.Folder != "" && strings.EqualFold(it.Name, "index.html") {
			hasIndex[it.Folder] = true
		}
	}
	var out []FileItem
	for _, it := range items {
		if it.Folder != "" && hasIndex[it.Folder] {
			if !strings.EqualFold(it.Name, "index.html") {
				continue
			}
			parts := strings.Split(it.Folder, "/")
			it.Name = parts[len(parts)-1]
			it.Folder = strings.Join(parts[:len(parts)-1], "/")
		} else {
			it.Name = cleanName(stem(it.Name))
		}
		out = append(out, it)
	}
	return out
}

var (
	libMu    sync.Mutex // yalnızca libCache'i korur (kısa tutulur)
	libCache *Library
	scanMu   sync.Mutex // taramaları sıraya dizer; okuyucuları bloklamaz
	libGen   int64      // invalidate() her çağrıda artırır; bundan eski taramalar bayat sayılır
	bgScan   int32      // 1: arka planda yenileme sürüyor ya da sırada
)

// libTTL: önbellek bundan eskiyse yine HEMEN verilir (sayfa beklemez), ama arkada yenilenir.
// Büyük bir sürücü kökü eklendiyse tek tarama 10–60 sn sürer ve aynı diskten film izlenirken kasma yapabilir;
// bu yüzden istek asla taramayı beklemez ve otomatik yenileme seyrek tutulur. Laptoptaki "Yenile" düğmesi
// (?refresh=1) ve yükleme/dönüştürme gibi kendi değişiklikleri hemen yeniler.
const libTTL = 5 * time.Minute

func cachedLib() *Library {
	libMu.Lock()
	defer libMu.Unlock()
	return libCache
}

func libStale(c *Library) bool {
	return c.gen != atomic.LoadInt64(&libGen) || time.Since(c.at) >= libTTL
}

// getLibrary: önbellekteki kütüphaneyi verir.
//   - force=false: önbellek varsa (bayat da olsa) hemen döner; bayatsa arkada yeniler.
//     Yalnızca hiç önbellek yoksa (ilk açılış, kayıtsız) taramayı bekler.
//   - force=true: tam taramayı yapıp bekler. Eşzamanlı istekler tek taramada birleşir: bir istek
//     sıra beklerken, o istekten SONRA başlamış tam bir tarama bitmişse onun sonucu kullanılır.
func getLibrary(force bool) *Library {
	arrive := time.Now()
	if c := cachedLib(); c != nil && !force {
		if libStale(c) {
			refreshLibraryAsync()
		}
		return c
	}
	scanMu.Lock()
	defer scanMu.Unlock()
	if c := cachedLib(); c != nil && (!force || c.started.After(arrive) && !c.partial) {
		return c
	}
	return scanLocked(nil)
}

// quickLibrary: dış sürücü bağlı bölümleri (ör. Filmler'e eklenen E:\) yeniden gezmeden, yalnızca yerel
// bölümleri yeniden tarar. Yüklemeden sonra yükleyen kişi dosyasını anında görsün diye kullanılır.
func quickLibrary() *Library {
	arrive := time.Now()
	c := cachedLib()
	if c == nil {
		return getLibrary(true)
	}
	scanMu.Lock()
	defer scanMu.Unlock()
	cur := cachedLib()
	if cur != nil && cur.started.After(arrive) {
		return cur
	}
	return scanLocked(cur)
}

// refreshLibraryAsync: bayat önbelleği arkada yeniler (aynı anda en çok bir tane).
func refreshLibraryAsync() {
	if !atomic.CompareAndSwapInt32(&bgScan, 0, 1) {
		return
	}
	safeGo("kütüphane yenileme", func() {
		defer atomic.StoreInt32(&bgScan, 0)
		scanMu.Lock()
		defer scanMu.Unlock()
		if c := cachedLib(); c != nil && !libStale(c) {
			return // biz beklerken başka bir tarama bitti; o yeterli
		}
		scanLocked(nil)
	})
}

// heavySection: bu bölüme ek klasör (dış sürücü vb.) bağlıysa taraması yavaş olabilir.
func heavySection(section string) bool {
	for _, s := range getSettings().Sources {
		if s.Section == section {
			return true
		}
	}
	return false
}

// scanLocked: taramayı yapıp önbelleğe koyar (scanMu elde olmalı). prev verilirse hızlı yenileme yapılır:
// dış kaynaklı bölümler (Yüklenenler hariç) prev'den alınır, kalanlar yeniden taranır.
func scanLocked(prev *Library) *Library {
	started := time.Now()
	gen := atomic.LoadInt64(&libGen)
	reuse := func(section string) bool { return prev != nil && section != dirUploads && heavySection(section) }
	lib := &Library{started: started, gen: gen}
	if reuse(dirFilms) {
		lib.Films = prev.Films
	} else {
		lib.Films = scanFilms()
	}
	if reuse(dirSeries) {
		lib.Series = prev.Series
	} else {
		lib.Series = scanSeries()
	}
	if reuse(dirMusic) {
		lib.Music = prev.Music
	} else {
		lib.Music = scanMusic()
	}
	if reuse(dirPhotos) {
		lib.Photos = prev.Photos
	} else {
		lib.Photos = scanPhotos()
	}
	if reuse(dirBooks) {
		lib.Books = prev.Books
	} else {
		lib.Books = scanFiles(dirBooks, func(e string) bool { return !imgExt[e] })
	}
	if reuse(dirDocs) {
		lib.Docs = prev.Docs
	} else {
		lib.Docs = scanFiles(dirDocs, nil)
	}
	if reuse(dirTools) {
		lib.Tools = prev.Tools
	} else {
		lib.Tools = scanTools()
	}
	lib.Uploads = scanFiles(dirUploads, nil)
	lib.Missing = missingSources()
	lib.Scanned = time.Now().Unix()
	if prev != nil {
		// hızlı yenileme: dış kaynaklı bölümlerin yaşı ve bayatlığı eskisi gibi kalsın
		lib.partial, lib.at, lib.gen = true, prev.at, prev.gen
	} else {
		lib.at = time.Now()
	}
	libMu.Lock()
	libCache = lib
	libMu.Unlock()
	safeGo("küçük resim hazırlama", func() { warmThumbs(lib) })
	safeGo("kütüphane kaydı", func() { saveLibSnapshot(lib) })
	return lib
}

// invalidate: bir şey değişti, kütüphane yakında yeniden taransın. Önbellek silinmez; bir sonraki istek
// eski listeyi anında alır ve tarama arkada yapılır.
func invalidate() {
	atomic.AddInt64(&libGen, 1)
}

// ---------- Kütüphane kaydı (açılışı hızlandırır) ----------

// Son taramanın kopyası _veri\library.json'a yazılır. Portal yeniden başlayınca sayfa ilk taramayı beklemeden
// bu listeyle hemen açılır; gerçek tarama arkada biter ve liste kendini günceller.
type libSnap struct {
	Version string   `json:"version"`
	Lib     *Library `json:"lib"`
}

var (
	snapMu   sync.Mutex
	lastSnap []byte
)

func saveLibSnapshot(lib *Library) {
	b, err := json.Marshal(libSnap{Version: snapFormat, Lib: lib})
	if err != nil {
		return
	}
	snapMu.Lock()
	defer snapMu.Unlock()
	if bytes.Equal(b, lastSnap) {
		return
	}
	final := filepath.Join(dataDir, "library.json")
	tmp := final + ".tmp"
	if os.WriteFile(tmp, b, 0o644) != nil {
		return
	}
	if os.Rename(tmp, final) != nil {
		os.Remove(tmp)
		return
	}
	lastSnap = b
}

func loadLibSnapshot() {
	b, err := os.ReadFile(filepath.Join(dataDir, "library.json"))
	if err != nil {
		return
	}
	var s libSnap
	// "2.2"/"2.3": o sürümler kaydı uygulama sürümüyle etiketliyordu; yapı aynı olduğu için kabul edilir
	if json.Unmarshal(b, &s) != nil || (s.Version != snapFormat && s.Version != "2.2" && s.Version != "2.3") || s.Lib == nil {
		return
	}
	// at/started sıfır kalır: kayıt her zaman "bayat" sayılır, ilk istekte (ya da ilk taramada) yenilenir.
	s.Lib.gen = atomic.LoadInt64(&libGen)
	libMu.Lock()
	libCache = s.Lib
	libMu.Unlock()
	snapMu.Lock()
	lastSnap = b
	snapMu.Unlock()
	log.Printf("Kütüphane kaydı yüklendi (%d film, %d dizi); tarama arkada sürüyor", len(s.Lib.Films), len(s.Lib.Series))
}

// safeGo: arka plan işinde panik olursa tüm portal kapanmasın; günlüğe yazılır.
func safeGo(name string, fn func()) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("PANİK (%s): %v\n%s", name, r, debug.Stack())
			}
		}()
		fn()
	}()
}

var (
	refMu             sync.Mutex
	lastRemoteRefresh time.Time
)

// allowRemoteRefresh: laptop dışından gelen "?refresh=1" en fazla 5 sn'de bir uygulanır.
func allowRemoteRefresh() bool {
	refMu.Lock()
	defer refMu.Unlock()
	if time.Since(lastRemoteRefresh) < 5*time.Second {
		return false
	}
	lastRemoteRefresh = time.Now()
	return true
}

// ---------- Doğal sıralama ----------

func natLess(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	ra, rb := []rune(a), []rune(b)
	i, j := 0, 0
	for i < len(ra) && j < len(rb) {
		ca, cb := ra[i], rb[j]
		if unicode.IsDigit(ca) && unicode.IsDigit(cb) {
			si := i
			for i < len(ra) && unicode.IsDigit(ra[i]) {
				i++
			}
			sj := j
			for j < len(rb) && unicode.IsDigit(rb[j]) {
				j++
			}
			na := strings.TrimLeft(string(ra[si:i]), "0")
			nb := strings.TrimLeft(string(rb[sj:j]), "0")
			if len(na) != len(nb) {
				return len(na) < len(nb)
			}
			if na != nb {
				return na < nb
			}
			continue
		}
		if ca != cb {
			return trKey(ca) < trKey(cb)
		}
		i++
		j++
	}
	return len(ra)-i < len(rb)-j
}

func trKey(r rune) float64 {
	switch r {
	case 'ç':
		return 'c' + 0.5
	case 'ğ':
		return 'g' + 0.5
	case 'ı':
		return 'h' + 0.5
	case 'ö':
		return 'o' + 0.5
	case 'ş':
		return 's' + 0.5
	case 'ü':
		return 'u' + 0.5
	}
	return float64(r)
}

// ---------- Altyazı: SRT → WebVTT, Türkçe kodlama düzeltme ----------

var cp1254 = func() [128]rune {
	var t [128]rune
	hi := []rune{
		0x20AC, 0xFFFD, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0xFFFD, 0xFFFD, 0xFFFD,
		0xFFFD, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0xFFFD, 0xFFFD, 0x0178,
	}
	for i := 0; i < 128; i++ {
		if i < 32 {
			t[i] = hi[i]
		} else {
			t[i] = rune(0x80 + i)
		}
	}
	t[0xD0-0x80] = 'Ğ'
	t[0xDD-0x80] = 'İ'
	t[0xDE-0x80] = 'Ş'
	t[0xF0-0x80] = 'ğ'
	t[0xFD-0x80] = 'ı'
	t[0xFE-0x80] = 'ş'
	return t
}()

func decodeText(b []byte) string {
	switch {
	case len(b) >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF:
		return string(b[3:])
	case len(b) >= 2 && b[0] == 0xFF && b[1] == 0xFE:
		return decodeUTF16(b[2:], false)
	case len(b) >= 2 && b[0] == 0xFE && b[1] == 0xFF:
		return decodeUTF16(b[2:], true)
	}
	if utf8.Valid(b) {
		return string(b)
	}
	var sb strings.Builder
	sb.Grow(len(b) + len(b)/8)
	for _, c := range b {
		if c < 0x80 {
			sb.WriteByte(c)
		} else {
			sb.WriteRune(cp1254[c-0x80])
		}
	}
	return sb.String()
}

func decodeUTF16(b []byte, be bool) string {
	u := make([]uint16, len(b)/2)
	for i := range u {
		if be {
			u[i] = uint16(b[2*i])<<8 | uint16(b[2*i+1])
		} else {
			u[i] = uint16(b[2*i+1])<<8 | uint16(b[2*i])
		}
	}
	return string(utf16.Decode(u))
}

var srtTime = regexp.MustCompile(`(\d{1,2}:\d{2}:\d{2}),(\d{1,3})`)
var assTag = regexp.MustCompile(`\{\\[^}]*\}`)

func srtToVTT(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	if strings.HasPrefix(strings.TrimSpace(s), "WEBVTT") {
		return s
	}
	var sb strings.Builder
	sb.WriteString("WEBVTT\n\n")
	for _, line := range strings.Split(s, "\n") {
		if strings.Contains(line, "-->") {
			line = srtTime.ReplaceAllString(line, "$1.$2")
		} else {
			line = assTag.ReplaceAllString(line, "")
		}
		sb.WriteString(line)
		sb.WriteByte('\n')
	}
	return sb.String()
}

// ---------- Yol çözümleme ----------

// within: rel (filepath.Rel sonucu) kökün içinde kalan, geçerli bir yol mu?
func within(rel string, err error) bool {
	return err == nil && rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// badSegments: yasak klasör adları (_veri, _Orijinaller…) ya da yalnızca nokta/boşluktan oluşan parçalar.
// Sondaki nokta/boşluk Windows'ta yok sayıldığı için (ör. "_Orijinaller.") onlar da kırpılarak bakılır.
func badSegments(rel string) bool {
	for _, seg := range strings.Split(filepath.ToSlash(rel), "/") {
		s := strings.ToLower(strings.TrimRight(seg, ". "))
		if s == "" || skipDirs[s] {
			return true
		}
	}
	return false
}

// sourceExtOK: ek klasörlerden (ör. sürücü kökü) yalnızca bölümün kendi dosya türleri sunulur.
func sourceExtOK(section, ext string) bool {
	switch section {
	case dirFilms, dirSeries:
		return videoExt[ext] || subExt[ext] || imgExt[ext]
	case dirMusic:
		return audioExt[ext] || imgExt[ext]
	case dirPhotos:
		return photoExt[ext] || imgExt[ext]
	}
	return true
}

// resolve: URL yolunu diskteki dosyaya çevirir. Yol, kendi bölüm klasörünün (ya da ek klasörün)
// dışına ÇIKAMAZ: ".." , kaçışlı ayraçlar, ADS (":"), UNC, 8.3 kısa adlar, sondaki nokta/boşluk ve
// kökün dışına işaret eden junction/symlink reddedilir.
func resolve(relp string) (abs, section string, ok bool) {
	relp = strings.TrimPrefix(relp, "/")
	if relp == "" || strings.Contains(relp, "\x00") {
		return "", "", false
	}
	parts := strings.SplitN(relp, "/", 2)
	if len(parts) < 2 || parts[1] == "" || strings.Contains(parts[1], ":") {
		return "", "", false
	}
	var rootAbs string
	isSource := false
	if strings.HasPrefix(parts[0], "+") {
		src := findSource(parts[0][1:])
		if src == nil {
			return "", "", false
		}
		rootAbs, section, isSource = src.Path, src.Section, true
	} else {
		for _, d := range allDirs {
			if strings.EqualFold(parts[0], d) {
				section = d
			}
		}
		if section == "" {
			return "", "", false
		}
		rootAbs = filepath.Join(baseDir, section) // kök portal klasörü DEĞİL, yalnızca bölüm klasörü
	}
	p := filepath.Join(rootAbs, filepath.FromSlash(parts[1]))
	rr, err := filepath.Rel(rootAbs, p)
	if !within(rr, err) || badSegments(rr) {
		return "", "", false
	}
	if isSource && !sourceExtOK(section, strings.ToLower(filepath.Ext(p))) {
		return "", "", false
	}
	// Gerçek yol (junction/symlink ve 8.3 adları çözülmüş) kökün içinde mi?
	if real, err := filepath.EvalSymlinks(p); err == nil {
		realRoot, err2 := filepath.EvalSymlinks(rootAbs)
		if err2 != nil {
			return "", "", false
		}
		r2, err3 := filepath.Rel(realRoot, real)
		if !within(r2, err3) || badSegments(r2) {
			return "", "", false
		}
	}
	return p, section, true
}

// ---------- HTTP ----------

func handleFile(w http.ResponseWriter, r *http.Request) {
	p, sec, ok := resolve(strings.TrimPrefix(r.URL.Path, "/f/"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	if !canRead(accessOf(r), sec) {
		http.Error(w, "Şifre gerekli", http.StatusForbidden)
		return
	}
	serveFile(w, r, p, sec, r.URL.Query().Get("dl") == "1")
}

// activeExt: tarayıcıda betik çalıştırabilen dosya türleri.
var activeExt = setOf(".html", ".htm", ".xhtml", ".svg", ".xml", ".xsl", ".js", ".mjs", ".css", ".mht", ".mhtml", ".hta")

// activeSection: yalnızca laptop sahibinin koyduğu bölümlerde (Araçlar, Belgeler) etkin içerik çalışır.
// Telefondan yüklenebilen bölümlerdeki (Yüklenenler, Fotoğraflar…) HTML/SVG düz metin olarak sunulur;
// böylece portalla aynı kaynakta betik çalıştırıp yönetim uçlarını çağıramaz.
func activeSection(sec string) bool { return sec == dirTools || sec == dirDocs }

func serveFile(w http.ResponseWriter, r *http.Request, p, sec string, download bool) {
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	ext := strings.ToLower(filepath.Ext(p))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if activeExt[ext] && !activeSection(sec) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	} else if ct, ok := mimeMap[ext]; ok {
		w.Header().Set("Content-Type", ct)
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
	}
	if download {
		w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(filepath.Base(p)))
	}
	http.ServeContent(plainWriter{w}, r, "", st.ModTime(), f)
}

// plainWriter: yanıt yazıcısının ReadFrom yolunu gizler; böylece dosya gövdesi normal Write çağrılarıyla gider.
// Go, ReadFrom varsa Windows'ta dosyayı TransmitFile ile gönderir. 10 Aralık 2026'da bu laptopta TransmitFile
// ilk 512 bayttan sonra takıldı (512 bayttan büyük hiçbir dosya — film, afiş, foto, müzik — gelmiyordu; v2.0–v2.2
// hepsi etkilendi, Node/Python sunucuları aynı dosyayı sorunsuz verdi). Düz Write yolu her yerde çalışır, hız farkı ihmal edilir.
type plainWriter struct{ http.ResponseWriter }

func handleVTT(w http.ResponseWriter, r *http.Request) {
	p, sec, ok := resolve(strings.TrimPrefix(r.URL.Path, "/vtt/"))
	if !ok || !subExt[strings.ToLower(filepath.Ext(p))] {
		http.NotFound(w, r)
		return
	}
	if !canRead(accessOf(r), sec) {
		http.Error(w, "Şifre gerekli", http.StatusForbidden)
		return
	}
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 8<<20))
	if err != nil {
		http.Error(w, "okunamadı", 500)
		return
	}
	w.Header().Set("Content-Type", "text/vtt; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	io.WriteString(w, srtToVTT(decodeText(b)))
}

var badName = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]`)

// winReserved: Windows'un ayrılmış aygıt adları (uzantı olsa da geçerlidir): CON, NUL, COM1…
var winReserved = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$`)

func safeFileName(fn string) string {
	fn = filepath.Base(strings.ReplaceAll(fn, "\\", "/"))
	fn = strings.TrimSpace(badName.ReplaceAllString(fn, "_"))
	fn = strings.TrimLeft(fn, ".")
	fn = strings.TrimRight(fn, ". ") // Windows sondaki nokta/boşluğu sessizce siler
	if fn == "" {
		fn = "dosya"
	}
	if winReserved.MatchString(fn) {
		fn = "_" + fn
	}
	if r := []rune(fn); len(r) > 150 { // 150 karakter sınırı, uzantı korunur
		ext := filepath.Ext(fn)
		if len([]rune(ext)) > 20 {
			ext = ""
		}
		base := []rune(strings.TrimSuffix(fn, ext))
		keep := 150 - len([]rune(ext))
		if keep < 1 {
			keep = 1
		}
		if len(base) > keep {
			base = base[:keep]
		}
		fn = string(base) + ext
	}
	return fn
}

// reserveUpload: hedef adı atomik olarak ayırır (aynı anda gelen aynı adlı iki yükleme çakışmaz).
func reserveUpload(dir, name string) (dst string, f *os.File, err error) {
	ext := filepath.Ext(name)
	st := strings.TrimSuffix(name, ext)
	for i := 1; i < 10000; i++ {
		cand := name
		if i > 1 {
			cand = fmt.Sprintf("%s (%d)%s", st, i, ext)
		}
		dst = filepath.Join(dir, cand)
		if _, e := os.Stat(dst); e == nil {
			continue
		}
		f, e := os.OpenFile(dst+".yukleniyor", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if e == nil {
			return dst, f, nil
		}
		if os.IsExist(e) {
			continue
		}
		return "", nil, e
	}
	return "", nil, errors.New("uygun dosya adı bulunamadı")
}

// diskGuard: yükleme sürerken boş alan her 32 MB'ta bir denetlenir; eşik altına inerse yükleme durur.
type diskGuard struct {
	r       io.Reader
	dir     string
	minFree uint64
	n, next int64
	full    bool
}

func (g *diskGuard) Read(p []byte) (int, error) {
	if g.n >= g.next {
		g.next = g.n + 32<<20
		if free, _, ok := diskFree(g.dir); ok && free < g.minFree {
			g.full = true
			return 0, errors.New("disk dolu")
		}
	}
	n, err := g.r.Read(p)
	g.n += int64(n)
	return n, err
}

func uniquePath(dir, name string) string {
	p := filepath.Join(dir, name)
	if _, err := os.Stat(p); os.IsNotExist(err) {
		return p
	}
	ext := filepath.Ext(name)
	st := strings.TrimSuffix(name, ext)
	for i := 2; i < 10000; i++ {
		p = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", st, i, ext))
		if _, err := os.Stat(p); os.IsNotExist(err) {
			return p
		}
	}
	return filepath.Join(dir, fmt.Sprintf("%s-%d%s", st, time.Now().UnixNano(), ext))
}

func handleUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST gerekli", http.StatusMethodNotAllowed)
		return
	}
	a := accessOf(r)
	s := getSettings()
	if !a.General {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	if !s.UploadsOn && !a.Local {
		http.Error(w, "Yükleme şu an kapalı", 403)
		return
	}
	dir := filepath.Join(baseDir, dirUploads)
	if r.URL.Query().Get("to") == "foto" {
		dir = filepath.Join(baseDir, dirPhotos, dirShared)
	}
	os.MkdirAll(dir, 0o755)
	maxBytes := int64(s.UploadMaxMB) << 20
	minFree := uint64(s.MinFreeGB) << 30
	// Arayüz her dosyayı ayrı istekle gönderir; tek istekte toplam, dosya başına sınırı aşamaz.
	if !a.Local && r.ContentLength > maxBytes+(1<<20) {
		http.Error(w, fmt.Sprintf("Dosya çok büyük (en fazla %d MB)", s.UploadMaxMB), http.StatusRequestEntityTooLarge)
		return
	}
	if free, _, ok := diskFree(dir); ok && !a.Local {
		var need uint64
		if r.ContentLength > 0 {
			need = uint64(r.ContentLength)
		}
		// free-need işaretsiz olduğundan taşmaması için önce free>=minFree, sonra need<=free-minFree bakılır
		if free < minFree || need > free-minFree {
			http.Error(w, "Laptopta yer kalmadı, yükleme durduruldu", http.StatusInsufficientStorage)
			return
		}
	}
	mr, err := r.MultipartReader()
	if err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	var saved []string
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			http.Error(w, "yükleme kesildi", 400)
			return
		}
		if part.FileName() == "" {
			part.Close()
			continue
		}
		fn := safeFileName(part.FileName())
		dst, out, err := reserveUpload(dir, fn)
		if err != nil {
			http.Error(w, "dosya yazılamadı", 500)
			return
		}
		tmp := dst + ".yukleniyor"
		var src io.Reader = part
		var guard *diskGuard
		if !a.Local {
			guard = &diskGuard{r: io.LimitReader(part, maxBytes+1), dir: dir, minFree: minFree}
			src = guard
		}
		n, cerr := io.Copy(out, src)
		out.Close()
		part.Close()
		status := 500
		if cerr == nil && !a.Local && n > maxBytes {
			cerr = fmt.Errorf("Dosya çok büyük (en fazla %d MB)", s.UploadMaxMB)
			status = http.StatusRequestEntityTooLarge
		}
		if guard != nil && guard.full {
			cerr = errors.New("Laptopta yer kalmadı, yükleme durduruldu")
			status = http.StatusInsufficientStorage
		}
		if cerr != nil {
			os.Remove(tmp)
			http.Error(w, cerr.Error(), status)
			return
		}
		if err := os.Rename(tmp, dst); err != nil {
			os.Remove(tmp)
			http.Error(w, "dosya kaydedilemedi", 500)
			return
		}
		saved = append(saved, filepath.Base(dst))
		log.Printf("Yüklendi: %s  (%s)", filepath.Base(dst), clientIP(r))
	}
	invalidate()
	writeJSON(w, map[string]any{"saved": saved})
}

func clientIP(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

type addrInfo struct {
	URL   string `json:"url"`
	Iface string `json:"iface"`
}

// virtualIface: sanal makine, VPN ve benzeri adaptörler (gemi ağı değil) listeye girmez, bağlantı da almaz.
func virtualIface(name string) bool {
	ln := strings.ToLower(name)
	for _, k := range []string{"vethernet", "virtualbox", "vmware", "hyper-v", "wsl", "loopback", "bluetooth", "docker", "vbox",
		"tailscale", "zerotier", "veth", "br-", "radmin", "hamachi", "openvpn", "wireguard", "nordlynx", "tap-", "expressvpn",
		"protonvpn", "warp", "ppp"} {
		if strings.Contains(ln, k) {
			return true
		}
	}
	return false
}

// vpnIP: Hamachi (25.x) ve Radmin VPN (26.x) adresleri.
func vpnIP(ip net.IP) bool {
	ip4 := ip.To4()
	return ip4 != nil && (ip4[0] == 25 || ip4[0] == 26)
}

var (
	ifCacheMu sync.Mutex
	ifCacheAt time.Time
	ifBlocked = map[string]bool{}
)

// blockedLocal: bağlantının geldiği YEREL adres VPN/sanal bir adaptöre mi ait?
func blockedLocal(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() {
		return false
	}
	if vpnIP(ip) {
		return true
	}
	ifCacheMu.Lock()
	defer ifCacheMu.Unlock()
	if time.Since(ifCacheAt) > 10*time.Second {
		ifBlocked = map[string]bool{}
		ifaces, _ := net.Interfaces()
		for _, ifc := range ifaces {
			if !virtualIface(ifc.Name) {
				continue
			}
			addrs, _ := ifc.Addrs()
			for _, a := range addrs {
				if ipn, ok := a.(*net.IPNet); ok {
					ifBlocked[ipn.IP.String()] = true
				}
			}
		}
		ifCacheAt = time.Now()
	}
	return ifBlocked[ip.String()]
}

// lanListener: VPN/sanal adaptörlerden gelen bağlantıları baştan kapatır.
type lanListener struct{ net.Listener }

func (l lanListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if ta, ok := c.LocalAddr().(*net.TCPAddr); ok && blockedLocal(ta.IP) {
			c.Close()
			continue
		}
		return c, nil
	}
}

func lanAddrs() []addrInfo {
	ifaces, _ := net.Interfaces()
	var good, rest []addrInfo
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		ln := strings.ToLower(ifc.Name)
		if virtualIface(ifc.Name) {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip := ipn.IP.To4()
			if ip == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() || vpnIP(ip) {
				continue
			}
			ai := addrInfo{URL: fmt.Sprintf("http://%s:%d", ip.String(), listenPort), Iface: ifc.Name}
			if strings.Contains(ln, "wi-fi") || strings.Contains(ln, "wlan") || strings.Contains(ln, "wireless") || strings.Contains(ln, "kablosuz") {
				good = append([]addrInfo{ai}, good...)
			} else if ip.IsPrivate() {
				good = append(good, ai)
			} else {
				rest = append(rest, ai)
			}
		}
	}
	return append(good, rest...)
}

func handleInfo(w http.ResponseWriter, r *http.Request) {
	s := getSettings()
	a := accessOf(r)
	writeJSON(w, map[string]any{
		"name": "Anchorbox", "version": version, "dirs": dirInfo(), "lang_tr": langTR, "port": listenPort, "addrs": lanAddrs(),
		"access": a, "uploads_on": s.UploadsOn || a.Local, "upload_max_mb": s.UploadMaxMB, "board_on": s.BoardOn,
		"mdns":  map[bool]string{true: mdnsNames[0], false: ""}[atomic.LoadInt32(&mdnsOn) == 1],
		"aktar": lsStatus(),
		"apk":   apkInfo(),
	})
}

func handleLibrary(w http.ResponseWriter, r *http.Request) {
	a := accessOf(r)
	if !a.General {
		http.Error(w, "Şifre gerekli", http.StatusUnauthorized)
		return
	}
	mode := r.URL.Query().Get("refresh")
	force, quick := mode == "1", mode == "quick"
	if (force || quick) && !a.Local && !allowRemoteRefresh() {
		force, quick = false, false // telefonlardan gelen yenileme istekleri 5 sn'de bir uygulanır
	}
	var cur *Library
	switch {
	case force:
		cur = getLibrary(true)
	case quick:
		cur = quickLibrary()
	default:
		cur = getLibrary(false)
	}
	lib := *cur
	lib.Refreshing = atomic.LoadInt32(&bgScan) == 1
	if !a.Docs {
		lib.Docs, lib.Tools, lib.DocsLocked = nil, nil, true
	}
	if !a.Local {
		lib.Missing = nil
	}
	writeJSONGz(w, r, lib)
}

func handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" && r.URL.Path != "/index.html" {
		http.NotFound(w, r)
		return
	}
	en := pageLangEN(r)
	name := "web/index.html"
	if en {
		name = "web/index.en.html"
	}
	b, err := webFS.ReadFile(name)
	if err != nil {
		b, _ = webFS.ReadFile("web/index.html")
		en = false
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Vary", "Accept-Encoding, Accept-Language, Cookie")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "+
		"img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
	if acceptsGzip(r) {
		i := 0
		if en {
			i = 1
		}
		indexGzOnce[i].Do(func() {
			var buf bytes.Buffer
			zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
			zw.Write(b)
			zw.Close()
			indexGz[i] = buf.Bytes()
		})
		w.Header().Set("Content-Encoding", "gzip")
		w.Write(indexGz[i])
		return
	}
	w.Write(b)
}

// Sayfa (~170 KB) ve kütüphane listesi (büyük arşivde 1 MB+) sıkıştırılarak gönderilir: zayıf gemi Wi-Fi'sinde
// telefonda açılış belirgin hızlanır. Sayfa bir kez sıkıştırılıp saklanır.
var (
	indexGzOnce [2]sync.Once // 0: Türkçe, 1: İngilizce
	indexGz     [2][]byte
)

func acceptsGzip(r *http.Request) bool {
	return strings.Contains(r.Header.Get("Accept-Encoding"), "gzip")
}

func writeJSONGz(w http.ResponseWriter, r *http.Request, v any) {
	if !acceptsGzip(r) {
		writeJSON(w, v)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Accept-Encoding")
	w.Header().Set("Content-Encoding", "gzip")
	zw, _ := gzip.NewWriterLevel(w, gzip.BestSpeed)
	json.NewEncoder(zw).Encode(v)
	zw.Close()
}

// apkInfo: gömülü Android uygulamasının sürümü (uygulama kendi sürümüyle karşılaştırıp "güncelle" der).
func apkInfo() map[string]any {
	b, err := webFS.ReadFile("web/Anchorbox.apk.json")
	if err != nil {
		return nil
	}
	var v map[string]any
	if json.Unmarshal(b, &v) != nil {
		return nil
	}
	return v
}

// pageLangEN: İngilizce sayfa mı? Önce kullanıcının seçimi (gp_lang çerezi), yoksa cihazın dili (Türkçe değilse İngilizce).
func pageLangEN(r *http.Request) bool {
	if c, err := r.Cookie("gp_lang"); err == nil {
		return c.Value == "en"
	}
	al := strings.ToLower(strings.TrimSpace(r.Header.Get("Accept-Language")))
	return al != "" && !strings.HasPrefix(al, "tr")
}

// handleApk: portala gömülü Android uygulaması (telefonda tarayıcıdan indirilip kurulur).
func handleApk(w http.ResponseWriter, r *http.Request) {
	b, err := webFS.ReadFile("web/Anchorbox.apk")
	if err != nil {
		http.Error(w, "Android uygulaması bu sürümde yok", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/vnd.android.package-archive")
	w.Header().Set("Content-Disposition", `attachment; filename="Anchorbox.apk"`)
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(plainWriter{w}, r, "", procStart, bytes.NewReader(b))
}

func handleStatic(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/static/")
	if r.URL.Path == "/manifest.webmanifest" {
		name = "manifest.webmanifest"
	}
	if strings.Contains(name, "..") || strings.Contains(name, "/") {
		http.NotFound(w, r)
		return
	}
	b, err := webFS.ReadFile("web/" + name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if ct, ok := mimeMap[strings.ToLower(filepath.Ext(name))]; ok {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Cache-Control", "max-age=86400")
	w.Write(b)
}

// hostOK: Host başlığı localhost ya da bir IP adresi olmalı. Başka bir alan adı (DNS yeniden bağlama
// saldırısı) yönetim uçlarına ulaşamaz.
func hostOK(r *http.Request) bool {
	h := r.Host
	if hh, _, err := net.SplitHostPort(h); err == nil {
		h = hh
	}
	h = strings.Trim(h, "[]")
	return strings.EqualFold(h, "localhost") || net.ParseIP(h) != nil
}

func localOnly(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !isLocalReq(r) || !hostOK(r) {
			http.Error(w, "Bu işlem yalnızca laptoptan yapılabilir", http.StatusForbidden)
			return
		}
		h(w, r)
	}
}

// originOK: tarayıcıdan gelen değiştirici isteklerde (POST vb.) Origin, portalın kendi adresiyle aynı
// olmalı. Başka bir siteden ya da sayfadan gelen "text/plain" POST'lar (CSRF) böylece reddedilir.
func originOK(r *http.Request) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		return false
	}
	o := r.Header.Get("Origin")
	if o == "" {
		return true // tarayıcı dışı istemciler (curl vb.) Origin göndermez
	}
	u, err := url.Parse(o)
	if err != nil || u.Host == "" { // "null" kaynağı da buraya düşer
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}

// secure: tüm yanıtlara temel güvenlik başlıkları ekler ve Origin denetimini uygular.
func secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		if !originOK(r) {
			log.Printf("Reddedildi (Origin %q): %s %s  %s", r.Header.Get("Origin"), r.Method, r.URL.Path, clientIP(r))
			http.Error(w, "Geçersiz istek kaynağı", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func openBrowser(u string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", u)
	case "darwin":
		cmd = exec.Command("open", u)
	default:
		cmd = exec.Command("xdg-open", u)
	}
	_ = cmd.Start()
}

// openPortal: laptopta portalı adres çubuğu olmayan ayrı bir uygulama penceresinde açar (Edge/Chrome/Brave
// "--app" kipi). Pencerenin kendi tarayıcı profili _veri\uygulama'dadır; kişisel tarayıcına karışmaz.
// Uygun tarayıcı yoksa (ya da -tab verildiyse) varsayılan tarayıcıda normal sekme açılır.
func openPortal(u string, tab bool) bool {
	if !tab {
		if exe := appBrowser(); exe != "" {
			cmd := exec.Command(exe, "--app="+u, "--user-data-dir="+filepath.Join(dataDir, "uygulama"),
				"--no-first-run", "--no-default-browser-check", "--disk-cache-size=52428800", "--window-size=1320,880")
			if cmd.Start() == nil {
				started := time.Now()
				go func() {
					cmd.Wait()
					// Hemen biten süreç, zaten açık olan pencereye devredip çıkmıştır; pencere kapanmış sayılmaz.
					if time.Since(started) < 5*time.Second || findAppWindow() != 0 {
						return
					}
					log.Printf("Uygulama penceresi kapatıldı (portal çalışmaya devam ediyor; telefonlar bağlı kalır)")
					if atomic.CompareAndSwapInt32(&closedHint, 0, 1) {
						trayNotify("Portal arka planda çalışıyor", "Telefonlar bağlı kalır. Yeniden açmak için çapa simgesine tıkla; "+
							"tamamen kapatmak için sağ tıkla → Portalı kapat.")
					}
				}()
				return true
			}
		}
	}
	openBrowser(u)
	return false
}

var (
	closedHint int32 // "pencere kapandı ama portal çalışıyor" bildirimi bu çalışmada gösterildi mi
	openMu     sync.Mutex
	lastOpen   time.Time
)

// showPortal: uygulama penceresi açıksa öne getirir, değilse açar. Peş peşe tıklamalar (çift tıklama, ilk
// açılıştaki yavaş profil hazırlığı) ikinci bir pencere açmasın diye 15 sn içinde yeniden başlatmaz.
func showPortal(tab bool) {
	if focusAppWindow() {
		return
	}
	openMu.Lock()
	if time.Since(lastOpen) < 15*time.Second {
		openMu.Unlock()
		return
	}
	lastOpen = time.Now()
	openMu.Unlock()
	u := fmt.Sprintf("http://localhost:%d/", listenPort)
	if !openPortal(u, tab) {
		return // varsayılan tarayıcıda sekme açıldı
	}
	if waitAppWindow(40 * time.Second) {
		log.Printf("Uygulama penceresi açıldı")
		return
	}
	log.Printf("Uygulama penceresi 40 sn içinde görünmedi; varsayılan tarayıcı açılıyor")
	openBrowser(u)
}

// quitPortal: portalı düzgünce kapatır (günlüğe nedeni yazılır, çapa simgesi kaldırılır).
func quitPortal(reason string, closeWindows bool) {
	log.Printf("Portal kapatılıyor (%s)", reason)
	if closeWindows {
		closeAppWindows()
	}
	trayRemove()
	kiwixStop()
	os.Exit(0)
}

// runningPortal: bu port zaten bir Anchorbox (ya da eski adıyla Gemi Portalı) ise (exe'ye ikinci kez tıklandıysa) true. İkinci kopya açılmaz;
// var olan portalın penceresi açılır. Böylece iki portal aynı ayarları paylaşıp diski iki kez taramaz.
func runningPortal(port int) bool {
	cl := &http.Client{Timeout: 1500 * time.Millisecond}
	r, err := cl.Get(fmt.Sprintf("http://127.0.0.1:%d/api/info", port))
	if err != nil {
		return false
	}
	defer r.Body.Close()
	var info struct {
		Name string `json:"name"`
	}
	return json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&info) == nil && (info.Name == "Anchorbox" || info.Name == "Gemi Portalı")
}

func waitEnter() {
	if runtime.GOOS == "windows" {
		fmt.Println("\nKapatmak için Enter'a bas...")
		bufio.NewReader(os.Stdin).ReadString('\n')
	}
}

func fail(format string, a ...any) {
	msg := fmt.Sprintf(format, a...)
	if dataDir != "" {
		log.Printf("HATA: %s", msg)
	}
	trayRemove()
	if hasConsole() {
		fmt.Printf("\nHATA: %s\n", msg)
		waitEnter()
	} else {
		alertBox(map[bool]string{true: "Anchorbox açılamadı:\n\n", false: "Anchorbox could not start:\n\n"}[langTR] + msg)
	}
	os.Exit(1)
}

func main() {
	dirFlag := flag.String("dir", "", "Portal klasörü (varsayılan: programın bulunduğu klasör)")
	portFlag := flag.Int("port", 8080, "Başlangıç portu")
	noBrowser := flag.Bool("no-browser", false, "Tarayıcıyı otomatik açma")
	tabFlag := flag.Bool("tab", false, "Uygulama penceresi yerine normal tarayıcı sekmesinde aç")
	flag.Parse()

	if *dirFlag != "" {
		baseDir = *dirFlag
	} else {
		exe, err := os.Executable()
		if err != nil {
			fail("program klasörü bulunamadı: %v", err)
		}
		if p, err := filepath.EvalSymlinks(exe); err == nil {
			exe = p
		}
		baseDir = filepath.Dir(exe)
	}
	abs, err := filepath.Abs(baseDir)
	if err != nil {
		fail("klasör yolu geçersiz: %v", err)
	}
	baseDir = abs
	chooseDirs()
	if runtime.GOOS == "windows" {
		if out, err := sysCmd("reg", "query", runKey, "/v", "GemiPortali"); err == nil && strings.Contains(out, "GemiPortali") {
			setAutostart(true) // eski "Gemi Portalı" kaydını Anchorbox'a taşır
		}
	}
	for _, d := range allDirs {
		if err := os.MkdirAll(filepath.Join(baseDir, d), 0o755); err != nil {
			fail("%s klasörü oluşturulamadı: %v", d, err)
		}
	}
	dataDir = filepath.Join(baseDir, "_veri")
	os.MkdirAll(dataDir, 0o755)
	if runningPortal(*portFlag) {
		// Portal zaten açık (simgeye ikinci kez basıldı): ikinci kopya açılmaz, var olanın penceresi gösterilir.
		if !*noBrowser {
			listenPort = *portFlag
			showPortal(*tabFlag)
		}
		return
	}
	setupLog()
	log.Printf("Anchorbox %s başlıyor (klasör: %s)", version, baseDir)
	loadSettings()
	loadBoard()
	loadGemi()
	loadEglence()
	go kiwixStart()
	loadProbeCache()
	setKeepAwake(getSettings().KeepAwake)
	loadLibSnapshot() // son taramanın kaydı: sayfa ilk taramayı beklemeden açılsın
	safeGo("önbellek temizliği", func() {
		for {
			pruneThumbCache()
			time.Sleep(time.Hour)
		}
	})

	var ln net.Listener
	for p := *portFlag; p <= *portFlag+10; p++ {
		ln, err = net.Listen("tcp", fmt.Sprintf(":%d", p))
		if err == nil {
			listenPort = p
			break
		}
	}
	if ln == nil {
		fail("%d–%d arasında boş port bulunamadı. Portal zaten açık olabilir.", *portFlag, *portFlag+10)
	}
	ln = lanListener{ln} // VPN/sanal adaptörlerden gelen bağlantıları kapat

	mux := http.NewServeMux()
	mux.HandleFunc("/", handleIndex)
	mux.HandleFunc("/static/", handleStatic)
	mux.HandleFunc("/manifest.webmanifest", handleStatic)
	mux.HandleFunc("/f/", handleFile)
	mux.HandleFunc("/vtt/", handleVTT)
	mux.HandleFunc("/thumb/", handleThumb)
	mux.HandleFunc("/api/library", handleLibrary)
	mux.HandleFunc("/api/info", handleInfo)
	mux.HandleFunc("/api/login", handleLogin)
	mux.HandleFunc("/api/upload", handleUpload)
	mux.HandleFunc("/api/board", handleBoard)
	mux.HandleFunc("/api/admin/board", localOnly(handleBoardAdmin))
	mux.HandleFunc("/api/admin/settings", localOnly(handleAdminSettings))
	mux.HandleFunc("/api/admin/sources", localOnly(handleAdminSources))
	mux.HandleFunc("/api/admin/browse", localOnly(handleAdminBrowse))
	mux.HandleFunc("/api/admin/delete", localOnly(handleAdminDelete))
	mux.HandleFunc("/api/convert/status", localOnly(handleConvStatus))
	mux.HandleFunc("/api/convert/scan", localOnly(handleConvScan))
	mux.HandleFunc("/api/convert/start", localOnly(handleConvStart))
	mux.HandleFunc("/api/convert/cancel", localOnly(handleConvCancel))
	mux.HandleFunc("/api/convert/posters", localOnly(handleConvPosters))
	mux.HandleFunc("/api/aktar/events", handleAkEvents)
	mux.HandleFunc("/api/aktar/offer", handleAkOffer)
	mux.HandleFunc("/api/aktar/answer", handleAkAnswer)
	mux.HandleFunc("/api/aktar/cancel", handleAkCancel)
	mux.HandleFunc("/api/aktar/rename", handleAkRename)
	mux.HandleFunc("/api/aktar/scan", handleAkScan)
	mux.HandleFunc("/api/aktar/up", handleAkUpload)
	mux.HandleFunc("/api/aktar/dl", handleAkDownload)
	mux.HandleFunc("/api/aktar/zip", handleAkZip)
	mux.HandleFunc("/api/aktar/inbox", localOnly(handleAkOpenInbox))
	mux.HandleFunc("/api/aktar/settings", localOnly(handleAkSettings))
	mux.HandleFunc("/api/izleme", handleIzleme)
	mux.HandleFunc("/api/eg", handleEglence)
	mux.HandleFunc("/api/ben", handleBen)
	mux.HandleFunc("/api/ben/up", handleBenUp)
	mux.HandleFunc("/api/ben/f", handleBenFile)
	mux.HandleFunc("/epub/", handleEpub)
	mux.HandleFunc("/api/wiki", handleKiwix)
	mux.HandleFunc("/api/telsiz/dinle", handleTzListen)
	mux.HandleFunc("/api/telsiz/bas", handleTzPress)
	mux.HandleFunc("/api/telsiz/hat", handleTzLine)
	mux.HandleFunc("/api/telsiz/ses", handleTzAudio)
	mux.HandleFunc("/api/telsiz/birak", handleTzRelease)
	mux.HandleFunc("/api/telsiz/durum", handleTzStatus)
	mux.HandleFunc("/api/telsiz/not", handleTzNote)
	mux.HandleFunc("/api/gemi", handleGemi)
	mux.HandleFunc("/api/yedek", handleYedek)
	mux.HandleFunc("/app.apk", handleApk)
	mux.HandleFunc("/api/admin/backup", localOnly(handleBackup))
	mux.HandleFunc("/api/admin/system", localOnly(handleSystem))
	loadAkSettings()
	loadIzleme()
	startAktar()
	startLocalSend()

	fmt.Println("==============================================")
	fmt.Printf("  ANCHORBOX  v%s\n", version)
	fmt.Println("==============================================")
	fmt.Println("  Klasör :", baseDir)
	fmt.Println()
	addrs := lanAddrs()
	if len(addrs) == 0 {
		fmt.Println("  Şu an bir ağa bağlı değilsin.")
		fmt.Println("  Wi-Fi'ye ya da telefonun hotspot'una bağlanınca")
		fmt.Println("  adres portal sayfasında görünür.")
	} else {
		fmt.Println("  Telefonlardan bağlanmak için:")
		for _, a := range addrs {
			fmt.Printf("    %s   (%s)\n", a.URL, a.Iface)
		}
	}
	if s := getSettings(); s.PINHash != "" {
		fmt.Println("\n  Portal şifreli (şifreyi Ayarlar'dan değiştirebilirsin).")
	}
	fmt.Printf("\n  Sabit adres (IP değişse de): http://%s:%d\n", mdnsNames[0], listenPort)
	fmt.Println()
	fmt.Println("  Portal ayrı bir pencerede açılır; saatin yanındaki çapa")
	fmt.Println("  simgesinden yeniden açılır ya da kapatılır.")
	fmt.Println("==============================================")

	atomic.StoreInt32(&sweeping, 1)
	safeGo("ilk tarama", func() {
		getLibrary(true)
		cleanupOrphans() // ilk taramanın topladığı yetim dosyalar + portal klasörü (hızlı)
	})
	safeGo("mDNS", startMDNS)
	// Konsoldan çalıştırılıp Ctrl+C ile kapatılırsa da nedeni günlüğe yazılsın.
	sigc := make(chan os.Signal, 1)
	signal.Notify(sigc, os.Interrupt, syscall.SIGTERM)
	go func() {
		s := <-sigc
		quitPortal(fmt.Sprintf("%v", s), false)
	}()
	if startTray() {
		log.Printf("Çapa simgesi hazır (saatin yanında)")
	} else if !hasConsole() {
		log.Printf("Çapa simgesi kurulamadı; portal yalnızca Görev Yöneticisi'nden kapatılabilir")
	}
	if !*noBrowser {
		go func() {
			time.Sleep(300 * time.Millisecond)
			showPortal(*tabFlag)
		}()
	}
	srv := &http.Server{Handler: secure(mux), ReadHeaderTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 1 << 16}
	if err := srv.Serve(ln); err != nil {
		log.Printf("sunucu durdu: %v", err)
		fail("sunucu durdu: %v", err)
	}
}

// ---------- Günlük dosyası ----------

// rotLog: _veri/portal.log dosyasına yazar; 2 MB'ı aşınca portal.log.1'e çevirir.
type rotLog struct {
	mu   sync.Mutex
	path string
	f    *os.File
	size int64
}

func (l *rotLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.f == nil {
		return len(p), nil
	}
	if l.size > 2<<20 {
		l.f.Close()
		os.Remove(l.path + ".1")
		os.Rename(l.path, l.path+".1")
		f, err := os.OpenFile(l.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			l.f = nil
			return len(p), nil
		}
		l.f, l.size = f, 0
	}
	n, _ := l.f.Write(p)
	l.size += int64(n)
	return len(p), nil
}

func setupLog() {
	log.SetFlags(log.Ldate | log.Ltime)
	path := filepath.Join(dataDir, "portal.log")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	var size int64
	if st, err := f.Stat(); err == nil {
		size = st.Size()
	}
	log.SetOutput(teeLog{&rotLog{path: path, f: f, size: size}})
}

// teeLog: önce dosyaya, sonra (varsa) konsola yazar. io.MultiWriter ilk hatada durur; konsolsuz çalışırken
// konsola yazmak hata verir ve günlük dosyası boş kalırdı.
type teeLog struct{ f io.Writer }

func (t teeLog) Write(p []byte) (int, error) {
	t.f.Write(p)
	os.Stderr.Write(p)
	return len(p), nil
}

// Yetim geçici dosyalar: önceki çalışmadan kalan yarım yükleme/dönüştürme/afiş dosyaları.
// Büyük bir sürücü kökü eklendiyse onu ikinci kez gezmek açılışı yavaşlatır; bu yüzden ek klasörlerdeki
// yetimleri açılıştaki İLK TARAMA toplar (collect), burada yalnızca silinir.
var (
	sweeping int32 // 1: collect yetim dosya toplasın (yalnızca açılıştaki ilk taramada)
	orphanMu sync.Mutex
	orphans  = map[string]struct{}{}
)

func isOrphanName(low string) bool {
	return strings.HasSuffix(low, ".yukleniyor") || strings.Contains(low, ".donusuyor.") || strings.HasSuffix(low, ".tmp.jpg")
}

func noteOrphan(p string) {
	orphanMu.Lock()
	orphans[p] = struct{}{}
	orphanMu.Unlock()
}

// cleanupOrphans: ilk tarama bittikten sonra çalışır. Portal klasörünün kendi bölümlerini (küçük, hızlı) gezer,
// taramanın topladığı dosyalarla birleştirip siler. Bu çalışma başladıktan sonra oluşan dosyalara (şu an
// süren bir yükleme/dönüştürme) dokunmaz.
func cleanupOrphans() {
	atomic.StoreInt32(&sweeping, 0)
	for _, d := range allDirs {
		root := filepath.Join(baseDir, d)
		filepath.WalkDir(root, func(p string, e fs.DirEntry, err error) error {
			if err != nil {
				if e != nil && e.IsDir() && p != root {
					return filepath.SkipDir
				}
				return nil
			}
			name := strings.ToLower(e.Name())
			if e.IsDir() {
				if p != root && (strings.HasPrefix(name, ".") || skipDirs[name] || scanSkip[name]) {
					return filepath.SkipDir
				}
				return nil
			}
			if isOrphanName(name) {
				noteOrphan(p)
			}
			return nil
		})
	}
	orphanMu.Lock()
	list := orphans
	orphans = map[string]struct{}{}
	orphanMu.Unlock()
	for p := range list {
		st, err := os.Stat(p)
		if err != nil || st.IsDir() || st.ModTime().After(procStart) {
			continue
		}
		if os.Remove(p) == nil {
			log.Printf("Yetim geçici dosya silindi: %s", p)
		}
	}
}

// json paketinin kullanıldığını derleyiciye göster (diğer dosyalarda da kullanılıyor)
var _ = json.Marshal
