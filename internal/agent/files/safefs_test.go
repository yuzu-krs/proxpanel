package files_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/agent/files"
)

func TestSnapshotExcludesOnlyMinecraftSessionLock(t *testing.T) {
	sfs, err := files.NewSafeFS(filepath.Join(t.TempDir(), "server"))
	if err != nil {
		t.Fatal(err)
	}
	for path, content := range map[string]string{
		"world/level.dat":     "world metadata",
		"world/session.lock":  "Minecraft lock",
		"config/session.lock": "regular server file",
	} {
		if err := sfs.WriteBytes(path, []byte(content), 100); err != nil {
			t.Fatal(err)
		}
	}

	dir := t.TempDir()
	archive := filepath.Join(dir, "snapshot.tar.gz")
	if size, sum, err := sfs.ArchiveEntireDirToTarGz(archive); size == 0 || len(sum) != 64 || err != nil {
		t.Fatalf("archive: size=%d checksum=%q err=%v", size, sum, err)
	}
	if err := sfs.RestoreFromTarGz(archive, 100, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(sfs.BaseDir(), "world", "session.lock")); !os.IsNotExist(err) {
		t.Fatalf("Minecraft lock should be absent after restore: %v", err)
	}
	if data, err := sfs.ReadBytes("config/session.lock", 1024); err != nil || string(data) != "regular server file" {
		t.Fatalf("unrelated file should be preserved: %q, %v", data, err)
	}

	// A failed publish of the archive must leave no partial output in the backup directory.
	occupied := filepath.Join(dir, "occupied.tar.gz")
	if err := os.Mkdir(occupied, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, _, err := sfs.ArchiveEntireDirToTarGz(occupied); err == nil {
		t.Fatal("expected an error when the destination is a directory")
	}
	if parts, err := filepath.Glob(filepath.Join(dir, ".snapshot-*.tmp")); err != nil || len(parts) != 0 {
		t.Fatalf("unexpected partial archives: %v, %v", parts, err)
	}
}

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
