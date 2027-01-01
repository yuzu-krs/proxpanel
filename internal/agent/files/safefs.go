package files

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

// SafeFS wraps a server's data directory using Go's os.Root to prevent path traversal and symlink escapes at the OS level.
type SafeFS struct {
	baseDir string
}

func NewSafeFS(baseDir string) (*SafeFS, error) {
	if err := os.MkdirAll(baseDir, 0o750); err != nil {
		return nil, err
	}
	return &SafeFS{baseDir: baseDir}, nil
}

func (s *SafeFS) BaseDir() string {
	return s.baseDir
}

// normalizeRel converts a user-provided relative/slash path into a clean relative path usable inside os.Root.
func normalizeRel(userPath string) (string, error) {
	cleaned := path.Clean("/" + strings.ReplaceAll(strings.TrimSpace(userPath), "\\", "/"))
	rel := strings.TrimPrefix(cleaned, "/")
	if rel == "" {
		return ".", nil
	}
	if rel == ".." || strings.HasPrefix(rel, "../") || strings.Contains(rel, "\x00") {
		return "", domain.ErrForbidden("不正なファイルパスです。")
	}
	return filepath.FromSlash(rel), nil
}

func toSlashRel(rel string) string {
	if rel == "." || rel == "" {
		return "/"
	}
	return "/" + strings.TrimPrefix(filepath.ToSlash(rel), "/")
}

func (s *SafeFS) openRoot() (*os.Root, error) {
	if err := os.MkdirAll(s.baseDir, 0o750); err != nil {
		return nil, err
	}
	return os.OpenRoot(s.baseDir)
}

func (s *SafeFS) ComputeDiskUsageBytes() int64 {
	var total int64
	_ = filepath.WalkDir(s.baseDir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if info, statErr := d.Info(); statErr == nil && info.Mode().IsRegular() {
			total += info.Size()
		}
		return nil
	})
	return total
}

func (s *SafeFS) checkQuota(additionalBytes int64, diskLimitMB int) error {
	if diskLimitMB <= 0 {
		return nil
	}
	limitBytes := int64(diskLimitMB) * 1024 * 1024
	if s.ComputeDiskUsageBytes()+additionalBytes > limitBytes {
		return domain.ErrConflict("DISK_QUOTA_EXCEEDED", "サーバーのディスク容量上限を超過するため書き込みできません。", map[string]any{
			"disk_limit_mb": diskLimitMB,
		})
	}
	return nil
}

func (s *SafeFS) List(userPath string) ([]domain.FileEntry, error) {
	rel, err := normalizeRel(userPath)
	if err != nil {
		return nil, err
	}
	root, err := s.openRoot()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	f, err := root.Open(rel)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, domain.ErrNotFound("ディレクトリ")
		}
		return nil, domain.ErrForbidden("対象ディレクトリへアクセスできません。")
	}
	defer f.Close()

	entries, err := f.ReadDir(-1)
	if err != nil {
		return nil, err
	}

	prefix := toSlashRel(rel)
	if prefix == "/" {
		prefix = ""
	}
	out := make([]domain.FileEntry, 0, len(entries))
	for _, e := range entries {
		// Hide symlinks from listing or inspect safely without following outside root
		info, err := e.Info()
		if err != nil {
			continue
		}
		if info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		out = append(out, domain.FileEntry{
			Name:      e.Name(),
			Path:      prefix + "/" + e.Name(),
			IsDir:     e.IsDir(),
			SizeBytes: info.Size(),
			ModTime:   info.ModTime().UTC(),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

func (s *SafeFS) ReadBytes(userPath string, maxBytes int64) ([]byte, error) {
	if maxBytes <= 0 {
		maxBytes = 2 * 1024 * 1024
	}
	rel, err := normalizeRel(userPath)
	if err != nil {
		return nil, err
	}
	root, err := s.openRoot()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	f, err := root.Open(rel)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, domain.ErrNotFound("ファイル")
		}
		return nil, domain.ErrForbidden("対象ファイルへアクセスできません。")
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if st.IsDir() {
		return nil, domain.ErrValidation("ディレクトリはテキストとして開けません。", nil)
	}
	if st.Size() > maxBytes {
		return nil, domain.ErrValidation("ファイルサイズがエディタ表示上限を超えています。", map[string]any{"max_bytes": maxBytes})
	}
	return io.ReadAll(io.LimitReader(f, maxBytes+1))
}

func (s *SafeFS) mkdirParentsInRoot(root *os.Root, rel string) error {
	dir := filepath.Dir(rel)
	if dir == "." || dir == "" {
		return nil
	}
	parts := strings.Split(filepath.ToSlash(dir), "/")
	cur := ""
	for _, p := range parts {
		if p == "" || p == "." {
			continue
		}
		if cur == "" {
			cur = p
		} else {
			cur = cur + "/" + p
		}
		err := root.Mkdir(filepath.FromSlash(cur), 0o750)
		if err != nil && !os.IsExist(err) {
			return err
		}
	}
	return nil
}

func (s *SafeFS) WriteBytes(userPath string, data []byte, diskLimitMB int) error {
	if err := s.checkQuota(int64(len(data)), diskLimitMB); err != nil {
		return err
	}
	rel, err := normalizeRel(userPath)
	if err != nil || rel == "." {
		return domain.ErrValidation("書き込み先ファイルパスが不正です。", nil)
	}
	root, err := s.openRoot()
	if err != nil {
		return err
	}
	defer root.Close()

	if err := s.mkdirParentsInRoot(root, rel); err != nil {
		return domain.ErrForbidden("親ディレクトリを作成できません。")
	}
	f, err := root.OpenFile(rel, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return domain.ErrForbidden("対象ファイルへ書き込みできません。")
	}
	defer f.Close()
	_, err = f.Write(data)
	return err
}

func (s *SafeFS) WriteStream(userPath string, r io.Reader, diskLimitMB int) (int64, error) {
	rel, err := normalizeRel(userPath)
	if err != nil || rel == "." {
		return 0, domain.ErrValidation("アップロード先ファイルパスが不正です。", nil)
	}
	var maxRemaining int64 = 10 * 1024 * 1024 * 1024
	if diskLimitMB > 0 {
		maxRemaining = int64(diskLimitMB)*1024*1024 - s.ComputeDiskUsageBytes()
		if maxRemaining <= 0 {
			return 0, domain.ErrConflict("DISK_QUOTA_EXCEEDED", "ディスク容量上限に達しています。", nil)
		}
	}

	root, err := s.openRoot()
	if err != nil {
		return 0, err
	}
	defer root.Close()

	if err := s.mkdirParentsInRoot(root, rel); err != nil {
		return 0, err
	}
	f, err := root.OpenFile(rel, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return 0, domain.ErrForbidden("ファイルを作成できません。")
	}
	defer f.Close()

	n, err := io.Copy(f, io.LimitReader(r, maxRemaining+1))
	if err != nil {
		return n, err
	}
	if n > maxRemaining {
		_ = f.Close()
		_ = root.Remove(rel)
		return 0, domain.ErrConflict("DISK_QUOTA_EXCEEDED", "アップロード中にディスク容量上限を超過しました。", nil)
	}
	return n, nil
}

func (s *SafeFS) ReadStream(userPath string, w io.Writer) error {
	rel, err := normalizeRel(userPath)
	if err != nil || rel == "." {
		return domain.ErrValidation("ダウンロード対象パスが不正です。", nil)
	}
	root, err := s.openRoot()
	if err != nil {
		return err
	}
	defer root.Close()

	f, err := root.Open(rel)
	if err != nil {
		if os.IsNotExist(err) {
			return domain.ErrNotFound("ファイル")
		}
		return domain.ErrForbidden("対象ファイルへアクセスできません。")
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	if st.IsDir() {
		return domain.ErrValidation("ディレクトリは直接ダウンロードできません。先に圧縮してください。", nil)
	}
	_, err = io.Copy(w, f)
	return err
}

func (s *SafeFS) Mutate(op, srcUserPath, dstUserPath string) error {
	root, err := s.openRoot()
	if err != nil {
		return err
	}
	defer root.Close()

	srcRel, err := normalizeRel(srcUserPath)
	if err != nil {
		return err
	}

	switch op {
	case "mkdir":
		if srcRel == "." {
			return nil
		}
		if err := s.mkdirParentsInRoot(root, srcRel+"/placeholder"); err != nil {
			return domain.ErrForbidden("ディレクトリ作成に失敗しました。")
		}
		return nil

	case "delete":
		if srcRel == "." {
			return domain.ErrValidation("ルートディレクトリ自体は削除できません。", nil)
		}
		return s.removeRecursiveInRoot(root, srcRel)

	case "rename", "move":
		dstRel, err := normalizeRel(dstUserPath)
		if err != nil || srcRel == "." || dstRel == "." {
			return domain.ErrValidation("移動元または移動先パスが不正です。", nil)
		}
		if err := s.mkdirParentsInRoot(root, dstRel); err != nil {
			return err
		}
		// Verify both resolve safely inside root before rename
		if _, err := root.Stat(srcRel); err != nil {
			return domain.ErrNotFound("移動元")
		}
		return root.Rename(srcRel, dstRel)

	case "copy":
		dstRel, err := normalizeRel(dstUserPath)
		if err != nil || srcRel == "." || dstRel == "." {
			return domain.ErrValidation("コピー元またはコピー先パスが不正です。", nil)
		}
		srcFile, err := root.Open(srcRel)
		if err != nil {
			return domain.ErrNotFound("コピー元ファイル")
		}
		defer srcFile.Close()
		st, err := srcFile.Stat()
		if err != nil || st.IsDir() {
			return domain.ErrValidation("単一ファイルのみコピー可能です。", nil)
		}
		if err := s.mkdirParentsInRoot(root, dstRel); err != nil {
			return err
		}
		dstFile, err := root.OpenFile(dstRel, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
		if err != nil {
			return err
		}
		defer dstFile.Close()
		_, err = io.Copy(dstFile, srcFile)
		return err

	default:
		return domain.ErrValidation("未対応のファイル操作です: "+op, nil)
	}
}

func (s *SafeFS) removeRecursiveInRoot(root *os.Root, rel string) error {
	st, err := root.Lstat(rel)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	if st.IsDir() && st.Mode()&os.ModeSymlink == 0 {
		f, err := root.Open(rel)
		if err != nil {
			return err
		}
		entries, err := f.ReadDir(-1)
		_ = f.Close()
		if err != nil {
			return err
		}
		for _, e := range entries {
			child := filepath.Join(rel, e.Name())
			if err := s.removeRecursiveInRoot(root, child); err != nil {
				return err
			}
		}
	}
	return root.Remove(rel)
}

// Compress creates a .zip or .tar.gz archive from selected paths inside SafeFS.
func (s *SafeFS) Compress(paths []string, destUserPath, format string, diskLimitMB int) error {
	if len(paths) == 0 {
		return domain.ErrValidation("圧縮対象のファイルを選択してください。", nil)
	}
	if err := s.checkQuota(1024*1024, diskLimitMB); err != nil {
		return err
	}
	destRel, err := normalizeRel(destUserPath)
	if err != nil || destRel == "." {
		return domain.ErrValidation("出力アーカイブパスが不正です。", nil)
	}

	root, err := s.openRoot()
	if err != nil {
		return err
	}
	defer root.Close()

	if err := s.mkdirParentsInRoot(root, destRel); err != nil {
		return err
	}
	outFile, err := root.OpenFile(destRel, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	defer outFile.Close()

	if format == "tar.gz" || strings.HasSuffix(strings.ToLower(destRel), ".tar.gz") {
		gzw := gzip.NewWriter(outFile)
		defer gzw.Close()
		tw := tar.NewWriter(gzw)
		defer tw.Close()
		for _, p := range paths {
			rel, err := normalizeRel(p)
			if err != nil {
				return err
			}
			if err := s.walkRootForTar(root, rel, filepath.Base(rel), tw, false); err != nil {
				return err
			}
		}
		return nil
	}

	zw := zip.NewWriter(outFile)
	defer zw.Close()
	for _, p := range paths {
		rel, err := normalizeRel(p)
		if err != nil {
			return err
		}
		if err := s.walkRootForZip(root, rel, filepath.Base(rel), zw); err != nil {
			return err
		}
	}
	return nil
}

func (s *SafeFS) walkRootForZip(root *os.Root, rel, archivePrefix string, zw *zip.Writer) error {
	st, err := root.Lstat(rel)
	if err != nil || st.Mode()&os.ModeSymlink != 0 {
		return nil
	}
	if st.IsDir() {
		f, err := root.Open(rel)
		if err != nil {
			return err
		}
		entries, _ := f.ReadDir(-1)
		_ = f.Close()
		for _, e := range entries {
			if err := s.walkRootForZip(root, filepath.Join(rel, e.Name()), path.Join(filepath.ToSlash(archivePrefix), e.Name()), zw); err != nil {
				return err
			}
		}
		return nil
	}
	f, err := root.Open(rel)
	if err != nil {
		return err
	}
	defer f.Close()
	hdr, err := zip.FileInfoHeader(st)
	if err != nil {
		return err
	}
	hdr.Name = filepath.ToSlash(archivePrefix)
	hdr.Method = zip.Deflate
	w, err := zw.CreateHeader(hdr)
	if err != nil {
		return err
	}
	_, err = io.Copy(w, f)
	return err
}

func (s *SafeFS) walkRootForTar(root *os.Root, rel, archivePrefix string, tw *tar.Writer, snapshot bool) error {
	st, err := root.Lstat(rel)
	if err != nil {
		if snapshot {
			return err
		}
		return nil
	}
	if st.Mode()&os.ModeSymlink != 0 {
		return nil
	}
	if st.IsDir() {
		f, err := root.Open(rel)
		if err != nil {
			return err
		}
		entries, readErr := f.ReadDir(-1)
		_ = f.Close()
		if snapshot && readErr != nil {
			return readErr
		}
		for _, e := range entries {
			if err := s.walkRootForTar(root, filepath.Join(rel, e.Name()), path.Join(filepath.ToSlash(archivePrefix), e.Name()), tw, snapshot); err != nil {
				return err
			}
		}
		return nil
	}
	if snapshot && filepath.Base(rel) == "session.lock" {
		// Minecraft holds this file open exclusively on Windows and recreates it at startup.
		for _, marker := range []string{"level.dat", "level.dat_old"} {
			world, err := root.Lstat(filepath.Join(filepath.Dir(rel), marker))
			if err == nil && world.Mode().IsRegular() {
				return nil
			}
		}
	}
	f, err := root.Open(rel)
	if err != nil {
		return err
	}
	defer f.Close()
	if snapshot {
		st, err = f.Stat()
		if err != nil {
			return err
		}
	}
	hdr, err := tar.FileInfoHeader(st, "")
	if err != nil {
		return err
	}
	hdr.Name = filepath.ToSlash(archivePrefix)
	if err := tw.WriteHeader(hdr); err != nil {
		return err
	}
	if snapshot {
		_, err = io.CopyN(tw, f, hdr.Size)
	} else {
		_, err = io.Copy(tw, f)
	}
	return err
}

// Archive names must be relative to the extraction directory. Check components
// before cleaning so that a parent reference cannot disappear during a join.
func archiveEntryPath(name string) (string, error) {
	name = strings.ReplaceAll(name, "\\", "/")
	if name == "" || path.IsAbs(name) || strings.ContainsAny(name, ":\x00") || strings.Contains("/"+name+"/", "/../") {
		return "", domain.ErrForbidden("不正なアーカイブパスを検出し拒否しました。")
	}
	return filepath.FromSlash(path.Clean(name)), nil
}

// Stage each entry so a failed read or quota error preserves any existing file.
func extractFile(root *os.Root, rel string, src io.Reader, size uint64, remaining *int64) error {
	if size > uint64(*remaining) {
		return domain.ErrConflict("DISK_QUOTA_EXCEEDED", "アーカイブ展開サイズが上限を超過しました。", nil)
	}
	dir := filepath.Dir(rel)
	if err := root.MkdirAll(dir, 0o750); err != nil {
		return err
	}
	tmp := filepath.Join(dir, ".extract-"+rand.Text())
	out, err := root.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o640)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	n, err := io.Copy(out, io.LimitReader(src, int64(size)+1))
	closeErr := out.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if n != int64(size) {
		return domain.ErrValidation("アーカイブのファイルサイズが不正です。", nil)
	}
	if err := root.Rename(tmp, rel); err != nil {
		return err
	}
	*remaining -= n
	return nil
}

// Decompress safely extracts a .zip or .tar.gz archive inside SafeFS with Zip-Slip and Zip-Bomb protections.
func (s *SafeFS) Decompress(archiveUserPath, destUserDir string, diskLimitMB int) error {
	archRel, err := normalizeRel(archiveUserPath)
	if err != nil || archRel == "." {
		return domain.ErrValidation("アーカイブパスが不正です。", nil)
	}
	destRel, err := normalizeRel(destUserDir)
	if err != nil {
		return err
	}

	var maxExtractBytes int64 = 4 * 1024 * 1024 * 1024
	if diskLimitMB > 0 {
		rem := int64(diskLimitMB)*1024*1024 - s.ComputeDiskUsageBytes()
		if rem <= 0 {
			return domain.ErrConflict("DISK_QUOTA_EXCEEDED", "ディスク容量上限に達しているため展開できません。", nil)
		}
		maxExtractBytes = rem
	}

	root, err := s.openRoot()
	if err != nil {
		return err
	}
	defer root.Close()

	f, err := root.Open(archRel)
	if err != nil {
		return domain.ErrNotFound("アーカイブ")
	}
	defer f.Close()
	if err := root.MkdirAll(destRel, 0o750); err != nil {
		return err
	}
	dest, err := root.OpenRoot(destRel)
	if err != nil {
		return err
	}
	defer dest.Close()

	lower := strings.ToLower(archRel)
	if strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz") {
		return s.extractTarGzToRoot(dest, f, maxExtractBytes)
	}
	st, err := f.Stat()
	if err != nil {
		return err
	}
	zr, err := zip.NewReader(f, st.Size())
	if err != nil {
		return domain.ErrValidation("ZIPアーカイブの読み取りに失敗しました。", nil)
	}
	for _, zf := range zr.File {
		if zf.Mode()&os.ModeSymlink != 0 {
			continue
		}
		entryRel, err := archiveEntryPath(zf.Name)
		if err != nil {
			return err
		}
		if zf.FileInfo().IsDir() {
			if err := dest.MkdirAll(entryRel, 0o750); err != nil {
				return err
			}
			continue
		}
		rc, err := zf.Open()
		if err != nil {
			return err
		}
		copyErr := extractFile(dest, entryRel, rc, zf.UncompressedSize64, &maxExtractBytes)
		_ = rc.Close()
		if copyErr != nil {
			return copyErr
		}
	}
	return nil
}

func (s *SafeFS) extractTarGzToRoot(root *os.Root, r io.Reader, maxBytes int64) error {
	gzr, err := gzip.NewReader(r)
	if err != nil {
		return domain.ErrValidation("Gzipストリームの展開に失敗しました。", nil)
	}
	defer gzr.Close()
	tr := tar.NewReader(gzr)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if hdr.Typeflag == tar.TypeSymlink || hdr.Typeflag == tar.TypeLink {
			continue
		}
		entryRel, err := archiveEntryPath(hdr.Name)
		if err != nil {
			return err
		}
		if hdr.Typeflag == tar.TypeDir {
			if err := root.MkdirAll(entryRel, 0o750); err != nil {
				return err
			}
			continue
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		if err := extractFile(root, entryRel, tr, uint64(hdr.Size), &maxBytes); err != nil {
			return err
		}
	}
	// The tar end marker can appear before gzip checks the stream footer.
	_, err = io.CopyN(io.Discard, gzr, 1<<20)
	if err == io.EOF {
		return nil
	}
	if err == nil {
		return domain.ErrValidation("アーカイブの末尾に余分なデータがあります。", nil)
	}
	return err
}

// ArchiveEntireDirToTarGz creates a backup .tar.gz of the entire SafeFS directory at externalDestPath and returns size + SHA-256.
func (s *SafeFS) ArchiveEntireDirToTarGz(externalDestPath string) (int64, string, error) {
	if err := os.MkdirAll(filepath.Dir(externalDestPath), 0o750); err != nil {
		return 0, "", err
	}
	f, err := os.CreateTemp(filepath.Dir(externalDestPath), ".snapshot-*.tmp")
	if err != nil {
		return 0, "", err
	}
	defer os.Remove(f.Name())
	defer f.Close()

	hasher := sha256.New()
	mw := io.MultiWriter(f, hasher)
	gzw := gzip.NewWriter(mw)
	tw := tar.NewWriter(gzw)

	root, err := s.openRoot()
	if err != nil {
		return 0, "", err
	}
	defer root.Close()

	entries, err := s.List("/")
	if err != nil {
		return 0, "", err
	}
	for _, e := range entries {
		rel, _ := normalizeRel(e.Path)
		if err := s.walkRootForTar(root, rel, e.Name, tw, true); err != nil {
			return 0, "", err
		}
	}
	if err := tw.Close(); err != nil {
		return 0, "", err
	}
	if err := gzw.Close(); err != nil {
		return 0, "", err
	}
	st, err := f.Stat()
	if err != nil {
		return 0, "", err
	}
	if err := f.Close(); err != nil {
		return 0, "", err
	}
	if err := os.Rename(f.Name(), externalDestPath); err != nil {
		return 0, "", err
	}
	return st.Size(), hex.EncodeToString(hasher.Sum(nil)), nil
}

// RestoreFromTarGz replaces the world only after a complete extraction and validation.
func (s *SafeFS) RestoreFromTarGz(externalArchivePath string, diskLimitMB int, beforeReplace func() error) error {
	archFile, err := os.Open(externalArchivePath)
	if err != nil {
		return domain.ErrNotFound("バックアップアーカイブ")
	}
	defer archFile.Close()

	workspace := s.baseDir + ".restore"
	if err := os.Mkdir(workspace, 0o700); err != nil {
		return err
	}
	cleanup := true
	defer func() {
		if cleanup {
			if err := os.RemoveAll(workspace); err != nil {
				slog.Warn("could not remove restore workspace", "path", workspace, "error", err)
			}
		}
	}()
	staged := filepath.Join(workspace, "new")
	if err := os.Mkdir(staged, 0o750); err != nil {
		return err
	}
	root, err := os.OpenRoot(staged)
	if err != nil {
		return err
	}

	var maxBytes int64 = 10 * 1024 * 1024 * 1024
	if diskLimitMB > 0 {
		maxBytes = int64(diskLimitMB) * 1024 * 1024
	}
	extractErr := s.extractTarGzToRoot(root, archFile, maxBytes)
	if err := errors.Join(extractErr, root.Close()); err != nil {
		return err
	}
	if beforeReplace != nil {
		if err := beforeReplace(); err != nil {
			return err
		}
	}

	previous := filepath.Join(workspace, "previous")
	if err := os.Rename(s.baseDir, previous); err != nil {
		return err
	}
	if err := os.Rename(staged, s.baseDir); err != nil {
		if rollbackErr := os.Rename(previous, s.baseDir); rollbackErr != nil {
			cleanup = false
			return errors.Join(err, fmt.Errorf("restore rollback failed; original data kept at %s: %w", previous, rollbackErr))
		}
		return err
	}
	return nil
}

// RecoverInterruptedRestore is used before the agent can open any world files.
func RecoverInterruptedRestore(baseDir string) error {
	workspace := baseDir + ".restore"
	previous := filepath.Join(workspace, "previous")
	if _, err := os.Stat(previous); err != nil {
		if !os.IsNotExist(err) {
			return err
		}
		return os.RemoveAll(workspace)
	}

	_, activeErr := os.Stat(baseDir)
	switch {
	case os.IsNotExist(activeErr):
		if err := os.Rename(previous, baseDir); err != nil {
			return err
		}
	case activeErr != nil:
		return activeErr
	default:
		// If both the staged and active paths exist, leave the previous world
		// available for recovery instead of discarding an ambiguous state.
		if _, err := os.Stat(filepath.Join(workspace, "new")); !os.IsNotExist(err) {
			return fmt.Errorf("cannot determine restore state for %s; previous data kept at %s", baseDir, previous)
		}
	}
	return os.RemoveAll(workspace)
}

// PatchPropertiesFile updates or creates Java .properties files (such as eula.txt and server.properties).
func (s *SafeFS) PatchPropertiesFile(relPath string, createIfMissing bool, kv map[string]string) error {
	existing, err := s.ReadBytes(relPath, 512*1024)
	if err != nil && !createIfMissing {
		return nil
	}
	lines := []string{}
	if err == nil && len(existing) > 0 {
		lines = strings.Split(strings.ReplaceAll(string(existing), "\r\n", "\n"), "\n")
	}

	applied := make(map[string]bool, len(kv))
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if idx := strings.Index(line, "="); idx > 0 {
			k := strings.TrimSpace(line[:idx])
			if newVal, ok := kv[k]; ok {
				lines[i] = k + "=" + newVal
				applied[k] = true
			}
		}
	}

	keys := make([]string, 0, len(kv))
	for k := range kv {
		if !applied[k] {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	for _, k := range keys {
		lines = append(lines, fmt.Sprintf("%s=%s", k, kv[k]))
	}

	output := strings.TrimRight(strings.Join(lines, "\n"), "\n") + "\n"
	return s.WriteBytes(relPath, []byte(output), 0)
}
