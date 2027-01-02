package runtime

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/agent/files"
)

var (
	javaVersionOutput = regexp.MustCompile(`(?m)^(?:openjdk|java) version "(?:1\.)?([0-9]+)(?:[.+"-])`)
	packageChecksum   = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

func (h *HostJavaRuntime) serverJava(ctx context.Context, major int, onLine func(string)) (string, error) {
	if major == 0 {
		if h.javaBin == "" {
			return "", fmt.Errorf("Java が PATH に見つかりません")
		}
		return h.javaBin, nil
	}
	javaName := "java"
	if runtime.GOOS == "windows" {
		javaName = "java.exe"
	}
	homeKey := fmt.Sprintf("PROXPANEL_JAVA%d_HOME", major)
	versionDir := "java-" + strconv.Itoa(major)
	candidates := make([]string, 0, 5)
	if home := os.Getenv(homeKey); filepath.IsAbs(home) {
		candidates = append(candidates, filepath.Join(home, "bin", javaName))
	}
	if exe, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), versionDir, "bin", javaName))
	}
	if home := os.Getenv("JAVA_HOME"); filepath.IsAbs(home) {
		candidates = append(candidates, filepath.Join(home, "bin", javaName))
	}
	candidates = append(candidates, h.javaBin)
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.IsAbs(dir) {
			candidates = append(candidates, filepath.Join(dir, javaName))
		}
	}
	for _, candidate := range candidates {
		if javaMatches(ctx, candidate, major) {
			return candidate, nil
		}
	}
	if runtime.GOOS != "windows" {
		return "", fmt.Errorf("Java %d が見つかりません。%s にインストール先を指定してください", major, homeKey)
	}
	return h.installWindowsJava(ctx, major, versionDir, onLine)
}

func javaMatches(ctx context.Context, executable string, major int) bool {
	if !filepath.IsAbs(executable) {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	output, err := exec.CommandContext(ctx, executable, "-version").CombinedOutput()
	if err != nil {
		return false
	}
	match := javaVersionOutput.FindStringSubmatch(string(output))
	return len(match) == 2 && match[1] == strconv.Itoa(major)
}

func (h *HostJavaRuntime) installWindowsJava(ctx context.Context, major int, versionDir string, onLine func(string)) (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	base := filepath.Join(cache, "Proxpanel", "java")
	destination := filepath.Join(base, versionDir)
	executable := filepath.Join(destination, "bin", "java.exe")

	h.javaMu.Lock()
	defer h.javaMu.Unlock()
	if javaMatches(ctx, executable, major) {
		return executable, nil
	}
	if _, err := os.Stat(destination); !os.IsNotExist(err) {
		return "", fmt.Errorf("Java %d のキャッシュを利用できません: %s", major, destination)
	}
	arch, ok := map[string]string{"amd64": "x64", "arm64": "aarch64", "386": "x86"}[runtime.GOARCH]
	if !ok {
		return "", fmt.Errorf("Java %d の Windows 配布に未対応のアーキテクチャです: %s", major, runtime.GOARCH)
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	var releases []struct {
		Binary struct {
			Package struct {
				Link     string `json:"link"`
				Checksum string `json:"checksum"`
			} `json:"package"`
		} `json:"binary"`
	}
	packageType := "jre"
	if major == 16 {
		packageType = "jdk"
	}
	endpoint := fmt.Sprintf("https://api.adoptium.net/v3/assets/latest/%d/hotspot?architecture=%s&image_type=%s&os=windows&vendor=eclipse", major, arch, packageType)
	if err := h.getJSON(ctx, endpoint, &releases); err != nil {
		return "", fmt.Errorf("Java %d の配布情報を取得できません: %w", major, err)
	}
	if len(releases) == 0 {
		return "", fmt.Errorf("Windows 向け Java %d の配布が見つかりません", major)
	}
	pkg := releases[0].Binary.Package
	source, err := url.Parse(pkg.Link)
	if err != nil || source.Scheme != "https" || source.Host != "github.com" ||
		!strings.HasPrefix(source.Path, fmt.Sprintf("/adoptium/temurin%d-binaries/releases/download/", major)) ||
		!strings.HasSuffix(source.Path, ".zip") || !packageChecksum.MatchString(pkg.Checksum) {
		return "", fmt.Errorf("Java %d の配布情報が不正です", major)
	}
	if err := os.MkdirAll(base, 0o750); err != nil {
		return "", err
	}
	stage, err := os.MkdirTemp(base, ".java-download-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(stage)
	if onLine != nil {
		onLine(fmt.Sprintf("[Installer] Java %d を取得しています", major))
	}
	if err := h.downloadVerifiedFile(ctx, pkg.Link, filepath.Join(stage, "java.zip"), pkg.Checksum, onLine); err != nil {
		return "", err
	}
	safe, err := files.NewSafeFS(stage)
	if err != nil {
		return "", err
	}
	if err := safe.Decompress("java.zip", "unpacked", 0); err != nil {
		return "", err
	}
	unpacked := filepath.Join(stage, "unpacked")
	entries, err := os.ReadDir(unpacked)
	if err != nil {
		return "", err
	}
	for _, entry := range entries {
		home := filepath.Join(unpacked, entry.Name())
		if entry.IsDir() && javaMatches(ctx, filepath.Join(home, "bin", "java.exe"), major) {
			if err := os.Rename(home, destination); err != nil {
				return "", err
			}
			return executable, nil
		}
	}
	return "", fmt.Errorf("展開したアーカイブに Java %d がありません", major)
}
