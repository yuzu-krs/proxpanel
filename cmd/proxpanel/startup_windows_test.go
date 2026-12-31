package main

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func TestLoginRegistration(t *testing.T) {
	// Exercise the Windows registry with a disposable test key, outside Run.
	testPath := `Software\ProxpanelTest-` + uuid.NewString()
	key, existed, err := registry.CreateKey(registry.CURRENT_USER, testPath, registry.QUERY_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	defer key.Close()
	if existed {
		t.Fatal("test key already in use")
	}
	defer func() {
		if err := registry.DeleteKey(registry.CURRENT_USER, testPath); err != nil {
			t.Error(err)
		}
	}()
	startup := &loginStartup{keyPath: testPath, command: windows.ComposeCommandLine([]string{
		`C:\Example User\proxpanel.exe`, "all-in-one", "--data-dir", `C:\Example User\data`,
	})}
	for _, enabled := range []bool{false, true, true, false, false} {
		if err := startup.SetEnabled(enabled); err != nil {
			t.Fatal(err)
		}
		got, err := startup.Enabled()
		if err != nil || got != enabled {
			t.Fatalf("got %v; want %v, err %v", got, enabled, err)
		}
		if enabled {
			value, _, err := key.GetStringValue(runName)
			if err != nil || !strings.Contains(value, `"C:\Example User\data"`) {
				t.Fatalf("data directory missing: %v", err)
			}
		}
	}
	startup.command = strings.Repeat("a", 261)
	if startup.SetEnabled(true) == nil {
		t.Fatal("accepted oversized command")
	}
	if newLoginStartup(filepath.Join(t.TempDir(), "data"), "127.0.0.1:8080", "", "auto") != nil {
		t.Fatal("test process must not register itself")
	}
}
