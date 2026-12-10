// rsrc: exe'ye gömülecek Windows kaynak dosyasını (.syso: simge + sürüm bilgisi) üretir.
// Yalnızca standart kütüphane. Go, paket klasöründeki *_windows_amd64.syso dosyasını derlemede kendiliğinden ekler.
//
//	go run ./tools/rsrc -ico app.ico -ver 2.6 -out rsrc_windows_amd64.syso
package main

import (
	"bytes"
	"encoding/binary"
	"flag"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

type res struct {
	typ, id uint16
	data    []byte
}

func main() {
	ico := flag.String("ico", "app.ico", "simge dosyası")
	ver := flag.String("ver", "1.0", "sürüm (ör. 2.6)")
	out := flag.String("out", "rsrc_windows_amd64.syso", "çıktı")
	flag.Parse()
	b, err := os.ReadFile(*ico)
	if err != nil || len(b) < 6 {
		fail("simge okunamadı: %v", err)
	}
	n := int(binary.LittleEndian.Uint16(b[4:]))
	var list []res
	grp := new(bytes.Buffer)
	binary.Write(grp, binary.LittleEndian, []uint16{0, 1, uint16(n)})
	for i := 0; i < n; i++ {
		e := b[6+16*i : 22+16*i]
		size, off := binary.LittleEndian.Uint32(e[8:]), binary.LittleEndian.Uint32(e[12:])
		if int(off)+int(size) > len(b) {
			fail("simge bozuk")
		}
		list = append(list, res{3, uint16(i + 1), b[off : off+size]}) // RT_ICON
		grp.Write(e[:12])                                             // en, boy, renk, ayrılmış, düzlem, bit, boyut
		binary.Write(grp, binary.LittleEndian, uint16(i+1))
	}
	list = append(list, res{14, 1, grp.Bytes()})   // RT_GROUP_ICON
	list = append(list, res{16, 1, version(*ver)}) // RT_VERSION
	if err := os.WriteFile(*out, coff(list), 0o644); err != nil {
		fail("yazılamadı: %v", err)
	}
	fmt.Printf("yazıldı: %s (%d simge, sürüm %s)\n", *out, n, *ver)
}

func fail(f string, a ...any) { fmt.Fprintf(os.Stderr, f+"\n", a...); os.Exit(1) }

func u16z(s string) []byte {
	w := append(utf16.Encode([]rune(s)), 0)
	b := make([]byte, 2*len(w))
	for i, c := range w {
		binary.LittleEndian.PutUint16(b[2*i:], c)
	}
	return b
}

func pad4(b *bytes.Buffer) {
	for b.Len()%4 != 0 {
		b.WriteByte(0)
	}
}

// vnode: VS_VERSIONINFO ağacındaki bir düğüm (uzunluk, değer uzunluğu, tür, ad, değer, çocuklar).
func vnode(key string, typ uint16, value []byte, valueLen uint16, children ...[]byte) []byte {
	b := new(bytes.Buffer)
	b.Write(make([]byte, 6))
	b.Write(u16z(key))
	pad4(b)
	b.Write(value)
	for _, c := range children {
		pad4(b)
		b.Write(c)
	}
	out := b.Bytes()
	binary.LittleEndian.PutUint16(out[0:], uint16(len(out)))
	binary.LittleEndian.PutUint16(out[2:], valueLen)
	binary.LittleEndian.PutUint16(out[4:], typ)
	return out
}

func version(v string) []byte {
	var p [4]uint16
	for i, s := range strings.SplitN(v, ".", 4) {
		x, _ := strconv.Atoi(s)
		p[i] = uint16(x)
	}
	ms, ls := uint32(p[0])<<16|uint32(p[1]), uint32(p[2])<<16|uint32(p[3])
	fixed := new(bytes.Buffer)
	binary.Write(fixed, binary.LittleEndian, []uint32{0xFEEF04BD, 0x00010000, ms, ls, ms, ls, 0x3F, 0, 0x00040004, 1, 0, 0, 0})
	full := fmt.Sprintf("%d.%d.%d.%d", p[0], p[1], p[2], p[3])
	str := func(k, val string) []byte { return vnode(k, 1, u16z(val), uint16(len([]rune(val))+1)) }
	table := vnode("041F04B0", 1, nil, 0,
		str("CompanyName", "Anchorbox"),
		str("FileDescription", "Anchorbox - offline media & file sharing"),
		str("FileVersion", full),
		str("InternalName", "Anchorbox"),
		str("LegalCopyright", "MIT License"),
		str("OriginalFilename", "Anchorbox.exe"),
		str("ProductName", "Anchorbox"),
		str("ProductVersion", v))
	tr := make([]byte, 4)
	binary.LittleEndian.PutUint32(tr, 0x04B0041F) // Türkçe, Unicode
	return vnode("VS_VERSION_INFO", 0, fixed.Bytes(), uint16(fixed.Len()),
		vnode("StringFileInfo", 1, nil, 0, table),
		vnode("VarFileInfo", 1, nil, 0, vnode("Translation", 0, tr, 4)))
}

// coff: .rsrc bölümlü tek bölümlük COFF nesnesi (Windows kaynak dizini: tür → kimlik → dil → veri).
func coff(list []res) []byte {
	sort.Slice(list, func(i, j int) bool {
		if list[i].typ != list[j].typ {
			return list[i].typ < list[j].typ
		}
		return list[i].id < list[j].id
	})
	var types []uint16
	byType := map[uint16][]res{}
	for _, r := range list {
		if len(byType[r.typ]) == 0 {
			types = append(types, r.typ)
		}
		byType[r.typ] = append(byType[r.typ], r)
	}
	dirSize := func(n int) int { return 16 + 8*n }
	// yerleşim: kök dizin, tür dizinleri, dil dizinleri, veri girdileri, veriler
	off := dirSize(len(types))
	typeOff := map[uint16]int{}
	for _, t := range types {
		typeOff[t] = off
		off += dirSize(len(byType[t]))
	}
	langOff := make([]int, len(list))
	for i := range list {
		langOff[i] = off
		off += dirSize(1)
	}
	entryOff := make([]int, len(list))
	for i := range list {
		entryOff[i] = off
		off += 16
	}
	dataOff := make([]int, len(list))
	for i, r := range list {
		off = (off + 7) &^ 7
		dataOff[i] = off
		off += len(r.data)
	}
	sec := make([]byte, (off+7)&^7)
	le := binary.LittleEndian
	dir := func(at, n int) {
		le.PutUint16(sec[at+14:], uint16(n)) // kimlikli girdi sayısı
	}
	dir(0, len(types))
	for i, t := range types {
		le.PutUint32(sec[16+8*i:], uint32(t))
		le.PutUint32(sec[16+8*i+4:], uint32(typeOff[t])|0x80000000)
	}
	idx := 0
	var relocs []uint32
	for _, t := range types {
		rs := byType[t]
		dir(typeOff[t], len(rs))
		for j, r := range rs {
			at := typeOff[t] + 16 + 8*j
			le.PutUint32(sec[at:], uint32(r.id))
			le.PutUint32(sec[at+4:], uint32(langOff[idx])|0x80000000)
			dir(langOff[idx], 1)
			le.PutUint32(sec[langOff[idx]+16:], 0x041F) // Türkçe
			le.PutUint32(sec[langOff[idx]+20:], uint32(entryOff[idx]))
			le.PutUint32(sec[entryOff[idx]:], uint32(dataOff[idx])) // bölüm içi adres (yeniden konumlandırılır)
			le.PutUint32(sec[entryOff[idx]+4:], uint32(len(r.data)))
			relocs = append(relocs, uint32(entryOff[idx]))
			copy(sec[dataOff[idx]:], r.data)
			idx++
		}
	}
	const hdr, sh = 20, 40
	relOff := hdr + sh + len(sec)
	symOff := relOff + 10*len(relocs)
	out := new(bytes.Buffer)
	binary.Write(out, le, struct {
		Machine                  uint16
		Sections                 uint16
		Time, SymPtr, Syms       uint32
		OptSize, Characteristics uint16
	}{0x8664, 1, 0, uint32(symOff), 1, 0, 0})
	name := [8]byte{'.', 'r', 's', 'r', 'c'}
	binary.Write(out, le, struct {
		Name                                  [8]byte
		VSize, VAddr, RawSize, RawPtr, RelPtr uint32
		LinePtr                               uint32
		NReloc, NLine                         uint16
		Characteristics                       uint32
	}{name, 0, 0, uint32(len(sec)), hdr + sh, uint32(relOff), 0, uint16(len(relocs)), 0, 0x40000040})
	out.Write(sec)
	for _, r := range relocs {
		binary.Write(out, le, r)         // adres
		binary.Write(out, le, uint32(0)) // sembol: .rsrc
		binary.Write(out, le, uint16(3)) // IMAGE_REL_AMD64_ADDR32NB
	}
	out.Write(name[:])
	binary.Write(out, le, uint32(0)) // değer
	binary.Write(out, le, int16(1))  // bölüm 1
	binary.Write(out, le, uint16(0)) // tür
	out.WriteByte(3)                 // IMAGE_SYM_CLASS_STATIC
	out.WriteByte(0)                 // ek sembol yok
	binary.Write(out, le, uint32(4)) // boş dizgi tablosu
	return out.Bytes()
}
