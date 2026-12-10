//go:build windows

package main

import (
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel32                     = syscall.NewLazyDLL("kernel32.dll")
	user32                       = syscall.NewLazyDLL("user32.dll")
	procSetThreadExecState       = kernel32.NewProc("SetThreadExecutionState")
	procGetDiskFreeSpaceExW      = kernel32.NewProc("GetDiskFreeSpaceExW")
	procGetLogicalDrives         = kernel32.NewProc("GetLogicalDrives")
	procGetDriveTypeW            = kernel32.NewProc("GetDriveTypeW")
	procGetUserDefaultUILanguage = kernel32.NewProc("GetUserDefaultUILanguage")
	procGetConsoleWindow         = kernel32.NewProc("GetConsoleWindow")
	procCreateJobObjectW         = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
	procShowWindow               = user32.NewProc("ShowWindow")
	procIsIconic                 = user32.NewProc("IsIconic")
	procEnumWindows              = user32.NewProc("EnumWindows")
	procGetWindowTextW           = user32.NewProc("GetWindowTextW")
	procGetClassNameW            = user32.NewProc("GetClassNameW")
	procIsWindowVisible          = user32.NewProc("IsWindowVisible")
	procSetForegroundWindow      = user32.NewProc("SetForegroundWindow")
	procPostMessageW             = user32.NewProc("PostMessageW")
	procMessageBoxW              = user32.NewProc("MessageBoxW")
	awakeCh                      = make(chan bool, 4)

	findMu  sync.Mutex
	findHit uintptr
	// findCB: portalın uygulama penceresini arar (yalnızca bir kez oluşturulur). lParam 1 ise bulduklarının
	// hepsine kapat mesajı gönderir. Başlık sayfanın <title>'ından gelir; eşleştiyse sayfa gerçekten yüklenmiştir.
	findCB = syscall.NewCallback(func(h, closeAll uintptr) uintptr {
		if !isAppWindow(h) {
			return 1
		}
		if closeAll != 0 {
			procPostMessageW.Call(h, 0x0010, 0, 0) // WM_CLOSE
			return 1
		}
		findHit = h
		return 0
	})
)

// isAppTitle: uygulama penceresinin başlığı tam olarak sayfa başlığıdır ("Anchorbox" ya da
// "Filmler · Anchorbox"). Normal tarayıcı pencereleri sona " - Brave" / " - Google Chrome" ekler; onlar
// eşleşmez, yani kişisel tarayıcıdaki bir portal sekmesine asla dokunulmaz.
func isAppTitle(t string) bool {
	return t == "Anchorbox" || strings.HasSuffix(t, " · Anchorbox")
}

func isAppWindow(h uintptr) bool {
	if v, _, _ := procIsWindowVisible.Call(h); v == 0 {
		return false
	}
	cls := make([]uint16, 64)
	n, _, _ := procGetClassNameW.Call(h, uintptr(unsafe.Pointer(&cls[0])), 64)
	if n == 0 || !strings.HasPrefix(syscall.UTF16ToString(cls[:n]), "Chrome_WidgetWin") {
		return false
	}
	buf := make([]uint16, 256)
	n, _, _ = procGetWindowTextW.Call(h, uintptr(unsafe.Pointer(&buf[0])), 256)
	return n > 0 && isAppTitle(syscall.UTF16ToString(buf[:n]))
}

func findAppWindow() uintptr {
	findMu.Lock()
	defer findMu.Unlock()
	findHit = 0
	procEnumWindows.Call(findCB, 0)
	return findHit
}

// closeAppWindows: portal kapanırken açık uygulama pencerelerini de kapatır (yoksa "siteye ulaşılamıyor" kalır).
func closeAppWindows() {
	findMu.Lock()
	defer findMu.Unlock()
	procEnumWindows.Call(findCB, 1)
}

// focusAppWindow: uygulama penceresi açıksa öne getirir (simge durumundaysa geri açar; büyütülmüşse öyle kalır).
func focusAppWindow() bool {
	h := findAppWindow()
	if h == 0 {
		return false
	}
	if ic, _, _ := procIsIconic.Call(h); ic != 0 {
		procShowWindow.Call(h, 9) // SW_RESTORE
	}
	procSetForegroundWindow.Call(h)
	return true
}

// waitAppWindow: portal sayfası uygulama penceresinde gerçekten görünene kadar bekler (ilk açılışta Chrome yeni
// profilini hazırlarken 10–15 sn sürebilir). Görünce pencereyi öne getirir ve true döner.
func waitAppWindow(timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if focusAppWindow() {
			return true
		}
		time.Sleep(400 * time.Millisecond)
	}
	return false
}

// hasConsole: program bir konsol penceresine bağlı mı (konsolsuz derlemede ve kısayoldan açılışta değil).
func hasConsole() bool {
	h, _, _ := procGetConsoleWindow.Call()
	return h != 0
}

// messageBox: Windows ileti kutusu; dönüş değeri tıklanan düğme (6 = Evet).
func messageBox(text string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("Anchorbox")
	r, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags|0x00010000|0x00040000) // MB_SETFOREGROUND|MB_TOPMOST
	return int(r)
}

func alertBox(text string) { messageBox(text, 0x10) } // MB_ICONERROR

// noWindow: ffmpeg gibi konsol programları portal konsolsuz çalışırken her seferinde siyah pencere açmasın.
func noWindow(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
}

type jobBasicLimit struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobExtLimit struct {
	Basic                 jobBasicLimit
	IO                    [6]uint64
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

// childJob: portal kapanınca (tepsiden, Görev Yöneticisi'nden ya da çökme) uzun süren ffmpeg dönüştürmeleri
// arkada sahipsiz kalıp diski yazmaya devam etmesin diye "iş nesnesi"; tutamacı kapanınca içindekiler de kapanır.
var childJob = sync.OnceValue(func() uintptr {
	j, _, _ := procCreateJobObjectW.Call(0, 0)
	if j == 0 {
		return 0
	}
	var info jobExtLimit
	info.Basic.LimitFlags = 0x2000 // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if r, _, _ := procSetInformationJobObject.Call(j, 9, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info)); r == 0 {
		syscall.CloseHandle(syscall.Handle(j))
		return 0
	}
	return j
})

// bindChild: başlatılmış bir alt süreci portalın ömrüne bağlar (bkz. childJob).
func bindChild(c *exec.Cmd) {
	j := childJob()
	if j == 0 || c.Process == nil {
		return
	}
	h, err := syscall.OpenProcess(0x0100|0x0001, false, uint32(c.Process.Pid)) // PROCESS_SET_QUOTA|PROCESS_TERMINATE
	if err != nil {
		return
	}
	procAssignProcessToJobObject.Call(j, uintptr(h))
	syscall.CloseHandle(h)
}

// setMulticastLoop: Windows'ta IP_MULTICAST_LOOP alıcı soketi etkiler; Go bunu kapatır ve portal aynı makineden
// gelen mDNS sorularını duymaz. Açınca laptopun kendisi de anchorbox.local adını çözebilir.
func setMulticastLoop(c *net.UDPConn) {
	if rc, err := c.SyscallConn(); err == nil {
		rc.Control(func(fd uintptr) {
			syscall.SetsockoptInt(syscall.Handle(fd), syscall.IPPROTO_IP, syscall.IP_MULTICAST_LOOP, 1)
		})
	}
}

// appBrowser: "--app" (adres çubuğu olmayan uygulama penceresi) kipini destekleyen bir tarayıcı bulur.
func appBrowser() string {
	pf, pf86, la := os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LOCALAPPDATA")
	for _, c := range []string{
		filepath.Join(pf86, `Microsoft\Edge\Application\msedge.exe`), filepath.Join(pf, `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(pf, `Google\Chrome\Application\chrome.exe`), filepath.Join(pf86, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(la, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(pf, `BraveSoftware\Brave-Browser\Application\brave.exe`), filepath.Join(la, `BraveSoftware\Brave-Browser\Application\brave.exe`),
		filepath.Join(la, `Vivaldi\Application\vivaldi.exe`),
	} {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func init() {
	// SetThreadExecutionState iş parçacığına bağlıdır; ayrı bir OS iş parçacığında tutuyoruz.
	go func() {
		runtime.LockOSThread()
		for on := range awakeCh {
			flags := uintptr(0x80000000) // ES_CONTINUOUS
			if on {
				flags |= 0x00000001 // ES_SYSTEM_REQUIRED
			}
			procSetThreadExecState.Call(flags)
		}
	}()
}

func setKeepAwake(on bool) {
	select {
	case awakeCh <- on:
	default:
	}
}

func diskFree(path string) (free, total uint64, ok bool) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return 0, 0, false
	}
	r, _, _ := procGetDiskFreeSpaceExW.Call(uintptr(unsafe.Pointer(p)), uintptr(unsafe.Pointer(&free)), uintptr(unsafe.Pointer(&total)), 0)
	return free, total, r != 0
}

// sysLangTR: Windows arayüz dili Türkçe mi (yeni kurulumda klasör adları buna göre seçilir).
func sysLangTR() bool {
	l, _, _ := procGetUserDefaultUILanguage.Call()
	return l&0x3ff == 0x1f
}

// driveRemovable: USB bellek gibi çıkarılabilir sürücü mü (DRIVE_REMOVABLE = 2).
func driveRemovable(root string) bool {
	p, err := syscall.UTF16PtrFromString(root)
	if err != nil {
		return false
	}
	t, _, _ := procGetDriveTypeW.Call(uintptr(unsafe.Pointer(p)))
	return t == 2
}

func listDrives() []string {
	r, _, _ := procGetLogicalDrives.Call()
	var out []string
	for i := 0; i < 26; i++ {
		if r&(1<<uint(i)) != 0 {
			out = append(out, string(rune('A'+i))+":\\")
		}
	}
	return out
}
