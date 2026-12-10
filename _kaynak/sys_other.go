//go:build !windows

package main

import (
	"net"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
)

func waitAppWindow(timeout time.Duration) bool { return false }
func focusAppWindow() bool                     { return false }
func findAppWindow() uintptr                   { return 0 }
func closeAppWindows()                         {}
func hasConsole() bool                         { return true }
func alertBox(text string)                     {}
func noWindow(c *exec.Cmd)                     {}
func bindChild(c *exec.Cmd)                    {}
func startTray() bool                          { return false }
func trayNotify(title, text string)            {}
func trayRemove()                              {}

func setKeepAwake(on bool) {}

func diskFree(path string) (free, total uint64, ok bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, false
	}
	return st.Bavail * uint64(st.Bsize), st.Blocks * uint64(st.Bsize), true
}

func listDrives() []string { return []string{"/"} }

func driveRemovable(root string) bool { return false }

func sysLangTR() bool { return strings.HasPrefix(os.Getenv("LANG"), "tr") }

func setMulticastLoop(c *net.UDPConn) {
	if rc, err := c.SyscallConn(); err == nil {
		rc.Control(func(fd uintptr) { syscall.SetsockoptInt(int(fd), syscall.IPPROTO_IP, syscall.IP_MULTICAST_LOOP, 1) })
	}
}

func appBrowser() string { return "" }
