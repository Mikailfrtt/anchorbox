package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type Photo struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	Mtime int64  `json:"mtime"`
}

type PhotoAlbum struct {
	Name   string  `json:"name"`
	Mtime  int64   `json:"mtime"`
	Photos []Photo `json:"photos"`
}

// .webp ve .gif de listelenir (tarayıcılar gösterir; küçük resim yapılamazsa orijinal sunulur)
var photoExt = setOf(".jpg", ".jpeg", ".png", ".gif", ".webp")

func scanPhotos() []PhotoAlbum {
	albums := map[string]*PhotoAlbum{}
	var order []string
	for _, rt := range sectionRoots(dirPhotos) {
		byDir, dirs := collect(rt)
		for _, d := range dirs {
			name := strings.ReplaceAll(folderLabel(rt, d), "/", " · ")
			if name == "" {
				name = "Genel"
			}
			for _, f := range byDir[d] {
				if !photoExt[f.ext] {
					continue
				}
				a, ok := albums[name]
				if !ok {
					a = &PhotoAlbum{Name: name}
					albums[name] = a
					order = append(order, name)
				}
				a.Photos = append(a.Photos, Photo{Path: f.rel, Name: f.name, Size: f.size, Mtime: f.mtime})
				if f.mtime > a.Mtime {
					a.Mtime = f.mtime
				}
			}
		}
	}
	var out []PhotoAlbum
	for _, n := range order {
		a := albums[n]
		sort.Slice(a.Photos, func(i, j int) bool { return natLess(a.Photos[i].Name, a.Photos[j].Name) })
		out = append(out, *a)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Mtime > out[j].Mtime })
	return out
}

// ---------- Önizleme (küçük resim) ----------

var thumbSem = make(chan struct{}, 2)

var (
	errNoSpace  = errors.New("önizleme için disk alanı yok")
	errTooLarge = errors.New("resim çok büyük")
	// thumbFail: çözülemeyen dosyalar (bozuk, aşırı büyük) her istekte/taramada yeniden denenmez
	thumbFail sync.Map
	thumbMade int32
)

const (
	maxThumbPixels    = 100_000_000 // bundan büyük resimler çözülmez (bellek koruması)
	maxThumbPixelsPNG = 50_000_000  // PNG piksel başına 4 bayt tutar, sınır daha düşük
	thumbCacheMax     = 2 << 30     // önizleme önbelleği tavanı: 2 GB
)

func handleThumb(w http.ResponseWriter, r *http.Request) {
	relp := strings.TrimPrefix(r.URL.Path, "/thumb/")
	abs, sec, ok := resolve(relp)
	if !ok || !photoExt[strings.ToLower(filepath.Ext(abs))] {
		http.NotFound(w, r)
		return
	}
	if !canRead(accessOf(r), sec) {
		http.Error(w, "Şifre gerekli", 403)
		return
	}
	size := 400
	if r.URL.Query().Get("s") == "1600" {
		size = 1600
	}
	st, err := os.Stat(abs)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	cache := thumbPath(abs, st, size)
	if _, err := os.Stat(cache); err != nil {
		if _, bad := thumbFail.Load(cache); bad {
			serveFile(w, r, abs, sec, false)
			return
		}
		if err := makeThumb(abs, cache, size); err != nil {
			if !errors.Is(err, errNoSpace) && !errors.Is(err, os.ErrNotExist) {
				thumbFail.Store(cache, true)
			}
			serveFile(w, r, abs, sec, false) // önizleme yapılamazsa orijinali gönder
			return
		}
	}
	w.Header().Set("Cache-Control", "max-age=604800")
	serveFile(w, r, cache, "", false)
}

// canonicalPath: büyük/küçük harf, 8.3 kısa ad ve symlink farklarını tek yola indirger.
// Önbellek anahtarı bundan türetilir; aynı dosya farklı yazımlarla istenip önbelleği şişiremez.
func canonicalPath(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		p = r
	}
	return strings.ToLower(p)
}

func thumbPath(abs string, st os.FileInfo, size int) string {
	h := sha1.Sum([]byte(fmt.Sprintf("%s|%d|%d|%d", canonicalPath(abs), st.Size(), st.ModTime().UnixNano(), size)))
	return filepath.Join(dataDir, "onizleme", hex.EncodeToString(h[:10])+".jpg")
}

// pruneThumbCache: önizleme önbelleği tavanı aşarsa en eski dosyalardan başlayarak siler.
func pruneThumbCache() {
	dir := filepath.Join(dataDir, "onizleme")
	ents, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	type fi struct {
		p    string
		size int64
		mt   time.Time
	}
	var all []fi
	var total int64
	for _, e := range ents {
		if e.IsDir() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		p := filepath.Join(dir, e.Name())
		if strings.HasSuffix(e.Name(), ".tmp") { // yarım kalmış geçici dosya
			if time.Since(info.ModTime()) > time.Hour {
				os.Remove(p)
			}
			continue
		}
		all = append(all, fi{p, info.Size(), info.ModTime()})
		total += info.Size()
	}
	if total <= thumbCacheMax {
		return
	}
	sort.Slice(all, func(i, j int) bool { return all[i].mt.Before(all[j].mt) })
	target := int64(thumbCacheMax) * 8 / 10
	for _, f := range all {
		if total <= target {
			break
		}
		if os.Remove(f.p) == nil {
			total -= f.size
		}
	}
	log.Printf("Önizleme önbelleği temizlendi (%d MB kaldı)", total>>20)
}

func makeThumb(src, dst string, max int) error {
	thumbSem <- struct{}{}
	defer func() { <-thumbSem }()
	if _, err := os.Stat(dst); err == nil {
		return nil
	}
	if free, _, ok := diskFree(dataDir); ok && free < uint64(getSettings().MinFreeGB)<<30 {
		return errNoSpace
	}
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	// Önce yalnızca başlıktaki boyuta bak: birkaç bayt'lık sahte resim gigabaytlarca bellek isteyemesin
	cfg, format, err := image.DecodeConfig(bufio.NewReaderSize(f, 1<<16))
	if err != nil {
		return err
	}
	px := int64(cfg.Width) * int64(cfg.Height)
	limit := int64(maxThumbPixels)
	if format == "png" {
		limit = maxThumbPixelsPNG
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || px > limit {
		return errTooLarge
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	orient := 1
	ext := strings.ToLower(filepath.Ext(src))
	if ext == ".jpg" || ext == ".jpeg" {
		orient = readOrientation(f)
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return err
		}
	}
	img, _, err := image.Decode(bufio.NewReaderSize(f, 1<<16))
	if err != nil {
		return err
	}
	out := applyOrientation(downscale(img, max), orient)
	os.MkdirAll(filepath.Dir(dst), 0o755)
	tmp := dst + "." + randHex(3) + ".tmp" // aynı anda iki istek aynı geçici dosyaya yazmasın
	o, err := os.Create(tmp)
	if err != nil {
		return err
	}
	err = jpeg.Encode(o, out, &jpeg.Options{Quality: 82})
	o.Close()
	if err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dst); err != nil {
		os.Remove(tmp)
		return err
	}
	if atomic.AddInt32(&thumbMade, 1)%200 == 0 {
		safeGo("önbellek temizliği", pruneThumbCache)
	}
	return nil
}

var warming int32

// warmThumbs: arka planda eksik küçük önizlemeleri hazırlar (galeri gemide hızlı açılsın).
func warmThumbs(lib *Library) {
	if !atomic.CompareAndSwapInt32(&warming, 0, 1) {
		return
	}
	defer atomic.StoreInt32(&warming, 0)
	for _, a := range lib.Photos {
		for _, p := range a.Photos {
			abs, _, ok := resolve(p.Path)
			if !ok {
				continue
			}
			st, err := os.Stat(abs)
			if err != nil {
				continue
			}
			cache := thumbPath(abs, st, 400)
			if _, err := os.Stat(cache); err == nil {
				continue
			}
			if _, bad := thumbFail.Load(cache); bad {
				continue
			}
			if err := makeThumb(abs, cache, 400); err != nil {
				if errors.Is(err, errNoSpace) {
					return // disk dolu: hazırlamayı bırak
				}
				if !errors.Is(err, os.ErrNotExist) {
					thumbFail.Store(cache, true)
				}
			}
		}
	}
}

func fitSize(w, h, max int) (int, int) {
	nw, nh := w, h
	if w >= h && w > max {
		nw, nh = max, int(math.Round(float64(h)*float64(max)/float64(w)))
	} else if h > w && h > max {
		nw, nh = int(math.Round(float64(w)*float64(max)/float64(h))), max
	}
	if nw < 1 {
		nw = 1
	}
	if nh < 1 {
		nh = 1
	}
	return nw, nh
}

func downscale(src image.Image, maxSide int) *image.RGBA {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	nw, nh := fitSize(w, h, maxSide)
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	if yc, ok := src.(*image.YCbCr); ok {
		for y := 0; y < nh; y++ {
			sy0 := b.Min.Y + y*h/nh
			sy1 := b.Min.Y + (y+1)*h/nh
			if sy1 <= sy0 {
				sy1 = sy0 + 1
			}
			stY := max(1, (sy1-sy0)/8)
			for x := 0; x < nw; x++ {
				sx0 := b.Min.X + x*w/nw
				sx1 := b.Min.X + (x+1)*w/nw
				if sx1 <= sx0 {
					sx1 = sx0 + 1
				}
				stX := max(1, (sx1-sx0)/8)
				var ys, cbs, crs, n uint32
				for sy := sy0; sy < sy1; sy += stY {
					for sx := sx0; sx < sx1; sx += stX {
						yi := yc.YOffset(sx, sy)
						ci := yc.COffset(sx, sy)
						ys += uint32(yc.Y[yi])
						cbs += uint32(yc.Cb[ci])
						crs += uint32(yc.Cr[ci])
						n++
					}
				}
				rr, gg, bb := color.YCbCrToRGB(uint8(ys/n), uint8(cbs/n), uint8(crs/n))
				i := dst.PixOffset(x, y)
				dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = rr, gg, bb, 255
			}
		}
		return dst
	}
	for y := 0; y < nh; y++ {
		sy0 := b.Min.Y + y*h/nh
		sy1 := b.Min.Y + (y+1)*h/nh
		if sy1 <= sy0 {
			sy1 = sy0 + 1
		}
		stY := max(1, (sy1-sy0)/4)
		for x := 0; x < nw; x++ {
			sx0 := b.Min.X + x*w/nw
			sx1 := b.Min.X + (x+1)*w/nw
			if sx1 <= sx0 {
				sx1 = sx0 + 1
			}
			stX := max(1, (sx1-sx0)/4)
			var r, g, bl, n uint64
			for sy := sy0; sy < sy1; sy += stY {
				for sx := sx0; sx < sx1; sx += stX {
					cr, cg, cb, ca := src.At(sx, sy).RGBA()
					// saydam pikselleri beyaz zemine oturt
					r += uint64(cr) + uint64(0xffff-ca)
					g += uint64(cg) + uint64(0xffff-ca)
					bl += uint64(cb) + uint64(0xffff-ca)
					n++
				}
			}
			i := dst.PixOffset(x, y)
			dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = uint8(min(65535, r/n)>>8), uint8(min(65535, g/n)>>8), uint8(min(65535, bl/n)>>8), 255
		}
	}
	return dst
}

// readOrientation: JPEG içindeki EXIF yön bilgisini okur (1–8).
func readOrientation(rd io.Reader) int {
	br := bufio.NewReader(rd)
	var soi [2]byte
	if _, err := io.ReadFull(br, soi[:]); err != nil || soi[0] != 0xFF || soi[1] != 0xD8 {
		return 1
	}
	for i := 0; i < 32; i++ {
		b, err := br.ReadByte()
		if err != nil || b != 0xFF {
			return 1
		}
		m, err := br.ReadByte()
		for err == nil && m == 0xFF {
			m, err = br.ReadByte()
		}
		if err != nil || m == 0xDA || m == 0xD9 {
			return 1
		}
		var lb [2]byte
		if _, err := io.ReadFull(br, lb[:]); err != nil {
			return 1
		}
		l := int(lb[0])<<8 | int(lb[1])
		if l < 2 {
			return 1
		}
		if m != 0xE1 {
			if _, err := br.Discard(l - 2); err != nil {
				return 1
			}
			continue
		}
		seg := make([]byte, l-2)
		if _, err := io.ReadFull(br, seg); err != nil {
			return 1
		}
		if len(seg) > 14 && string(seg[:6]) == "Exif\x00\x00" {
			return exifOrientation(seg[6:])
		}
	}
	return 1
}

func exifOrientation(t []byte) int {
	if len(t) < 8 {
		return 1
	}
	var bo binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return 1
	}
	off := int(bo.Uint32(t[4:8]))
	if off < 8 || off+2 > len(t) {
		return 1
	}
	n := int(bo.Uint16(t[off:]))
	for i := 0; i < n && i < 512; i++ {
		e := off + 2 + i*12
		if e+12 > len(t) {
			break
		}
		if bo.Uint16(t[e:]) == 0x0112 {
			v := int(bo.Uint16(t[e+8:]))
			if v >= 1 && v <= 8 {
				return v
			}
			return 1
		}
	}
	return 1
}

func applyOrientation(img *image.RGBA, o int) *image.RGBA {
	if o <= 1 || o > 8 {
		return img
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	var dst *image.RGBA
	if o >= 5 {
		dst = image.NewRGBA(image.Rect(0, 0, h, w))
	} else {
		dst = image.NewRGBA(image.Rect(0, 0, w, h))
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var dx, dy int
			switch o {
			case 2:
				dx, dy = w-1-x, y
			case 3:
				dx, dy = w-1-x, h-1-y
			case 4:
				dx, dy = x, h-1-y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = h-1-y, x
			case 7:
				dx, dy = h-1-y, w-1-x
			case 8:
				dx, dy = y, w-1-x
			}
			dst.SetRGBA(dx, dy, img.RGBAAt(b.Min.X+x, b.Min.Y+y))
		}
	}
	return dst
}
