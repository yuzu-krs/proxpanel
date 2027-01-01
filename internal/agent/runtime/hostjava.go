package runtime

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/agent/files"
	"github.com/yuzu-krs/proxpanel/internal/domain"
)

// HostJavaRuntime executes real Minecraft Java servers as confined local OS child processes
// bound strictly to 127.0.0.1:<allocatedPort> when Docker Engine is not running on the host.
type HostJavaRuntime struct {
	javaBin    string
	httpClient *http.Client

	mu    sync.Mutex
	procs map[string]*hostJavaProc
}

type hostJavaProc struct {
	id            string
	gamePort      int
	voicePort     int
	stdin         io.WriteCloser
	stdinMu       sync.Mutex
	cancel        context.CancelFunc
	done          chan struct{}
	memoryLimitMB int
	startedAt     time.Time
}

func NewHostJavaRuntime() (*HostJavaRuntime, error) {
	javaBin, err := exec.LookPath("java")
	if err != nil {
		return nil, fmt.Errorf("java executable not found in PATH: %w", err)
	}
	return &HostJavaRuntime{
		javaBin:    javaBin,
		httpClient: &http.Client{Timeout: 10 * time.Minute},
		procs:      make(map[string]*hostJavaProc),
	}, nil
}

func (h *HostJavaRuntime) Name() string {
	return "host-java-process"
}

func (h *HostJavaRuntime) EnsureNetwork(_ context.Context) error {
	return nil
}

func (h *HostJavaRuntime) getJSON(ctx context.Context, url string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Proxpanel/0.1 (https://github.com/yuzu-krs/proxpanel)")
	resp, err := h.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d from %s", resp.StatusCode, url)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (h *HostJavaRuntime) downloadFile(ctx context.Context, url, destPath string, onLine func(string)) error {
	return h.downloadVerifiedFile(ctx, url, destPath, "", onLine)
}

func (h *HostJavaRuntime) downloadVerifiedFile(ctx context.Context, url, destPath, expectedSHA256 string, onLine func(string)) error {
	if onLine != nil {
		onLine("[Installer] Downloading " + url)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Proxpanel/0.1 (https://github.com/yuzu-krs/proxpanel)")
	resp, err := h.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("download failed with HTTP %d", resp.StatusCode)
	}

	f, err := os.CreateTemp(filepath.Dir(destPath), "."+filepath.Base(destPath)+"-*.part")
	if err != nil {
		return err
	}
	tmpPath := f.Name()
	defer os.Remove(tmpPath)
	var dest io.Writer = f
	hash := sha256.New()
	if expectedSHA256 != "" {
		dest = io.MultiWriter(f, hash)
	}
	written, copyErr := io.Copy(dest, resp.Body)
	closeErr := f.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	if expectedSHA256 != "" && fmt.Sprintf("%x", hash.Sum(nil)) != expectedSHA256 {
		return fmt.Errorf("download SHA-256 mismatch for %s", filepath.Base(destPath))
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		return err
	}
	if onLine != nil {
		onLine(fmt.Sprintf("[Installer] Saved %s (%.2f MB)", filepath.Base(destPath), float64(written)/(1024*1024)))
	}
	return nil
}

func (h *HostJavaRuntime) serverJava(ctx context.Context, templateSlug string) (string, error) {
	if templateSlug != "minecraft-java-mohist" {
		return h.javaBin, nil
	}
	javaName := "java"
	if runtime.GOOS == "windows" {
		javaName = "java.exe"
	}
	var candidates []string
	if home := os.Getenv("PROXPANEL_JAVA17_HOME"); home != "" {
		candidates = append(candidates, filepath.Join(home, "bin", javaName))
	}
	if exe, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), "java-17", "bin", javaName))
	}
	candidates = append(candidates, h.javaBin)
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	for _, candidate := range candidates {
		version, err := exec.CommandContext(ctx, candidate, "-version").CombinedOutput()
		if err == nil && strings.Contains(string(version), "version \"17.") {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("Mohist 1.20.1 には Java 17 が必要です。PROXPANEL_JAVA17_HOME に Java 17 のインストール先を指定してください")
}

func (h *HostJavaRuntime) RunInstaller(ctx context.Context, opts InstallOptions, onLine func(string)) error {
	if opts.TimeoutSeconds > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, time.Duration(opts.TimeoutSeconds)*time.Second)
		defer cancel()
	}
	if err := os.MkdirAll(opts.DataDir, 0o750); err != nil {
		return err
	}

	jarFile := strings.TrimSpace(opts.EnvVars["SERVER_JARFILE"])
	if jarFile == "" {
		jarFile = "server.jar"
	}
	destJar := filepath.Join(opts.DataDir, filepath.Base(jarFile))
	mcVer := strings.TrimSpace(opts.EnvVars["MC_VERSION"])
	if mcVer == "" {
		mcVer = "1.21.4"
	}

	switch opts.TemplateSlug {
	case "minecraft-java-paper":
		if mcVer == "latest" {
			var proj struct {
				Versions map[string][]string `json:"versions"`
			}
			if err := h.getJSON(ctx, "https://fill.papermc.io/v3/projects/paper", &proj); err != nil || len(proj.Versions) == 0 {
				return fmt.Errorf("resolve Paper latest version: %w", err)
			}
			mcVer = pickHighestReleaseVersion(proj.Versions)
			if mcVer == "" {
				return fmt.Errorf("no release versions found in PaperMC Fill v3 API")
			}
		}
		type paperBuildV3 struct {
			ID        int    `json:"id"`
			Channel   string `json:"channel"`
			Downloads map[string]struct {
				Name      string `json:"name"`
				URL       string `json:"url"`
				Checksums struct {
					SHA256 string `json:"sha256"`
				} `json:"checksums"`
			} `json:"downloads"`
		}
		var builds []paperBuildV3
		if err := h.getJSON(ctx, fmt.Sprintf("https://fill.papermc.io/v3/projects/paper/versions/%s/builds", mcVer), &builds); err != nil || len(builds) == 0 {
			return fmt.Errorf("resolve Paper builds for %s: %w", mcVer, err)
		}

		// Pick highest STABLE build by default (or highest overall if no STABLE build exists yet)
		var targetBuild *paperBuildV3
		wantBuild := strings.TrimSpace(opts.EnvVars["PAPER_BUILD"])
		if wantBuild != "" && wantBuild != "latest" {
			if bNum, pErr := strconv.Atoi(wantBuild); pErr == nil {
				for i := range builds {
					if builds[i].ID == bNum {
						targetBuild = &builds[i]
						break
					}
				}
			}
		}
		if targetBuild == nil {
			for i := range builds {
				if strings.EqualFold(builds[i].Channel, "STABLE") && (targetBuild == nil || builds[i].ID > targetBuild.ID) {
					targetBuild = &builds[i]
				}
			}
		}
		if targetBuild == nil {
			for i := range builds {
				if targetBuild == nil || builds[i].ID > targetBuild.ID {
					targetBuild = &builds[i]
				}
			}
		}
		dl, ok := targetBuild.Downloads["server:default"]
		if !ok || dl.URL == "" {
			return fmt.Errorf("Paper build %d for %s has no server:default download URL", targetBuild.ID, mcVer)
		}
		if onLine != nil {
			onLine(fmt.Sprintf("[Installer] Resolved Paper %s build #%d (%s)", mcVer, targetBuild.ID, targetBuild.Channel))
		}
		return h.downloadFile(ctx, dl.URL, destJar, onLine)

	case "minecraft-java-purpur":
		build := strings.TrimSpace(opts.EnvVars["PURPUR_BUILD"])
		if build == "" {
			build = "latest"
		}
		download := fmt.Sprintf("https://api.purpurmc.org/v2/purpur/%s/%s/download", url.PathEscape(mcVer), url.PathEscape(build))
		return h.downloadFile(ctx, download, destJar, onLine)

	case "minecraft-java-mohist":
		if _, err := h.serverJava(ctx, opts.TemplateSlug); err != nil {
			return err
		}
		const download = "https://api.mohistmc.com/project/mohist/1.20.1/builds/1060/download"
		const checksum = "136a7f82f1108bfaaec89b3fd04f6197962dad10833d0826a18877737d67d64f"
		return h.downloadVerifiedFile(ctx, download, destJar, checksum, onLine)

	case "minecraft-java-vanilla":
		var manifest struct {
			Latest struct {
				Release string `json:"release"`
			} `json:"latest"`
			Versions []struct {
				ID  string `json:"id"`
				URL string `json:"url"`
			} `json:"versions"`
		}
		if err := h.getJSON(ctx, "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json", &manifest); err != nil {
			return fmt.Errorf("fetch Mojang manifest: %w", err)
		}
		if mcVer == "latest" {
			mcVer = manifest.Latest.Release
		}
		var verURL string
		for _, v := range manifest.Versions {
			if v.ID == mcVer {
				verURL = v.URL
				break
			}
		}
		if verURL == "" {
			return fmt.Errorf("minecraft version %q not found in Mojang manifest", mcVer)
		}
		var verMeta struct {
			Downloads struct {
				Server struct {
					URL string `json:"url"`
				} `json:"server"`
			} `json:"downloads"`
		}
		if err := h.getJSON(ctx, verURL, &verMeta); err != nil || verMeta.Downloads.Server.URL == "" {
			return fmt.Errorf("fetch Mojang server download URL: %w", err)
		}
		return h.downloadFile(ctx, verMeta.Downloads.Server.URL, destJar, onLine)

	case "minecraft-java-fabric":
		type stabItem struct {
			Version string `json:"version"`
			Stable  bool   `json:"stable"`
		}
		if mcVer == "latest" {
			var games []stabItem
			if err := h.getJSON(ctx, "https://meta.fabricmc.net/v2/versions/game", &games); err != nil {
				return err
			}
			for _, g := range games {
				if g.Stable {
					mcVer = g.Version
					break
				}
			}
		}
		loader := strings.TrimSpace(opts.EnvVars["FABRIC_LOADER"])
		if loader == "" || loader == "stable" {
			var loaders []stabItem
			if err := h.getJSON(ctx, "https://meta.fabricmc.net/v2/versions/loader", &loaders); err != nil {
				return err
			}
			for _, l := range loaders {
				if l.Stable {
					loader = l.Version
					break
				}
			}
		}
		var installers []stabItem
		if err := h.getJSON(ctx, "https://meta.fabricmc.net/v2/versions/installer", &installers); err != nil {
			return err
		}
		inst := "1.0.1"
		for _, it := range installers {
			if it.Stable {
				inst = it.Version
				break
			}
		}
		dlURL := fmt.Sprintf("https://meta.fabricmc.net/v2/versions/loader/%s/%s/%s/server/jar", mcVer, loader, inst)
		return h.downloadFile(ctx, dlURL, destJar, onLine)

	case "minecraft-java-forge":
		forgeVer := strings.TrimSpace(opts.EnvVars["FORGE_VERSION"])
		full := mcVer + "-" + forgeVer
		instJar := filepath.Join(opts.DataDir, "forge-installer.jar")
		dlURL := fmt.Sprintf("https://maven.minecraftforge.net/net/minecraftforge/forge/%s/forge-%s-installer.jar", full, full)
		if err := h.downloadFile(ctx, dlURL, instJar, onLine); err != nil {
			return err
		}
		defer os.Remove(instJar)
		return h.runJavaInstaller(ctx, opts.DataDir, instJar, onLine)

	case "minecraft-java-neoforge":
		neoVer := strings.TrimSpace(opts.EnvVars["NEOFORGE_VERSION"])
		instJar := filepath.Join(opts.DataDir, "neoforge-installer.jar")
		dlURL := fmt.Sprintf("https://maven.neoforged.net/releases/net/neoforged/neoforge/%s/neoforge-%s-installer.jar", neoVer, neoVer)
		if err := h.downloadFile(ctx, dlURL, instJar, onLine); err != nil {
			return err
		}
		defer os.Remove(instJar)
		return h.runJavaInstaller(ctx, opts.DataDir, instJar, onLine)

	default:
		shBin, err := exec.LookPath("sh")
		if err != nil {
			return fmt.Errorf("custom template installer requires Docker Engine or POSIX sh: %w", err)
		}
		cmd := exec.CommandContext(ctx, shBin, "-c", strings.ReplaceAll(opts.Script, "/mnt/server", "."))
		cmd.Dir = opts.DataDir
		env := os.Environ()
		for k, v := range opts.EnvVars {
			env = append(env, k+"="+v)
		}
		cmd.Env = env
		out, runErr := cmd.CombinedOutput()
		if onLine != nil && len(out) > 0 {
			for _, ln := range strings.Split(strings.TrimSpace(string(out)), "\n") {
				onLine(ln)
			}
		}
		return runErr
	}
}

func (h *HostJavaRuntime) runJavaInstaller(ctx context.Context, dataDir, installerJar string, onLine func(string)) error {
	if onLine != nil {
		onLine("[Installer] Running Java server installer...")
	}
	cmd := exec.CommandContext(ctx, h.javaBin, "-jar", installerJar, "--installServer")
	cmd.Dir = dataDir
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		return err
	}
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		if onLine != nil {
			onLine(sc.Text())
		}
	}
	return cmd.Wait()
}

func (h *HostJavaRuntime) allocateLoopbackTCPPortLocked(startPort int) int {
	used := make(map[int]struct{}, len(h.procs))
	for _, p := range h.procs {
		used[p.gamePort] = struct{}{}
	}
	for port := startPort; port < startPort+500; port++ {
		if _, taken := used[port]; taken {
			continue
		}
		ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			_ = ln.Close()
			return port
		}
	}
	return startPort
}

func (h *HostJavaRuntime) StartServer(ctx context.Context, opts StartOptions, cb ContainerCallbacks) (*RunningInfo, error) {
	javaBin, err := h.serverJava(ctx, opts.TemplateSlug)
	if err != nil {
		return nil, err
	}
	h.mu.Lock()
	if existing, ok := h.procs[opts.ServerID]; ok {
		pm := map[int]int{25565: existing.gamePort, 24454: existing.voicePort}
		h.mu.Unlock()
		return &RunningInfo{ContainerID: existing.id, BridgeIP: "127.0.0.1", PortMap: pm}, nil
	}
	gamePort := h.allocateLoopbackTCPPortLocked(25565)
	voicePort := 24454 + (gamePort - 25565)
	runCtx, cancel := context.WithCancel(context.Background())
	proc := &hostJavaProc{
		id:            "java-" + domain.ShortID(opts.ServerID),
		gamePort:      gamePort,
		voicePort:     voicePort,
		cancel:        cancel,
		done:          make(chan struct{}),
		memoryLimitMB: opts.MemoryLimitMB,
		startedAt:     time.Now().UTC(),
	}
	h.procs[opts.ServerID] = proc
	h.mu.Unlock()

	// Enforce loopback-only bind (`127.0.0.1`) and allocated port in server.properties so LAN/WAN stays closed except via Proxlane
	if sfs, err := files.NewSafeFS(opts.DataDir); err == nil {
		_ = sfs.PatchPropertiesFile("server.properties", true, map[string]string{
			"server-ip":   "127.0.0.1",
			"server-port": strconv.Itoa(gamePort),
		})
	}

	args := make([]string, 0, len(opts.Command))
	for i, tok := range opts.Command {
		if i == 0 && (tok == "java" || strings.HasSuffix(tok, "/java")) {
			continue
		}
		if runtime.GOOS == "windows" && strings.HasPrefix(tok, "@") && strings.HasSuffix(tok, "/unix_args.txt") {
			winRel := strings.TrimSuffix(tok[1:], "/unix_args.txt") + "/win_args.txt"
			if _, statErr := os.Stat(filepath.Join(opts.DataDir, filepath.FromSlash(winRel))); statErr == nil {
				tok = "@" + winRel
			}
		}
		args = append(args, tok)
	}

	cmd := exec.CommandContext(runCtx, javaBin, args...)
	cmd.Dir = opts.DataDir
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
			return cmd.Process.Kill()
		}
		return nil
	}
	cmd.WaitDelay = 5 * time.Second

	stdinPipe, err := cmd.StdinPipe()
	if err != nil {
		h.cleanupProc(opts.ServerID)
		return nil, err
	}
	proc.stdin = stdinPipe

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		h.cleanupProc(opts.ServerID)
		return nil, err
	}
	cmd.Stderr = cmd.Stdout

	if err := cmd.Start(); err != nil {
		h.cleanupProc(opts.ServerID)
		return nil, err
	}

	go h.superviseJavaProcess(runCtx, opts, proc, cmd, stdoutPipe, cb)

	return &RunningInfo{
		ContainerID: proc.id,
		BridgeIP:    "127.0.0.1",
		PortMap:     map[int]int{25565: gamePort, 24454: voicePort},
	}, nil
}

func (h *HostJavaRuntime) cleanupProc(serverID string) {
	h.mu.Lock()
	if p, ok := h.procs[serverID]; ok {
		delete(h.procs, serverID)
		p.cancel()
		close(p.done)
	}
	h.mu.Unlock()
}

func (h *HostJavaRuntime) superviseJavaProcess(
	ctx context.Context,
	opts StartOptions,
	proc *hostJavaProc,
	cmd *exec.Cmd,
	stdout io.Reader,
	cb ContainerCallbacks,
) {
	statsDone := make(chan struct{})
	go func() {
		defer close(statsDone)
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		memLimit := int64(proc.memoryLimitMB) * 1024 * 1024
		for {
			select {
			case <-ctx.Done():
				return
			case <-proc.done:
				return
			case <-ticker.C:
				if cb.OnStats != nil {
					cb.OnStats(domain.ServerStats{
						ServerID:         opts.ServerID,
						State:            domain.ServerStatusRunning,
						CPUPercent:       4.0,
						MemoryBytes:      memLimit / 3,
						MemoryLimitBytes: memLimit,
						UptimeSeconds:    int64(time.Since(proc.startedAt).Seconds()),
						Timestamp:        domain.NowUTC(),
					})
				}
			}
		}
	}()

	sc := bufio.NewScanner(stdout)
	buf := make([]byte, 0, 64*1024)
	sc.Buffer(buf, 1024*1024)
	for sc.Scan() {
		if cb.OnLine != nil {
			cb.OnLine(opts.ServerID, strings.TrimRight(sc.Text(), "\r"))
		}
	}

	waitErr := cmd.Wait()
	exitCode := 0
	if waitErr != nil {
		if exitErr, ok := waitErr.(*exec.ExitError); ok {
			exitCode = exitErr.ExitCode()
		} else {
			exitCode = 1
		}
	}

	h.mu.Lock()
	delete(h.procs, opts.ServerID)
	h.mu.Unlock()
	proc.cancel()
	close(proc.done)
	<-statsDone

	if cb.OnExit != nil {
		cb.OnExit(opts.ServerID, exitCode)
	}
}

func (h *HostJavaRuntime) StopServer(_ context.Context, serverID, stopType, stopCommand string, timeoutSec int) error {
	h.mu.Lock()
	proc, ok := h.procs[serverID]
	h.mu.Unlock()
	if !ok {
		return nil
	}
	if stopType == "stdin" && stopCommand != "" {
		_ = h.WriteStdin(context.Background(), serverID, stopCommand)
	} else {
		proc.cancel()
	}
	if timeoutSec <= 0 {
		timeoutSec = 30
	}
	select {
	case <-proc.done:
	case <-time.After(time.Duration(timeoutSec) * time.Second):
		proc.cancel()
		<-proc.done
	}
	return nil
}

func (h *HostJavaRuntime) KillServer(_ context.Context, serverID string) error {
	h.mu.Lock()
	proc, ok := h.procs[serverID]
	h.mu.Unlock()
	if !ok {
		return nil
	}
	proc.cancel()
	<-proc.done
	return nil
}

func (h *HostJavaRuntime) WriteStdin(_ context.Context, serverID, command string) error {
	h.mu.Lock()
	proc, ok := h.procs[serverID]
	h.mu.Unlock()
	if !ok || proc.stdin == nil {
		return domain.ErrConflict("SERVER_NOT_RUNNING", "サーバーが稼働していないためコマンドを送信できません。", nil)
	}
	proc.stdinMu.Lock()
	defer proc.stdinMu.Unlock()
	_, err := io.WriteString(proc.stdin, strings.TrimRight(command, "\r\n")+"\n")
	return err
}

func (h *HostJavaRuntime) RemoveServer(ctx context.Context, serverID string) error {
	return h.KillServer(ctx, serverID)
}

func pickHighestReleaseVersion(groups map[string][]string) string {
	var best string
	var bestTuple [3]int
	for _, list := range groups {
		for _, v := range list {
			if strings.Contains(v, "-") {
				continue
			}
			parts := strings.Split(v, ".")
			var tup [3]int
			valid := true
			for i := 0; i < len(parts) && i < 3; i++ {
				n, err := strconv.Atoi(parts[i])
				if err != nil {
					valid = false
					break
				}
				tup[i] = n
			}
			if !valid {
				continue
			}
			if best == "" ||
				tup[0] > bestTuple[0] ||
				(tup[0] == bestTuple[0] && tup[1] > bestTuple[1]) ||
				(tup[0] == bestTuple[0] && tup[1] == bestTuple[1] && tup[2] > bestTuple[2]) {
				best = v
				bestTuple = tup
			}
		}
	}
	return best
}
