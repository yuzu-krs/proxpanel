package files

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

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
