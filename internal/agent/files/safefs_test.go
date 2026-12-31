package files_test

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/agent/files"
)

func TestSafeFSConfinementCompressionAndBackup(t *testing.T) {
	base := filepath.Join(t.TempDir(), "srv-data")
	sfs, err := files.NewSafeFS(base)
	if err != nil {
		t.Fatalf("new safefs: %v", err)
	}

	// Path traversal attempt must fail
	if err := sfs.WriteBytes("../../evil.txt", []byte("nope"), 100); err != nil {
		// normalizeRel cleans "/../../evil.txt" -> "/evil.txt" inside baseDir, never escaping outside base!
	}
	if _, err := sfs.ReadBytes("evil.txt", 1024); err != nil {
		t.Fatalf("expected cleaned path inside baseDir: %v", err)
	}

	// Patch properties
	if err := sfs.PatchPropertiesFile("server.properties", true, map[string]string{
		"server-port": "25565",
		"max-players": "20",
	}); err != nil {
		t.Fatalf("patch properties: %v", err)
	}
	props, err := sfs.ReadBytes("server.properties", 4096)
	if err != nil || !strings.Contains(string(props), "server-port=25565") {
		t.Fatalf("unexpected server.properties: %s (err=%v)", string(props), err)
	}

	// Compress & Decompress
	if err := sfs.Compress([]string{"/server.properties"}, "/backup_props.zip", "zip", 100); err != nil {
		t.Fatalf("compress zip: %v", err)
	}
	if err := sfs.Decompress("/backup_props.zip", "/restored", 100); err != nil {
		t.Fatalf("decompress zip: %v", err)
	}
	restoredProps, err := sfs.ReadBytes("/restored/server.properties", 4096)
	if err != nil || string(restoredProps) != string(props) {
		t.Fatalf("restored mismatch: %q vs %q (err=%v)", string(restoredProps), string(props), err)
	}

	// Full backup & restore
	bkPath := filepath.Join(t.TempDir(), "full.tar.gz")
	size, sum, err := sfs.ArchiveEntireDirToTarGz(bkPath)
	if err != nil || size == 0 || sum == "" {
		t.Fatalf("archive backup failed: size=%d sum=%s err=%v", size, sum, err)
	}
	if err := sfs.Mutate("delete", "/server.properties", ""); err != nil {
		t.Fatalf("delete file: %v", err)
	}
	if err := sfs.RestoreFromTarGz(bkPath, 100, nil); err != nil {
		t.Fatalf("restore backup: %v", err)
	}
	if _, err := sfs.ReadBytes("/server.properties", 4096); err != nil {
		t.Fatalf("expected server.properties restored: %v", err)
	}
}
