package main

// Sabit ad (mDNS, RFC 6762): telefonlar laptopun IP adresi değişse bile http://anchorbox.local:PORT ile
// bağlanabilsin. Yalnızca bu adlar için A (IPv4) sorularını yanıtlar (eski ad gemiportali.local da: eski kısayollar bozulmasın).
// iPhone .local adlarını her zaman çözer; Android'de sürüme/tarayıcıya bağlıdır. Ağ arayüzleri 30 sn'de bir
// yeniden taranır: Wi-Fi sonradan bağlansa ya da IP değişse yanıtlayıcı kendini yeniler.

import (
	"encoding/binary"
	"log"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var mdnsNames = []string{"anchorbox.local", "gemiportali.local"}

var (
	mdnsOn   int32 // en az bir arayüzde dinleniyorsa 1
	mdnsMu   sync.Mutex
	mdnsLive = map[string]*mdnsConn{} // arayüz adı → dinleyici
)

type mdnsConn struct {
	c    *net.UDPConn
	nets []*net.IPNet // bu arayüzün IPv4 ağları (soru hangi ağdan geldiyse o ağdaki adresimizi veririz)
	sig  string       // adres değişikliğini fark etmek için
}

var mdnsGroup = &net.UDPAddr{IP: net.IPv4(224, 0, 0, 251), Port: 5353}

func startMDNS() {
	logged := false
	for {
		n := mdnsScan()
		if n > 0 && !logged {
			log.Printf("Sabit adres hazır: http://%s:%d", mdnsNames[0], listenPort)
			logged = true
		}
		time.Sleep(30 * time.Second)
	}
}

// mdnsScan: uygun arayüzlerde dinleyici açar, adresi değişenleri yeniler; etkin dinleyici sayısını döndürür.
func mdnsScan() int {
	ifaces, _ := net.Interfaces()
	seen := map[string]bool{}
	for i := range ifaces {
		ifc := ifaces[i]
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 || ifc.Flags&net.FlagMulticast == 0 || virtualIface(ifc.Name) {
			continue
		}
		var nets []*net.IPNet
		var sig []string
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			if ipn, ok := a.(*net.IPNet); ok {
				if ip4 := ipn.IP.To4(); ip4 != nil && !ip4.IsLoopback() && !ip4.IsLinkLocalUnicast() && !vpnIP(ip4) {
					nets = append(nets, &net.IPNet{IP: ip4, Mask: ipn.Mask})
					sig = append(sig, ipn.String())
				}
			}
		}
		if len(nets) == 0 {
			continue
		}
		seen[ifc.Name] = true
		s := strings.Join(sig, ",")
		mdnsMu.Lock()
		old := mdnsLive[ifc.Name]
		mdnsMu.Unlock()
		if old != nil && old.sig == s {
			continue
		}
		if old != nil {
			old.c.Close() // adres değişti: eski dinleyiciyi kapat, yenisi aşağıda açılır
		}
		c, err := net.ListenMulticastUDP("udp4", &ifc, mdnsGroup)
		if err != nil {
			mdnsMu.Lock()
			delete(mdnsLive, ifc.Name)
			mdnsMu.Unlock()
			log.Printf("mDNS: %s arayüzünde dinlenemedi: %v", ifc.Name, err)
			continue
		}
		setMulticastLoop(c)
		mc := &mdnsConn{c: c, nets: nets, sig: s}
		mdnsMu.Lock()
		mdnsLive[ifc.Name] = mc
		mdnsMu.Unlock()
		name := ifc.Name
		safeGo("mDNS "+name, func() { mdnsServe(name, mc) })
		// açılışta bir kez duyur: telefonların önbelleğindeki eski adres hemen güncellensin
		for _, nm := range mdnsNames {
			mc.c.WriteToUDP(mdnsAnswer(0, nets[0].IP, false, 1, nm), mdnsGroup)
		}
	}
	mdnsMu.Lock()
	for name, mc := range mdnsLive {
		if !seen[name] {
			mc.c.Close()
			delete(mdnsLive, name)
		}
	}
	n := len(mdnsLive)
	mdnsMu.Unlock()
	if n > 0 {
		atomic.StoreInt32(&mdnsOn, 1)
	} else {
		atomic.StoreInt32(&mdnsOn, 0)
	}
	return n
}

func mdnsServe(name string, mc *mdnsConn) {
	buf := make([]byte, 1500)
	for {
		n, src, err := mc.c.ReadFromUDP(buf)
		if err != nil {
			mdnsMu.Lock()
			if mdnsLive[name] == mc {
				delete(mdnsLive, name)
			}
			mdnsMu.Unlock()
			return
		}
		id, qu, qtype, qname, ok := mdnsQuery(buf[:n])
		if !ok || src.IP.To4() == nil {
			continue
		}
		var ip net.IP
		for _, nw := range mc.nets {
			if nw.Contains(src.IP) {
				ip = nw.IP
				break
			}
		}
		if ip == nil {
			continue // soru bu arayüzün ağından gelmedi (aynı paketi başka dinleyici yanıtlar)
		}
		legacy := src.Port != 5353 // eski tip tek seferlik sorgu: doğrudan soran adrese, kimliğiyle yanıtlanır
		resp := mdnsAnswer(id, ip, legacy, qtype, qname)
		if legacy || qu {
			mc.c.WriteToUDP(resp, src)
		} else {
			mc.c.WriteToUDP(resp, mdnsGroup)
		}
	}
}

// mdnsQuery: paket bizim adımız için A, AAAA ya da ANY sorusu içeriyorsa ok=true. qu: "yanıtı tek noktaya gönder" biti.
func mdnsQuery(p []byte) (id uint16, qu bool, qtype uint16, qname string, ok bool) {
	if len(p) < 12 {
		return
	}
	id = binary.BigEndian.Uint16(p[0:2])
	if binary.BigEndian.Uint16(p[2:4])&0x8000 != 0 {
		return // yanıt paketi, soru değil
	}
	qd := int(binary.BigEndian.Uint16(p[4:6]))
	off := 12
	for i := 0; i < qd && i < 32; i++ {
		name, next, good := mdnsReadName(p, off)
		if !good || next+4 > len(p) {
			return
		}
		qt := binary.BigEndian.Uint16(p[next:])
		qclass := binary.BigEndian.Uint16(p[next+2:])
		off = next + 4
		cls := qclass & 0x7fff
		for _, nm := range mdnsNames {
			if strings.EqualFold(name, nm) && (qt == 1 || qt == 28 || qt == 255) && (cls == 1 || cls == 255) {
				return id, qclass&0x8000 != 0, qt, nm, true
			}
		}
	}
	return id, false, 0, "", false
}

func mdnsReadName(p []byte, off int) (string, int, bool) {
	var labels []string
	next, jumped, hops := 0, false, 0
	for {
		if off >= len(p) {
			return "", 0, false
		}
		l := int(p[off])
		switch {
		case l == 0:
			if !jumped {
				next = off + 1
			}
			return strings.Join(labels, "."), next, true
		case l&0xC0 == 0xC0: // sıkıştırma işaretçisi
			if off+1 >= len(p) || hops > 16 {
				return "", 0, false
			}
			if !jumped {
				next = off + 2
			}
			off = int(binary.BigEndian.Uint16(p[off:]) & 0x3FFF)
			jumped = true
			hops++
		case l&0xC0 != 0:
			return "", 0, false
		default:
			if off+1+l > len(p) {
				return "", 0, false
			}
			labels = append(labels, string(p[off+1:off+1+l]))
			off += 1 + l
		}
	}
}

func mdnsEncodeName(n string) []byte {
	var b []byte
	for _, l := range strings.Split(n, ".") {
		b = append(b, byte(len(l)))
		b = append(b, l...)
	}
	return append(b, 0)
}

// mdnsAnswer: A sorusuna A kaydı (+ ek bölümde NSEC), AAAA sorusuna yalnızca NSEC ile yanıt verir.
// NSEC "bu adın yalnızca IPv4 adresi var" demektir; yoksa telefonlar/Windows IPv6 yanıtını saniyelerce bekler.
func mdnsAnswer(id uint16, ip net.IP, legacy bool, qtype uint16, qname string) []byte {
	name := mdnsEncodeName(qname)
	class, ttl := uint16(0x8001), uint32(120) // 0x8001: IN + önbelleği temizle (bu ad yalnızca bizim)
	if legacy {
		class, ttl = 1, 10
	}
	rr := func(b []byte, typ uint16, rdata []byte) []byte {
		b = append(b, name...)
		b = binary.BigEndian.AppendUint16(b, typ)
		b = binary.BigEndian.AppendUint16(b, class)
		b = binary.BigEndian.AppendUint32(b, ttl)
		b = binary.BigEndian.AppendUint16(b, uint16(len(rdata)))
		return append(b, rdata...)
	}
	nsec := append(append([]byte{}, name...), 0, 1, 0x40) // sonraki ad = kendisi; tür bitmap'i: yalnızca A (tür 1)
	var qd, an, ar uint16 = 0, 1, 0
	if legacy {
		qd = 1
	}
	if qtype != 28 {
		ar = 1
	}
	b := make([]byte, 12, 128)
	if legacy {
		binary.BigEndian.PutUint16(b[0:], id)
	}
	binary.BigEndian.PutUint16(b[2:], 0x8400) // yanıt + yetkili
	binary.BigEndian.PutUint16(b[4:], qd)
	binary.BigEndian.PutUint16(b[6:], an)
	binary.BigEndian.PutUint16(b[10:], ar)
	if legacy {
		b = append(b, name...)
		b = binary.BigEndian.AppendUint16(b, qtype)
		b = binary.BigEndian.AppendUint16(b, 1)
	}
	if qtype == 28 {
		return rr(b, 47, nsec) // IPv6 yok
	}
	b = rr(b, 1, ip.To4()) // A
	return rr(b, 47, nsec) // ek bölüm: IPv6 yok
}
