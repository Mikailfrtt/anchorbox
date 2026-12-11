//go:build windows

package main

// Bildirim alanı (saat yanındaki) çapa simgesi. Portal konsolsuz derlenir (-H=windowsgui); siyah pencere yoktur.
// Simgeye tıklamak portal penceresini açar, sağ tık menüsünden portal kapatılır.

import (
	_ "embed"
	"encoding/binary"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

//go:embed app.ico
var appIco []byte

var (
	shell32                      = syscall.NewLazyDLL("shell32.dll")
	procShellNotifyIconW         = shell32.NewProc("Shell_NotifyIconW")
	procGetModuleHandleW         = kernel32.NewProc("GetModuleHandleW")
	procRegisterClassExW         = user32.NewProc("RegisterClassExW")
	procCreateWindowExW          = user32.NewProc("CreateWindowExW")
	procDefWindowProcW           = user32.NewProc("DefWindowProcW")
	procGetMessageW              = user32.NewProc("GetMessageW")
	procTranslateMessage         = user32.NewProc("TranslateMessage")
	procDispatchMessageW         = user32.NewProc("DispatchMessageW")
	procCreatePopupMenu          = user32.NewProc("CreatePopupMenu")
	procAppendMenuW              = user32.NewProc("AppendMenuW")
	procSetMenuDefaultItem       = user32.NewProc("SetMenuDefaultItem")
	procTrackPopupMenu           = user32.NewProc("TrackPopupMenu")
	procDestroyMenu              = user32.NewProc("DestroyMenu")
	procGetCursorPos             = user32.NewProc("GetCursorPos")
	procRegisterWindowMessageW   = user32.NewProc("RegisterWindowMessageW")
	procCreateIconFromResourceEx = user32.NewProc("CreateIconFromResourceEx")
	procGetSystemMetrics         = user32.NewProc("GetSystemMetrics")
	procSetProcessDPIAware       = user32.NewProc("SetProcessDPIAware")
)

const (
	wmTray              = 0x8000 + 1 // WM_APP+1
	wmEndSession        = 0x0016
	wmLButtonUp         = 0x0202
	wmRButtonUp         = 0x0205
	ninBalloonUserClick = 0x0405
	nimAdd              = 0
	nimModify           = 1
	nimDelete           = 2
	nifMessage          = 0x01
	nifIcon             = 0x02
	nifTip              = 0x04
	nifInfo             = 0x10

	menuOpen   = 1
	menuFolder = 2
	menuQuit   = 3
)

type notifyIconData struct {
	CbSize           uint32
	HWnd             uintptr
	UID              uint32
	UFlags           uint32
	UCallbackMessage uint32
	HIcon            uintptr
	SzTip            [128]uint16
	DwState          uint32
	DwStateMask      uint32
	SzInfo           [256]uint16
	UVersion         uint32
	SzInfoTitle      [64]uint16
	DwInfoFlags      uint32
	GUIDItem         [16]byte
	HBalloonIcon     uintptr
}

type wndClassEx struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   uintptr
	Icon       uintptr
	Cursor     uintptr
	Background uintptr
	MenuName   *uint16
	ClassName  *uint16
	IconSm     uintptr
}

type winMsg struct {
	HWnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	X, Y    int32
	Private uint32
}

var tray struct {
	hwnd           uintptr
	icon, big      uintptr
	taskbarCreated uintptr
	mu             sync.Mutex
	tip            string
	quitting       int32
}

func putW(dst []uint16, s string) {
	u, _ := syscall.UTF16FromString(s)
	if len(u) > len(dst) {
		u = u[:len(dst)]
		u[len(u)-1] = 0
	}
	copy(dst, u)
}

func wptr(s string) uintptr {
	p, _ := syscall.UTF16PtrFromString(s)
	return uintptr(unsafe.Pointer(p))
}

// icoHandle: gömülü app.ico'dan istenen boyuta en uygun resmi (PNG) seçip Windows simgesi yapar.
func icoHandle(size int) uintptr {
	d := appIco
	if len(d) < 6 {
		return 0
	}
	best, bestW := -1, 0
	for i := 0; i < int(binary.LittleEndian.Uint16(d[4:])) && 6+16*(i+1) <= len(d); i++ {
		w := int(d[6+16*i])
		if w == 0 {
			w = 256
		}
		if (w >= size && (bestW < size || w < bestW)) || (bestW < size && w > bestW) {
			best, bestW = i, w
		}
	}
	if best < 0 {
		return 0
	}
	e := d[6+16*best:]
	n, off := binary.LittleEndian.Uint32(e[8:]), binary.LittleEndian.Uint32(e[12:])
	if n == 0 || uint64(off)+uint64(n) > uint64(len(d)) {
		return 0
	}
	h, _, _ := procCreateIconFromResourceEx.Call(uintptr(unsafe.Pointer(&d[off])), uintptr(n), 1, 0x00030000, uintptr(size), uintptr(size), 0)
	return h
}

func trayNID(flags uint32) notifyIconData {
	var n notifyIconData
	n.CbSize = uint32(unsafe.Sizeof(n))
	n.HWnd = tray.hwnd
	n.UID = 1
	n.UFlags = flags
	n.UCallbackMessage = wmTray
	n.HIcon = tray.icon
	return n
}

func shellNotify(op uintptr, n *notifyIconData) bool {
	r, _, _ := procShellNotifyIconW.Call(op, uintptr(unsafe.Pointer(n)))
	return r != 0
}

// trayTip: fareyle simgenin üstüne gelince görünen yazı (telefonların bağlanacağı adres dahil).
func trayTip() string {
	t := L("Anchorbox çalışıyor", "Anchorbox is running")
	if a := lanAddrs(); len(a) > 0 {
		t += L("\nTelefon: ", "\nPhone: ") + a[0].URL
	}
	return t
}

func trayAdd() bool {
	tip := trayTip()
	tray.mu.Lock()
	tray.tip = tip
	tray.mu.Unlock()
	n := trayNID(nifMessage | nifIcon | nifTip)
	putW(n.SzTip[:], tip)
	return shellNotify(nimAdd, &n) || shellNotify(nimModify, &n)
}

// trayNotify: simgeden çıkan Windows bildirimi (Windows 11'de sağ altta).
func trayNotify(title, text string) {
	if tray.hwnd == 0 {
		return
	}
	n := trayNID(nifInfo)
	putW(n.SzInfoTitle[:], title)
	putW(n.SzInfo[:], text)
	n.DwInfoFlags = 0x04 | 0x20 // NIIF_USER | NIIF_LARGE_ICON
	n.HBalloonIcon = tray.big
	shellNotify(nimModify, &n)
}

// trayRemove: çıkarken simgeyi hemen kaldırır (yoksa fare üstüne gelene kadar hayalet simge kalır).
func trayRemove() {
	if tray.hwnd == 0 {
		return
	}
	n := trayNID(0)
	shellNotify(nimDelete, &n)
}

func trayProc(hwnd, msg, wp, lp uintptr) uintptr {
	switch {
	case msg == wmTray:
		switch lp & 0xFFFF {
		case wmLButtonUp, ninBalloonUserClick:
			go showPortal(false)
		case wmRButtonUp:
			trayMenu(hwnd)
		}
		return 0
	case tray.taskbarCreated != 0 && msg == tray.taskbarCreated: // Explorer yeniden başladı: simgeyi geri koy
		trayAdd()
		return 0
	case msg == wmEndSession && wp != 0:
		log.Printf("Windows kapanıyor; portal kapandı")
		trayRemove()
		kiwixStop()
		os.Exit(0)
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, msg, wp, lp)
	return r
}

func trayMenu(hwnd uintptr) {
	m, _, _ := procCreatePopupMenu.Call()
	if m == 0 {
		return
	}
	defer procDestroyMenu.Call(m)
	procAppendMenuW.Call(m, 0, menuOpen, wptr(L("Anchorbox'u aç", "Open Anchorbox")))
	procSetMenuDefaultItem.Call(m, menuOpen, 0)
	if a := lanAddrs(); len(a) > 0 {
		procAppendMenuW.Call(m, 1, 0, wptr(L("Telefon adresi: ", "Phone address: ")+strings.TrimPrefix(a[0].URL, "http://"))) // MF_GRAYED
	} else {
		procAppendMenuW.Call(m, 1, 0, wptr(L("Ağa bağlı değil (Wi-Fi / hotspot)", "Not on a network (Wi-Fi / hotspot)")))
	}
	procAppendMenuW.Call(m, 0, menuFolder, wptr(L("Portal klasörünü aç", "Open portal folder")))
	procAppendMenuW.Call(m, 0x800, 0, 0) // MF_SEPARATOR
	procAppendMenuW.Call(m, 0, menuQuit, wptr(L("Portalı kapat", "Quit Anchorbox")))
	var pt struct{ X, Y int32 }
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	procSetForegroundWindow.Call(hwnd)                                                                      // menü dışına tıklayınca kapanabilsin diye gerekli
	cmd, _, _ := procTrackPopupMenu.Call(m, 0x0100|0x0080|0x0002, uintptr(pt.X), uintptr(pt.Y), 0, hwnd, 0) // TPM_RETURNCMD|TPM_NONOTIFY|TPM_RIGHTBUTTON
	procPostMessageW.Call(hwnd, 0, 0, 0)                                                                    // WM_NULL
	switch cmd {
	case menuOpen:
		go showPortal(false)
	case menuFolder:
		c := exec.Command("explorer.exe", baseDir)
		if c.Start() == nil {
			go c.Wait()
		}
	case menuQuit:
		go trayQuit()
	}
}

func trayQuit() {
	if !atomic.CompareAndSwapInt32(&tray.quitting, 0, 1) {
		return // onay kutusu zaten açık
	}
	r := messageBox(L("Portal kapatılsın mı?\n\nTelefonlardan ve tabletlerden bağlı olanların bağlantısı kesilir. "+
		"Yeniden açmak için masaüstündeki Anchorbox simgesine çift tıkla.",
		"Quit Anchorbox?\n\nPhones and tablets will be disconnected. Double-click the Anchorbox icon on the desktop to start it again."), 0x04|0x20|0x100) // MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2
	if r != 6 { // IDYES
		atomic.StoreInt32(&tray.quitting, 0)
		return
	}
	quitPortal("tepsi menüsü → Portalı kapat", true)
}

// startTray: simgeyi kurar; kendi iş parçacığında Windows ileti döngüsünü çalıştırır.
func startTray() bool {
	ready := make(chan bool, 1)
	go func() {
		runtime.LockOSThread()
		procSetProcessDPIAware.Call() // simge ve menü yüksek ölçeklemede bulanık olmasın
		hinst, _, _ := procGetModuleHandleW.Call(0)
		cls, _ := syscall.UTF16PtrFromString("AnchorboxTepsi")
		wc := wndClassEx{WndProc: syscall.NewCallback(trayProc), Instance: hinst, ClassName: cls}
		wc.Size = uint32(unsafe.Sizeof(wc))
		if r, _, _ := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc))); r == 0 {
			ready <- false
			return
		}
		h, _, _ := procCreateWindowExW.Call(0, uintptr(unsafe.Pointer(cls)), wptr("Anchorbox"), 0, 0, 0, 0, 0, 0, 0, hinst, 0)
		if h == 0 {
			ready <- false
			return
		}
		tray.hwnd = h
		tray.taskbarCreated, _, _ = procRegisterWindowMessageW.Call(wptr("TaskbarCreated"))
		sm, _, _ := procGetSystemMetrics.Call(49) // SM_CXSMICON
		lg, _, _ := procGetSystemMetrics.Call(11) // SM_CXICON
		tray.icon, tray.big = icoHandle(int(sm)), icoHandle(int(lg))
		ok := trayAdd()
		for i := 0; !ok && i < 30; i++ { // oturum açılışında görev çubuğu henüz hazır olmayabilir
			time.Sleep(2 * time.Second)
			ok = trayAdd()
		}
		ready <- ok
		var m winMsg
		for {
			r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
			if int32(r) <= 0 {
				return
			}
			procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
			procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
		}
	}()
	ok := <-ready
	if ok {
		go func() { // ağ değişince (Wi-Fi ↔ hotspot) fare yazısındaki adres güncel kalsın
			for range time.Tick(30 * time.Second) {
				tip := trayTip()
				tray.mu.Lock()
				changed := tip != tray.tip
				tray.tip = tip
				tray.mu.Unlock()
				if changed {
					n := trayNID(nifTip)
					putW(n.SzTip[:], tip)
					shellNotify(nimModify, &n)
				}
			}
		}()
		trayFirstHint()
	}
	return ok
}

// trayFirstHint: ilk üç açılışta simgenin nerede olduğunu bir bildirimle söyler (Windows 11 yeni simgeleri
// "^" okunun altına gizler).
func trayFirstHint() {
	p := filepath.Join(dataDir, "tepsi_ipucu.txt")
	b, _ := os.ReadFile(p)
	n, _ := strconv.Atoi(strings.TrimSpace(string(b)))
	if n >= 3 {
		return
	}
	os.WriteFile(p, []byte(strconv.Itoa(n+1)), 0o644)
	trayNotify(L("Anchorbox çalışıyor", "Anchorbox is running"), L("Portal saatin yanındaki çapa simgesinde. "+
		"Tıkla: pencereyi aç. Sağ tık: kapat. Simge görünmüyorsa ^ okuna bak.",
		"It lives in the anchor icon next to the clock. Click: open the window. Right-click: quit. If you can't see it, click the ^ arrow."))
}
