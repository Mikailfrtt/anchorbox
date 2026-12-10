package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ---------- ffmpeg bulma ----------

func findBin(name string) string {
	exe := name
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	for _, p := range []string{filepath.Join(baseDir, "Program", exe), filepath.Join(baseDir, exe)} {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	if p, err := exec.LookPath(name); err == nil {
		return p
	}
	return ""
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }

// ---------- ffprobe ----------

type subStream struct {
	Stream int    `json:"stream"`
	Lang   string `json:"lang"`
	Codec  string `json:"codec"`
}

type probeInfo struct {
	VStream    int         `json:"vstream"`
	VCodec     string      `json:"vcodec"`
	PixFmt     string      `json:"pix_fmt"`
	W          int         `json:"w"`
	H          int         `json:"h"`
	AStream    int         `json:"astream"`
	AFirst     bool        `json:"afirst"`
	ACodec     string      `json:"acodec"`
	ALang      string      `json:"alang"`
	AudioCount int         `json:"audio_count"`
	Dur        float64     `json:"dur"`
	SubsText   []subStream `json:"subs_text"`
	SubsImg    int         `json:"subs_img"`
	ColorTrc   string      `json:"color_trc,omitempty"`
	Err        string      `json:"err,omitempty"`
}

// hdr: görüntü HDR10 (PQ) ya da HLG mi? Öyleyse SDR'ye tonemap gerekir.
func (p probeInfo) hdr() bool { return p.ColorTrc == "smpte2084" || p.ColorTrc == "arib-std-b67" }

type ffStream struct {
	Index         int               `json:"index"`
	CodecType     string            `json:"codec_type"`
	CodecName     string            `json:"codec_name"`
	PixFmt        string            `json:"pix_fmt"`
	Width         int               `json:"width"`
	Height        int               `json:"height"`
	ColorTransfer string            `json:"color_transfer"`
	Disposition   map[string]int    `json:"disposition"`
	Tags          map[string]string `json:"tags"`
}

var textSubCodec = setOf("subrip", "ass", "ssa", "mov_text", "webvtt", "text", "srt")

func isTurkishLang(l string) bool {
	l = strings.ToLower(l)
	return l == "tur" || l == "tr" || l == "turkish"
}

func runProbe(abs string) probeInfo {
	pi := probeInfo{VStream: -1, AStream: -1}
	bin := findBin("ffprobe")
	if bin == "" {
		pi.Err = "ffprobe bulunamadı"
		return pi
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pc := exec.CommandContext(ctx, bin, "-v", "error",
		"-show_entries", "stream=index,codec_type,codec_name,pix_fmt,width,height,color_transfer:stream_tags=language:stream_disposition=default,attached_pic:format=duration",
		"-of", "json", abs)
	noWindow(pc)
	out, err := pc.Output()
	if err != nil {
		pi.Err = "dosya okunamadı"
		return pi
	}
	var fo struct {
		Streams []ffStream `json:"streams"`
		Format  struct {
			Duration string `json:"duration"`
		} `json:"format"`
	}
	if err := json.Unmarshal(out, &fo); err != nil {
		pi.Err = "dosya okunamadı"
		return pi
	}
	pi.Dur, _ = strconv.ParseFloat(fo.Format.Duration, 64)
	var audios []ffStream
	for _, s := range fo.Streams {
		switch s.CodecType {
		case "video":
			if pi.VStream < 0 && s.Disposition["attached_pic"] != 1 {
				pi.VStream, pi.VCodec, pi.PixFmt, pi.W, pi.H = s.Index, s.CodecName, s.PixFmt, s.Width, s.Height
				pi.ColorTrc = s.ColorTransfer
			}
		case "audio":
			audios = append(audios, s)
		case "subtitle":
			if textSubCodec[s.CodecName] {
				pi.SubsText = append(pi.SubsText, subStream{Stream: s.Index, Lang: s.Tags["language"], Codec: s.CodecName})
			} else {
				pi.SubsImg++
			}
		}
	}
	pi.AudioCount = len(audios)
	if len(audios) > 0 {
		ch := -1
		for i, a := range audios {
			if isTurkishLang(a.Tags["language"]) {
				ch = i
				break
			}
		}
		if ch < 0 {
			ch = 0
			for i, a := range audios {
				if a.Disposition["default"] == 1 {
					ch = i
					break
				}
			}
		}
		a := audios[ch]
		pi.AStream, pi.ACodec, pi.ALang, pi.AFirst = a.Index, a.CodecName, a.Tags["language"], ch == 0
	}
	return pi
}

// plan: dosyanın tarayıcıda oynayıp oynamayacağını ve ne yapılması gerektiğini söyler.
func plan(pi probeInfo, ext string) (status string, vCopy, aCopy bool) {
	if pi.Err != "" {
		return "error", false, false
	}
	if pi.VStream < 0 {
		return "novideo", false, false
	}
	vOK := pi.VCodec == "h264" && (pi.PixFmt == "yuv420p" || pi.PixFmt == "yuvj420p" || pi.PixFmt == "") && pi.H <= 1088 && !pi.hdr()
	aOK := pi.AStream < 0 || pi.ACodec == "aac" || pi.ACodec == "mp3"
	cOK := ext == ".mp4" || ext == ".m4v"
	if vOK && aOK && cOK && (pi.AStream < 0 || pi.AFirst) {
		return "ok", true, true
	}
	if vOK && aOK {
		return "remux", true, true
	}
	return "transcode", vOK, aOK
}

var (
	probeMu    sync.Mutex
	probeCache = map[string]probeInfo{}
)

func probeCachePath() string { return filepath.Join(dataDir, "probe.json") }

func loadProbeCache() {
	b, err := os.ReadFile(probeCachePath())
	if err != nil {
		return
	}
	probeMu.Lock()
	json.Unmarshal(b, &probeCache)
	probeMu.Unlock()
}

func saveProbeCache() {
	probeMu.Lock()
	b, _ := json.Marshal(probeCache)
	probeMu.Unlock()
	tmp := probeCachePath() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, probeCachePath())
	}
}

// probeKey: "v2" öneki, HDR bilgisi eklenmeden önceki eski kayıtların yeniden incelenmesini sağlar.
func probeKey(rel string, size, mtime int64) string {
	return fmt.Sprintf("v2|%s|%d|%d", rel, size, mtime)
}

func probeCached(rel, abs string, size, mtime int64) probeInfo {
	key := probeKey(rel, size, mtime)
	probeMu.Lock()
	pi, ok := probeCache[key]
	probeMu.Unlock()
	if ok {
		return pi
	}
	pi = runProbe(abs)
	if pi.Err == "" {
		probeMu.Lock()
		probeCache[key] = pi
		probeMu.Unlock()
	}
	return pi
}

// ---------- Dönüştürme kuyruğu ----------

type convItem struct {
	Path   string    `json:"path"`
	Title  string    `json:"title"`
	Kind   string    `json:"kind"`
	Size   int64     `json:"size"`
	Ext    string    `json:"ext"`
	Status string    `json:"status"`
	Info   probeInfo `json:"info"`
	Poster bool      `json:"poster"`
}

type queueEntry struct {
	Kind   string `json:"kind"` // convert | poster
	Path   string `json:"path"`
	Title  string `json:"title"`
	Target string `json:"-"`
}

type convJob struct {
	queueEntry
	Pct     float64 `json:"pct"`
	Speed   float64 `json:"speed"`
	Eta     float64 `json:"eta"`
	Step    string  `json:"step"`
	Started int64   `json:"started"`
}

type convResult struct {
	Kind  string `json:"kind"`
	Path  string `json:"path"`
	Title string `json:"title"`
	OK    bool   `json:"ok"`
	Msg   string `json:"msg"`
	Time  int64  `json:"time"`
}

var conv struct {
	sync.Mutex
	items         []convItem
	probing       bool
	probed, total int
	queue         []queueEntry
	cur           *convJob
	cancel        context.CancelFunc
	results       []convResult
	running       bool
	nvenc         int
}

func epLabelGo(v Video) string {
	if v.Season > 0 && v.Episode > 0 {
		return fmt.Sprintf("S%02dE%02d", v.Season, v.Episode)
	}
	if v.Episode > 0 {
		return fmt.Sprintf("Bölüm %d", v.Episode)
	}
	return v.Title
}

func startProbe() {
	conv.Lock()
	if conv.probing {
		conv.Unlock()
		return
	}
	conv.probing = true
	conv.Unlock()
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("PANİK (film tarama): %v\n%s", r, debug.Stack())
			}
			saveProbeCache()
			conv.Lock()
			conv.probing = false
			conv.Unlock()
		}()
		lib := getLibrary(true)
		type vid struct {
			v           Video
			kind, title string
		}
		var vids []vid
		for _, f := range lib.Films {
			vids = append(vids, vid{f, "film", f.Title})
		}
		for _, s := range lib.Series {
			for _, e := range s.Episodes {
				vids = append(vids, vid{e, "dizi", s.Name + " · " + epLabelGo(e)})
			}
		}
		conv.Lock()
		conv.total, conv.probed, conv.items = len(vids), 0, nil
		conv.Unlock()
		seen := map[string]bool{}
		for i, x := range vids {
			seen[probeKey(x.v.Path, x.v.Size, x.v.Mtime)] = true
			pi := probeCached(x.v.Path, x.v.abs, x.v.Size, x.v.Mtime)
			st, _, _ := plan(pi, "."+x.v.Ext)
			it := convItem{Path: x.v.Path, Title: x.title, Kind: x.kind, Size: x.v.Size, Ext: x.v.Ext, Status: st, Info: pi, Poster: x.v.Poster != ""}
			conv.Lock()
			conv.items = append(conv.items, it)
			conv.probed++
			conv.Unlock()
			if i%25 == 24 {
				saveProbeCache()
			}
		}
		// Kütüphanede artık olmayan (silinen/taşınan/eski sürüm) kayıtları at; ek klasör çıkıksa dokunma
		if len(missingSources()) == 0 {
			probeMu.Lock()
			for k := range probeCache {
				if !seen[k] {
					delete(probeCache, k)
				}
			}
			probeMu.Unlock()
		}
	}()
}

func enqueue(entries ...queueEntry) {
	conv.Lock()
	defer conv.Unlock()
	for _, e := range entries {
		dup := conv.cur != nil && conv.cur.Kind == e.Kind && conv.cur.Path == e.Path
		for _, q := range conv.queue {
			if q.Kind == e.Kind && q.Path == e.Path {
				dup = true
			}
		}
		if !dup {
			conv.queue = append(conv.queue, e)
		}
	}
	if !conv.running && len(conv.queue) > 0 {
		conv.running = true
		go convWorker()
	}
}

func convWorker() {
	for {
		conv.Lock()
		if len(conv.queue) == 0 {
			conv.running, conv.cur, conv.cancel = false, nil, nil
			conv.Unlock()
			invalidate()
			return
		}
		e := conv.queue[0]
		conv.queue = conv.queue[1:]
		ctx, cancel := context.WithCancel(context.Background())
		job := &convJob{queueEntry: e, Step: "Hazırlanıyor", Started: time.Now().Unix()}
		conv.cur, conv.cancel = job, cancel
		conv.Unlock()

		msg, err := runJob(ctx, job, e)
		cancel()
		res := convResult{Kind: e.Kind, Path: e.Path, Title: e.Title, OK: err == nil, Msg: msg, Time: time.Now().Unix()}
		if err != nil {
			res.Msg = err.Error()
		}
		conv.Lock()
		conv.results = append(conv.results, res)
		if len(conv.results) > 200 {
			conv.results = conv.results[len(conv.results)-200:]
		}
		if err == nil && e.Kind == "convert" {
			for i := range conv.items {
				if conv.items[i].Path == e.Path {
					conv.items[i].Status = "done"
				}
			}
		}
		conv.Unlock()
		invalidate()
	}
}

// runJob: bir iş çökerse (panik) tüm portal kapanmasın; iş hata olarak kaydedilir, sıradaki devam eder.
func runJob(ctx context.Context, job *convJob, e queueEntry) (msg string, err error) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("PANİK (dönüştürme: %s): %v\n%s", e.Path, r, debug.Stack())
			err = fmt.Errorf("beklenmeyen hata: %v", r)
		}
	}()
	if e.Kind == "poster" {
		return makePoster(ctx, job)
	}
	return convertOne(ctx, job)
}

func fmtBytes(n uint64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%d MB", n>>20)
	}
	return fmt.Sprintf("%d KB", n>>10)
}

func setStep(job *convJob, s string) {
	conv.Lock()
	job.Step = s
	conv.Unlock()
}

func hasNVENC(ff string) bool {
	conv.Lock()
	n := conv.nvenc
	conv.Unlock()
	if n != 0 {
		return n > 0
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tc := exec.CommandContext(ctx, ff, "-hide_banner", "-nostdin", "-loglevel", "error",
		"-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.5", "-c:v", "h264_nvenc", "-f", "null", "-")
	noWindow(tc)
	err := tc.Run()
	res := -1
	if err == nil {
		res = 1
	}
	conv.Lock()
	conv.nvenc = res
	conv.Unlock()
	return res > 0
}

func subSuffix(lang string) string {
	l := strings.ToLower(strings.TrimSpace(lang))
	switch {
	case isTurkishLang(l):
		return "tr"
	case l == "eng" || l == "en":
		return "en"
	case l == "" || l == "und":
		return "altyazi"
	}
	return l
}

// originalsPaths: orijinalin taşınacağı klasör ve _Orijinaller kök klasörü.
func originalsPaths(rel, abs string) (dir, root string) {
	if strings.HasPrefix(rel, "+") {
		id := strings.SplitN(rel[1:], "/", 2)[0]
		if src := findSource(id); src != nil {
			r, _ := filepath.Rel(src.Path, filepath.Dir(abs))
			root = filepath.Join(src.Path, "_Orijinaller")
			return filepath.Join(root, r), root
		}
	}
	r, _ := filepath.Rel(baseDir, filepath.Dir(abs))
	root = filepath.Join(baseDir, "_Orijinaller")
	return filepath.Join(root, r), root
}

// cleanEmptyUp: taşıma başarısız olunca boş kalan _Orijinaller alt klasörlerini geri siler.
func cleanEmptyUp(dir, stop string) {
	for dir != stop && len(dir) > len(stop) {
		if os.Remove(dir) != nil { // boş değilse ya da silinemiyorsa dur
			return
		}
		dir = filepath.Dir(dir)
	}
}

// renameRetry: Windows'ta dosya açıkken (ör. biri izlerken) yeniden adlandırma reddedilir; kısa süre dener.
func renameRetry(from, to string, tries int, wait time.Duration) error {
	var err error
	for i := 0; i < tries; i++ {
		if err = os.Rename(from, to); err == nil {
			return nil
		}
		if !fileExists(from) {
			return err
		}
		time.Sleep(wait)
	}
	return err
}

// moveLater: orijinal şu an açık olduğu için taşınamadıysa, kapanınca (en çok 24 saat boyunca 30 sn'de bir
// deneyerek) _Orijinaller'e taşır. Orijinal ".mp4" ise yeni "(web)" kopya asıl adına döndürülür.
func moveLater(abs, moved, final, wantFinal string) {
	safeGo("orijinal taşıma", func() {
		for i := 0; i < 2880; i++ {
			time.Sleep(30 * time.Second)
			if !fileExists(abs) {
				return
			}
			os.MkdirAll(filepath.Dir(moved), 0o755)
			if err := os.Rename(abs, moved); err == nil {
				if !strings.EqualFold(final, wantFinal) && !fileExists(wantFinal) {
					os.Rename(final, wantFinal)
				}
				invalidate()
				log.Printf("Orijinal taşındı: %s", abs)
				return
			}
		}
		log.Printf("Orijinal taşınamadı (24 saat denendi): %s", abs)
	})
}

func convertOne(ctx context.Context, job *convJob) (string, error) {
	abs, _, ok := resolve(job.Path)
	if !ok {
		return "", errors.New("dosya bulunamadı")
	}
	st, err := os.Stat(abs)
	if err != nil {
		return "", errors.New("dosya bulunamadı")
	}
	ff := findBin("ffmpeg")
	if ff == "" {
		return "", errors.New("ffmpeg bulunamadı (Program klasörünü kontrol et)")
	}
	setStep(job, "İnceleniyor")
	pi := probeCached(job.Path, abs, st.Size(), st.ModTime().Unix())
	ext := strings.ToLower(filepath.Ext(abs))
	status, vCopy, aCopy := plan(pi, ext)
	if status == "ok" {
		return "Zaten uygun, dokunulmadı", nil
	}
	if status != "remux" && status != "transcode" {
		return "", errors.New("bu dosya dönüştürülemiyor (" + status + ")")
	}
	dir := filepath.Dir(abs)
	base := stem(filepath.Base(abs))

	// Başlamadan boş yer denetimi: yeni dosya yazılırken orijinal de diskte durur
	if free, _, ok := diskFree(dir); ok {
		need := uint64(st.Size())*11/10 + 512<<20
		if free < need {
			return "", fmt.Errorf("Diskte yeterli yer yok (gerekli yaklaşık %s, boş %s)", fmtBytes(need), fmtBytes(free))
		}
	}

	// 1) Gömülü yazı altyazılarını .srt olarak çıkar
	nsubs := 0
	if len(pi.SubsText) > 0 {
		setStep(job, "Altyazılar çıkarılıyor")
		used := map[string]int{}
		for _, s := range pi.SubsText {
			suf := subSuffix(s.Lang)
			used[suf]++
			if used[suf] > 1 {
				suf += strconv.Itoa(used[suf])
			}
			out := filepath.Join(dir, base+"."+suf+".srt")
			if fileExists(out) {
				continue
			}
			c := exec.CommandContext(ctx, ff, "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
				"-i", abs, "-map", fmt.Sprintf("0:%d", s.Stream), "-c:s", "srt", out)
			noWindow(c)
			if err := c.Run(); err != nil {
				os.Remove(out)
				if ctx.Err() != nil {
					return "", errors.New("durduruldu")
				}
				continue
			}
			nsubs++
		}
	}

	// 2) Telefon tarayıcısına uygun MP4 üret
	tmp := filepath.Join(dir, base+".donusuyor.mp4")
	args := []string{"-hide_banner", "-nostdin", "-y", "-i", abs, "-map", fmt.Sprintf("0:%d", pi.VStream)}
	if pi.AStream >= 0 {
		args = append(args, "-map", fmt.Sprintf("0:%d", pi.AStream))
	}
	gpu := false
	if vCopy {
		args = append(args, "-c:v", "copy")
	} else {
		vf := []string{}
		if pi.H > 1088 {
			vf = append(vf, "scale=-2:1080")
		}
		if pi.hdr() {
			// HDR10/HLG → SDR: tonemap olmadan 8-bit'e inen HDR görüntü soluk görünür
			vf = append(vf,
				"zscale=tin="+pi.ColorTrc+":min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100",
				"format=gbrpf32le",
				"zscale=p=bt709",
				"tonemap=tonemap=hable:desat=0",
				"zscale=t=bt709:m=bt709:r=tv")
		}
		vf = append(vf, "format=yuv420p")
		args = append(args, "-vf", strings.Join(vf, ","))
		if pi.hdr() {
			args = append(args, "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709")
		}
		if hasNVENC(ff) {
			gpu = true
			args = append(args, "-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-profile:v", "high")
		} else {
			args = append(args, "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-profile:v", "high")
		}
	}
	if pi.AStream >= 0 {
		if aCopy {
			args = append(args, "-c:a", "copy")
		} else {
			args = append(args, "-c:a", "aac", "-b:a", "192k", "-ac", "2")
		}
	}
	args = append(args, "-sn", "-dn", "-map_chapters", "-1", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", tmp)
	switch {
	case vCopy && aCopy:
		setStep(job, "Hızlı düzeltme (kalite kaybı yok)")
	case vCopy:
		setStep(job, "Ses dönüştürülüyor")
	case gpu:
		setStep(job, "Dönüştürülüyor (ekran kartı)")
	default:
		setStep(job, "Dönüştürülüyor (işlemci)")
	}
	if err := runFF(ctx, ff, args, pi.Dur, job); err != nil {
		os.Remove(tmp)
		return "", err
	}

	// 3) Orijinali _Orijinaller klasörüne al, yenisini yerine koy
	setStep(job, "Bitiriliyor")
	origDir, origRoot := originalsPaths(job.Path, abs)
	os.MkdirAll(origDir, 0o755)
	moved := uniquePath(origDir, filepath.Base(abs))
	final := filepath.Join(dir, base+".mp4")
	wantFinal := final
	if err := renameRetry(abs, moved, 5, 2*time.Second); err != nil {
		// Orijinal açık (biri izliyor olabilir). Yeni dosyayı yan yana bırak, orijinali kapanınca otomatik taşı.
		cleanEmptyUp(origDir, origRoot)
		if strings.EqualFold(abs, final) || fileExists(final) {
			final = uniquePath(dir, base+" (web).mp4")
		}
		if err2 := os.Rename(tmp, final); err2 != nil {
			os.Remove(tmp)
			return "", fmt.Errorf("yeni dosya kaydedilemedi: %v", err2)
		}
		moveLater(abs, moved, final, wantFinal)
		return "Dönüştürüldü. Orijinal şu an açık (izleniyor olabilir), kapanınca kendiliğinden _Orijinaller'e taşınacak. O zamana kadar listede yalnız yeni dosya görünür", nil
	}
	if fileExists(final) {
		final = uniquePath(dir, base+".mp4")
	}
	if err := os.Rename(tmp, final); err != nil {
		os.Rename(moved, abs)
		os.Remove(tmp)
		return "", fmt.Errorf("yeni dosya kaydedilemedi: %v", err)
	}
	msg := "Tamam"
	if nsubs > 0 {
		msg += fmt.Sprintf(" · %d altyazı çıkarıldı", nsubs)
	}
	if pi.SubsImg > 0 {
		msg += fmt.Sprintf(" · %d resim altyazı çıkarılamadı", pi.SubsImg)
	}
	return msg, nil
}

type tailBuf struct{ lines []string }

func (t *tailBuf) add(s string) {
	if strings.TrimSpace(s) == "" {
		return
	}
	t.lines = append(t.lines, s)
	if len(t.lines) > 15 {
		t.lines = t.lines[1:]
	}
}
func (t *tailBuf) last(n int) string {
	if len(t.lines) < n {
		n = len(t.lines)
	}
	return strings.Join(t.lines[len(t.lines)-n:], " | ")
}

func runFF(ctx context.Context, ff string, args []string, dur float64, job *convJob) error {
	cmd := exec.CommandContext(ctx, ff, args...)
	noWindow(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("ffmpeg başlatılamadı: %v", err)
	}
	bindChild(cmd) // portal kapanırsa dönüştürme de durur (arkada sahipsiz kalmaz)
	var tail tailBuf
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		sc := bufio.NewScanner(stderr)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			tail.add(sc.Text())
		}
	}()
	sc := bufio.NewScanner(stdout)
	var t, speed float64
	for sc.Scan() {
		k, v, ok := strings.Cut(sc.Text(), "=")
		if !ok {
			continue
		}
		switch k {
		case "out_time_us", "out_time_ms":
			if n, err := strconv.ParseFloat(v, 64); err == nil && n > 0 {
				t = n / 1e6
			}
		case "speed":
			speed, _ = strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(v), "x"), 64)
		case "progress":
			conv.Lock()
			if dur > 0 {
				job.Pct = math.Min(100, 100*t/dur)
				if speed > 0 {
					job.Eta = math.Max(0, (dur-t)/speed)
				}
			}
			job.Speed = speed
			conv.Unlock()
		}
	}
	wg.Wait()
	err = cmd.Wait()
	if ctx.Err() != nil {
		return errors.New("durduruldu")
	}
	if err != nil {
		return fmt.Errorf("ffmpeg hatası: %s", tail.last(3))
	}
	return nil
}

// ---------- Afiş üretme ----------

func makePoster(ctx context.Context, job *convJob) (string, error) {
	abs, _, ok := resolve(job.Path)
	if !ok {
		return "", errors.New("dosya bulunamadı")
	}
	if !fileExists(abs) {
		// Bu arada MP4'e dönüştürülmüş olabilir
		alt := strings.TrimSuffix(abs, filepath.Ext(abs)) + ".mp4"
		if !fileExists(alt) {
			return "", errors.New("dosya bulunamadı")
		}
		abs = alt
		job.Path = strings.TrimSuffix(job.Path, filepath.Ext(job.Path)) + ".mp4"
	}
	if fileExists(job.Target) {
		return "Afiş zaten var", nil
	}
	ff := findBin("ffmpeg")
	if ff == "" {
		return "", errors.New("ffmpeg bulunamadı")
	}
	st, err := os.Stat(abs)
	if err != nil {
		return "", errors.New("dosya bulunamadı")
	}
	setStep(job, "Afiş hazırlanıyor")
	pi := probeCached(job.Path, abs, st.Size(), st.ModTime().Unix())
	at := 60.0
	if pi.Dur > 0 {
		at = math.Min(pi.Dur*0.15, 600)
	}
	tmp := job.Target + ".tmp.jpg"
	c := exec.CommandContext(ctx, ff, "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-ss", strconv.FormatFloat(at, 'f', 1, 64), "-i", abs, "-frames:v", "1", "-update", "1",
		"-vf", "scale=-2:540", "-q:v", "3", tmp)
	noWindow(c)
	if out, err := c.CombinedOutput(); err != nil || !fileExists(tmp) {
		os.Remove(tmp)
		if ctx.Err() != nil {
			return "", errors.New("durduruldu")
		}
		return "", fmt.Errorf("afiş çıkarılamadı: %s", strings.TrimSpace(string(out)))
	}
	if err := os.Rename(tmp, job.Target); err != nil {
		os.Remove(tmp)
		return "", err
	}
	return "Afiş hazır", nil
}

// ---------- HTTP ----------

var (
	origMu    sync.Mutex
	origSize  int64
	origStamp time.Time
)

func originalsSize() int64 {
	origMu.Lock()
	defer origMu.Unlock()
	if time.Since(origStamp) < 15*time.Second {
		return origSize
	}
	var total int64
	dirs := []string{filepath.Join(baseDir, "_Orijinaller")}
	for _, s := range getSettings().Sources {
		dirs = append(dirs, filepath.Join(s.Path, "_Orijinaller"))
	}
	for _, d := range dirs {
		filepath.WalkDir(d, func(p string, e fs.DirEntry, err error) error {
			if err == nil && !e.IsDir() {
				if info, err := e.Info(); err == nil {
					total += info.Size()
				}
			}
			return nil
		})
	}
	origSize, origStamp = total, time.Now()
	return total
}

func handleConvStatus(w http.ResponseWriter, r *http.Request) {
	conv.Lock()
	items := append([]convItem{}, conv.items...)
	var cur *convJob
	if conv.cur != nil {
		c := *conv.cur
		cur = &c
	}
	q := append([]queueEntry{}, conv.queue...)
	res := []convResult{}
	for i := len(conv.results) - 1; i >= 0 && len(res) < 40; i-- {
		res = append(res, conv.results[i])
	}
	st := map[string]any{"probing": conv.probing, "probed": conv.probed, "total": conv.total, "nvenc": conv.nvenc}
	conv.Unlock()
	st["ffmpeg"] = findBin("ffmpeg") != ""
	st["ffprobe"] = findBin("ffprobe") != ""
	st["items"], st["queue"], st["current"], st["results"] = items, q, cur, res
	st["originals"] = originalsSize()
	st["originals_dir"] = filepath.Join(baseDir, "_Orijinaller")
	writeJSON(w, st)
}

func handleConvScan(w http.ResponseWriter, r *http.Request) {
	if findBin("ffprobe") == "" {
		http.Error(w, "ffprobe bulunamadı. Program klasörü portal klasöründe olmalı.", 400)
		return
	}
	startProbe()
	writeJSON(w, map[string]any{"ok": true})
}

func handleConvStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Paths []string `json:"paths"`
		All   bool     `json:"all"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		http.Error(w, "geçersiz istek", 400)
		return
	}
	want := map[string]bool{}
	for _, p := range req.Paths {
		want[p] = true
	}
	conv.Lock()
	var entries []queueEntry
	for _, it := range conv.items {
		if (req.All || want[it.Path]) && (it.Status == "remux" || it.Status == "transcode") {
			entries = append(entries, queueEntry{Kind: "convert", Path: it.Path, Title: it.Title})
		}
	}
	conv.Unlock()
	enqueue(entries...)
	writeJSON(w, map[string]any{"queued": len(entries)})
}

func handleConvCancel(w http.ResponseWriter, r *http.Request) {
	conv.Lock()
	conv.queue = nil
	if conv.cancel != nil {
		conv.cancel()
	}
	conv.Unlock()
	writeJSON(w, map[string]any{"ok": true})
}

func handleConvPosters(w http.ResponseWriter, r *http.Request) {
	lib := getLibrary(true)
	var entries []queueEntry
	for _, f := range lib.Films {
		if f.Poster == "" && f.abs != "" {
			entries = append(entries, queueEntry{Kind: "poster", Path: f.Path, Title: f.Title,
				Target: filepath.Join(filepath.Dir(f.abs), stem(filepath.Base(f.abs))+".jpg")})
		}
	}
	for _, s := range lib.Series {
		if s.Poster == "" && len(s.topDirs) > 0 && len(s.Episodes) > 0 {
			e := s.Episodes[0]
			entries = append(entries, queueEntry{Kind: "poster", Path: e.Path, Title: s.Name,
				Target: filepath.Join(s.topDirs[0], "poster.jpg")})
		}
	}
	enqueue(entries...)
	writeJSON(w, map[string]any{"queued": len(entries)})
}
