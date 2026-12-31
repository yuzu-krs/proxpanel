package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf16"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/yuzu-krs/proxpanel/internal/service"
)

const runKey = `Software\Microsoft\Windows\CurrentVersion\Run`
const runName = "Proxpanel"

type loginStartup struct {
	keyPath string
	command string
}

// The installer owns this one per-user registration. Development builds,
// temporary data directories and other instances must not take it over.
func newLoginStartup(dataDir, listen, externalListen, runtimeMode string) service.LoginStartup {
	exe, err := os.Executable()
	if err != nil {
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	installDir := filepath.Join(home, "proxpanel")
	if !strings.EqualFold(exe, filepath.Join(installDir, "proxpanel.exe")) ||
		!strings.EqualFold(dataDir, filepath.Join(installDir, "data")) {
		return nil
	}
	// Windows supplies a different working directory at sign-in. Keep the
	// absolute data path and explicit listeners. The desktop icon opens the UI.
	return &loginStartup{keyPath: runKey, command: windows.ComposeCommandLine([]string{
		exe, "all-in-one", "--data-dir", dataDir, "--listen", listen,
		"--external-api-listen=" + externalListen, "--runtime", runtimeMode,
	})}
}

func (s *loginStartup) Enabled() (bool, error) {
	k, err := registry.OpenKey(registry.CURRENT_USER, s.keyPath, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer k.Close()
	command, _, err := k.GetStringValue(runName)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	return command == s.command, err
}

func (s *loginStartup) SetEnabled(enabled bool) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, s.keyPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if enabled {
		if len(utf16.Encode([]rune(s.command))) > 260 {
			return fmt.Errorf("Proxpanel startup command exceeds the Windows Run limit")
		}
		return k.SetStringValue(runName, s.command)
	}
	err = k.DeleteValue(runName)
	if errors.Is(err, registry.ErrNotExist) {
		return nil
	}
	return err
}
