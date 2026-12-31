package files

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFailedRestorePreservesWorld(t *testing.T) {
	files, err := NewSafeFS(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := files.WriteBytes("world.dat", []byte("original"), 0); err != nil {
		t.Fatal(err)
	}
	backup := filepath.Join(t.TempDir(), "backup.tar.gz")
	if _, _, err := files.ArchiveEntireDirToTarGz(backup); err != nil {
		t.Fatal(err)
	}
	if err := files.WriteBytes("world.dat", []byte("current"), 0); err != nil {
		t.Fatal(err)
	}
	stopErr := errors.New("server still running")
	if err := files.RestoreFromTarGz(backup, 0, func() error { return stopErr }); !errors.Is(err, stopErr) {
		t.Fatalf("restore should abort on failed stop: %v", err)
	}

	raw, err := os.ReadFile(backup)
	if err != nil {
		t.Fatal(err)
	}
	raw[len(raw)-8] ^= 1 // Corrupt the checksum after the tar end marker.
	if err := os.WriteFile(backup, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := files.RestoreFromTarGz(backup, 0, func() error {
		t.Error("restore should validate the archive before stopping")
		return nil
	}); err == nil {
		t.Fatal("restore accepted a damaged backup")
	}
	if got, err := files.ReadBytes("world.dat", 1024); err != nil || string(got) != "current" {
		t.Fatalf("active world = %q, error = %v", got, err)
	}
}

func TestRecoverInterruptedRestore(t *testing.T) {
	world := filepath.Join(t.TempDir(), "data")
	workspace := world + ".restore"
	previous := filepath.Join(workspace, "previous")
	for _, directory := range []string{previous, filepath.Join(workspace, "new")} {
		if err := os.MkdirAll(directory, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(previous, "world.dat"), []byte("before restore"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := RecoverInterruptedRestore(world); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(world, "world.dat")); err != nil || string(got) != "before restore" {
		t.Fatalf("recovered world = %q, error = %v", got, err)
	}
}

func TestArchiveEntryPath(t *testing.T) {
	for _, name := range []string{"", "../file", "dir/../file", `dir\..\file`, "/file", `C:\file`, `\\host\share`, "file\x00"} {
		if _, err := archiveEntryPath(name); err == nil {
			t.Errorf("accepted invalid archive name %q", name)
		}
	}
	for _, name := range []string{"./dir/file", `dir\file`, "dir//file"} {
		rel, err := archiveEntryPath(name)
		if err != nil || rel != filepath.Join("dir", "file") {
			t.Errorf("archiveEntryPath(%q) = %q, %v", name, rel, err)
		}
	}
}

func TestExtractFilePreservesPreviousContentsOnError(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if err := root.WriteFile("config", []byte("original"), 0o640); err != nil {
		t.Fatal(err)
	}
	remaining := int64(5)
	for _, size := range []uint64{6, 4, 2} {
		if err := extractFile(root, "config", strings.NewReader("new"), size, &remaining); err == nil {
			t.Errorf("expected error with declared size %d", size)
		}
		if data, err := root.ReadFile("config"); err != nil || string(data) != "original" || remaining != 5 {
			t.Fatalf("unexpected content %q, remaining %d, error %v", data, remaining, err)
		}
	}
	if err := extractFile(root, "config", strings.NewReader("new"), 3, &remaining); err != nil {
		t.Fatal(err)
	}
	if data, err := root.ReadFile("config"); err != nil || string(data) != "new" || remaining != 2 {
		t.Fatalf("unexpected content %q, remaining %d, error %v", data, remaining, err)
	}
}
