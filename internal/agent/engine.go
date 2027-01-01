package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/agent/files"
	"github.com/yuzu-krs/proxpanel/internal/agent/runtime"
	"github.com/yuzu-krs/proxpanel/internal/agent/tunnel"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/template"
)

const maxBacklogLines = 500

type serverRuntimeEntry struct {
	spec        nodegateway.DeployRequest
	status      string
	containerID string
	bridgeIP    string
	portMap     map[int]int
	doneRegex   *regexp.Regexp
	stopping    bool
	generation  uint64
	crashTimes  []time.Time
	backlog     []string
	latestStats *domain.ServerStats
}

// Engine is the Node Agent core orchestrating containers, SafeFS files/backups, and per-server Proxlane CLI processes.
type Engine struct {
	nodeID    string
	dataDir   string
	rt        runtime.ContainerRuntime
	tunnelSup *tunnel.Supervisor
	emit      nodegateway.EventSink

	mu         sync.Mutex
	servers    map[string]*serverRuntimeEntry
	operations [64]sync.Mutex
}

func NewEngine(nodeID, dataDir string, rt runtime.ContainerRuntime, cliBin string, cliBaseArgs []string, emit nodegateway.EventSink) (*Engine, error) {
	for _, sub := range []string{"servers", "backups", "tunnels", "agent"} {
		if err := os.MkdirAll(filepath.Join(dataDir, sub), 0o750); err != nil {
			return nil, err
		}
	}
	serversDir := filepath.Join(dataDir, "servers")
	entries, err := os.ReadDir(serversDir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			if err := files.RecoverInterruptedRestore(filepath.Join(serversDir, entry.Name(), "data")); err != nil {
				return nil, fmt.Errorf("recover server %s backup restore: %w", entry.Name(), err)
			}
		}
	}
	eng := &Engine{
		nodeID:  nodeID,
		dataDir: dataDir,
		rt:      rt,
		emit:    emit,
		servers: make(map[string]*serverRuntimeEntry),
	}
	eng.tunnelSup = tunnel.NewSupervisor(
		filepath.Join(dataDir, "tunnels"),
		cliBin,
		cliBaseArgs,
		eng.onTunnelStatus,
	)
	return eng, nil
}

func (e *Engine) RuntimeName() string {
	return e.rt.Name()
}

func (e *Engine) SetNodeID(id string) {
	e.mu.Lock()
	e.nodeID = id
	e.mu.Unlock()
}

func (e *Engine) Shutdown() {
	e.tunnelSup.StopAll()
}

func (e *Engine) serverDataDir(serverID string) string {
	return filepath.Join(e.dataDir, "servers", serverID, "data")
}

func (e *Engine) safeFS(serverID string) (*files.SafeFS, error) {
	return files.NewSafeFS(e.serverDataDir(serverID))
}

func (e *Engine) lockOperation(serverID string) func() {
	lock := &e.operations[crc32.ChecksumIEEE([]byte(serverID))%uint32(len(e.operations))]
	lock.Lock()
	return lock.Unlock
}

func (e *Engine) onTunnelStatus(serverID, portKey, status, publicAddr, errCode, errMsg string) {
	if e.emit != nil {
		e.emit(nodegateway.AgentEvent{
			Type:          "tunnel.state",
			NodeID:        e.nodeID,
			ServerID:      serverID,
			PortKey:       portKey,
			TunnelStatus:  status,
			PublicAddress: publicAddr,
			ErrorCode:     errCode,
			ErrorMessage:  errMsg,
		})
	}
}

func (e *Engine) appendConsoleLine(serverID, line string) {
	e.mu.Lock()
	ent, ok := e.servers[serverID]
	promoteRunning := false
	if ok {
		ent.backlog = append(ent.backlog, line)
		if len(ent.backlog) > maxBacklogLines {
			ent.backlog = ent.backlog[len(ent.backlog)-maxBacklogLines:]
		}
		if ent.status == domain.ServerStatusStarting && ent.doneRegex != nil && ent.doneRegex.MatchString(line) {
			ent.status = domain.ServerStatusRunning
			promoteRunning = true
		}
	}
	cid := ""
	if ok {
		cid = ent.containerID
	}
	e.mu.Unlock()

	if e.emit != nil {
		e.emit(nodegateway.AgentEvent{
			Type:        "console.line",
			NodeID:      e.nodeID,
			ServerID:    serverID,
			ConsoleLine: line,
		})
		if promoteRunning {
			e.emit(nodegateway.AgentEvent{
				Type:         "server.state",
				NodeID:       e.nodeID,
				ServerID:     serverID,
				ServerStatus: domain.ServerStatusRunning,
				ContainerID:  cid,
			})
		}
	}
}

func (e *Engine) setServerState(serverID, status, containerID string) {
	e.mu.Lock()
	if ent, ok := e.servers[serverID]; ok {
		ent.status = status
		if containerID != "" {
			ent.containerID = containerID
		}
	}
	e.persistRuntimeStateLocked()
	e.mu.Unlock()

	if e.emit != nil {
		e.emit(nodegateway.AgentEvent{
			Type:         "server.state",
			NodeID:       e.nodeID,
			ServerID:     serverID,
			ServerStatus: status,
			ContainerID:  containerID,
		})
	}
}

func (e *Engine) persistRuntimeStateLocked() {
	snapshot := make(map[string]string, len(e.servers))
	for id, ent := range e.servers {
		snapshot[id] = ent.status
	}
	raw, _ := json.MarshalIndent(snapshot, "", "  ")
	_ = os.WriteFile(filepath.Join(e.dataDir, "agent", "runtime-state.json"), raw, 0o600)
}

func (e *Engine) DeployServer(_ context.Context, req nodegateway.DeployRequest) error {
	unlock := e.lockOperation(req.ServerID)
	sfs, err := e.safeFS(req.ServerID)
	if err != nil {
		unlock()
		return err
	}

	var doneRe *regexp.Regexp
	if req.TemplateSpec.Runtime.StartupDetection.DoneRegex != "" {
		doneRe, _ = regexp.Compile(req.TemplateSpec.Runtime.StartupDetection.DoneRegex)
	}

	e.mu.Lock()
	ent, exists := e.servers[req.ServerID]
	if !exists {
		ent = &serverRuntimeEntry{backlog: make([]string, 0, 64)}
		e.servers[req.ServerID] = ent
	}
	ent.spec = req
	ent.doneRegex = doneRe
	e.mu.Unlock()

	go func() {
		defer unlock()
		bgCtx := context.Background()
		if req.RunInstaller {
			e.setServerState(req.ServerID, domain.ServerStatusInstalling, "")
			err := e.rt.RunInstaller(bgCtx, runtime.InstallOptions{
				DockerOnly:     req.TemplateSpec.Runtime.DockerOnly,
				ServerID:       req.ServerID,
				TemplateSlug:   req.TemplateSpec.Metadata.Slug,
				DataDir:        sfs.BaseDir(),
				Image:          req.TemplateSpec.Install.Image,
				Script:         req.TemplateSpec.Install.Script,
				EnvVars:        req.EnvVars,
				TimeoutSeconds: req.TemplateSpec.Install.TimeoutSeconds,
			}, func(line string) {
				e.appendConsoleLine(req.ServerID, line)
			})
			if err != nil {
				e.appendConsoleLine(req.ServerID, "[Agent] Installation failed: "+err.Error())
				e.setServerState(req.ServerID, domain.ServerStatusInstallFailed, "")
				return
			}
		}

		// Apply declarative config_files (e.g. eula.txt, server.properties)
		for _, cf := range req.TemplateSpec.ConfigFiles {
			expanded := make(map[string]string, len(cf.Set))
			for k, v := range cf.Set {
				expanded[k] = template.ExpandPlaceholders(v, req.EnvVars)
			}
			_ = sfs.PatchPropertiesFile(cf.Path, cf.CreateIfMissing, expanded)
		}

		if !req.StartAfterDeploy {
			e.setServerState(req.ServerID, domain.ServerStatusStopped, "")
			return
		}
		_ = e.startInternal(bgCtx, req)
	}()

	return nil
}

func (e *Engine) startInternal(ctx context.Context, req nodegateway.DeployRequest) error {
	sfs, err := e.safeFS(req.ServerID)
	if err != nil {
		return err
	}

	// Self-heal if previous installation failed and SERVER_JARFILE is not yet present on disk
	if jarName := req.EnvVars["SERVER_JARFILE"]; jarName != "" {
		jarPath := filepath.Join(sfs.BaseDir(), filepath.Base(jarName))
		if _, statErr := os.Stat(jarPath); os.IsNotExist(statErr) {
			e.appendConsoleLine(req.ServerID, "[Agent] "+jarName+" not found; running installer automatically...")
			e.setServerState(req.ServerID, domain.ServerStatusInstalling, "")
			instErr := e.rt.RunInstaller(ctx, runtime.InstallOptions{
				DockerOnly:     req.TemplateSpec.Runtime.DockerOnly,
				ServerID:       req.ServerID,
				TemplateSlug:   req.TemplateSpec.Metadata.Slug,
				DataDir:        sfs.BaseDir(),
				Image:          req.TemplateSpec.Install.Image,
				Script:         req.TemplateSpec.Install.Script,
				EnvVars:        req.EnvVars,
				TimeoutSeconds: req.TemplateSpec.Install.TimeoutSeconds,
			}, func(line string) {
				e.appendConsoleLine(req.ServerID, line)
			})
			if instErr != nil {
				e.appendConsoleLine(req.ServerID, "[Agent] Installation failed: "+instErr.Error())
				e.setServerState(req.ServerID, domain.ServerStatusInstallFailed, "")
				return instErr
			}
		}
	}

	for _, cf := range req.TemplateSpec.ConfigFiles {
		expanded := make(map[string]string, len(cf.Set))
		for k, v := range cf.Set {
			expanded[k] = template.ExpandPlaceholders(v, req.EnvVars)
		}
		_ = sfs.PatchPropertiesFile(cf.Path, cf.CreateIfMissing, expanded)
	}

	var doneRe *regexp.Regexp
	if req.TemplateSpec.Runtime.StartupDetection.DoneRegex != "" {
		doneRe, _ = regexp.Compile(req.TemplateSpec.Runtime.StartupDetection.DoneRegex)
	}

	e.mu.Lock()
	ent, ok := e.servers[req.ServerID]
	if !ok {
		ent = &serverRuntimeEntry{backlog: make([]string, 0, 64)}
		e.servers[req.ServerID] = ent
	}
	ent.spec = req
	ent.doneRegex = doneRe
	ent.stopping = false
	ent.generation++
	generation := ent.generation
	e.mu.Unlock()

	e.setServerState(req.ServerID, domain.ServerStatusStarting, "")

	info, err := e.rt.StartServer(ctx, runtime.StartOptions{
		DockerOnly:      req.TemplateSpec.Runtime.DockerOnly,
		ServerID:        req.ServerID,
		TemplateSlug:    req.TemplateSpec.Metadata.Slug,
		DataDir:         sfs.BaseDir(),
		Image:           req.DockerImage,
		Workdir:         req.TemplateSpec.Runtime.Workdir,
		Command:         req.Command,
		EnvVars:         req.EnvVars,
		CPULimitPercent: req.CPULimitPercent,
		MemoryLimitMB:   req.MemoryLimitMB,
	}, runtime.ContainerCallbacks{
		OnLine: e.appendConsoleLine,
		OnStats: func(stats domain.ServerStats) {
			stats.DiskBytes = sfs.ComputeDiskUsageBytes()
			stats.DiskLimitBytes = int64(req.DiskLimitMB) * 1024 * 1024
			e.mu.Lock()
			if cur, ok := e.servers[req.ServerID]; ok {
				cp := stats
				cur.latestStats = &cp
			}
			e.mu.Unlock()
			if e.emit != nil {
				cp := stats
				e.emit(nodegateway.AgentEvent{
					Type:     "server.stats",
					NodeID:   e.nodeID,
					ServerID: req.ServerID,
					Stats:    &cp,
				})
			}
		},
		OnExit: func(serverID string, exitCode int) {
			go e.handleContainerExit(serverID, generation, exitCode)
		},
	})
	if err != nil {
		e.appendConsoleLine(req.ServerID, "[Agent] Failed to start container: "+err.Error())
		e.setServerState(req.ServerID, domain.ServerStatusCrashed, "")
		return err
	}

	e.mu.Lock()
	ent.containerID = info.ContainerID
	ent.bridgeIP = info.BridgeIP
	ent.portMap = info.PortMap
	if doneRe == nil {
		ent.status = domain.ServerStatusRunning
	}
	e.mu.Unlock()

	if doneRe == nil {
		e.setServerState(req.ServerID, domain.ServerStatusRunning, info.ContainerID)
	}
	_ = e.tunnelSup.Sync(req.ServerID, info.BridgeIP, req.ProxlaneToken, remapTunnelSpecs(req.Tunnels, info.PortMap))
	return nil
}

func remapTunnelSpecs(specs []nodegateway.TunnelPortSpec, portMap map[int]int) []nodegateway.TunnelPortSpec {
	if len(portMap) == 0 {
		return specs
	}
	out := make([]nodegateway.TunnelPortSpec, len(specs))
	for i, sp := range specs {
		if mapped, ok := portMap[sp.ContainerPort]; ok && mapped > 0 {
			sp.ContainerPort = mapped
		}
		out[i] = sp
	}
	return out
}

func (e *Engine) handleContainerExit(serverID string, generation uint64, exitCode int) {
	unlock := e.lockOperation(serverID)
	defer unlock()

	e.mu.Lock()
	ent, ok := e.servers[serverID]
	if !ok || ent.generation != generation {
		e.mu.Unlock()
		return
	}
	wasStopping := ent.stopping
	spec := ent.spec
	ent.bridgeIP = ""
	ent.latestStats = nil
	e.mu.Unlock()
	e.tunnelSup.Stop(serverID)

	for _, t := range spec.Tunnels {
		if e.emit != nil {
			e.emit(nodegateway.AgentEvent{
				Type:         "tunnel.state",
				NodeID:       e.nodeID,
				ServerID:     serverID,
				PortKey:      t.PortKey,
				TunnelStatus: domain.TunnelStatusStopped,
			})
		}
	}

	if wasStopping || exitCode == 0 {
		e.setServerState(serverID, domain.ServerStatusStopped, "")
		return
	}

	// Unexpected crash: check crash loop threshold (max 3 restarts in 5 minutes)
	e.mu.Lock()
	now := time.Now()
	recent := make([]time.Time, 0, len(ent.crashTimes)+1)
	for _, t := range ent.crashTimes {
		if now.Sub(t) < 5*time.Minute {
			recent = append(recent, t)
		}
	}
	recent = append(recent, now)
	ent.crashTimes = recent
	shouldRestart := spec.AutoRestartOnCrash && len(recent) <= 3
	attempt := len(recent)
	e.mu.Unlock()

	e.setServerState(serverID, domain.ServerStatusCrashed, "")
	if shouldRestart {
		delay := time.Duration(attempt*2) * time.Second
		e.appendConsoleLine(serverID, "[Agent] Crash detected. Auto-restarting server shortly...")
		go func() {
			time.Sleep(delay)
			unlock := e.lockOperation(serverID)
			defer unlock()
			e.mu.Lock()
			current := e.servers[serverID]
			restart := current == ent && current.generation == generation &&
				!current.stopping && current.status == domain.ServerStatusCrashed
			e.mu.Unlock()
			if restart {
				_ = e.startInternal(context.Background(), spec)
			}
		}()
	} else if spec.AutoRestartOnCrash {
		e.appendConsoleLine(serverID, "[Agent] Crash loop detected (3 crashes in 5m). Auto-restart paused.")
	}
}

func (e *Engine) PowerAction(ctx context.Context, serverID, action string, spec *nodegateway.DeployRequest) error {
	switch action {
	case "start":
		if spec == nil {
			return domain.ErrValidation("起動構成が指定されていません。", nil)
		}
		unlock := e.lockOperation(serverID)
		go func() {
			defer unlock()
			_ = e.startInternal(context.Background(), *spec)
		}()
		return nil

	case "stop", "kill":
		unlock := e.lockOperation(serverID)
		defer unlock()
		return e.stopInternal(ctx, serverID, action == "kill")

	case "restart":
		unlock := e.lockOperation(serverID)
		e.mu.Lock()
		ent, ok := e.servers[serverID]
		if ok && spec == nil {
			cp := ent.spec
			spec = &cp
		}
		e.mu.Unlock()
		if spec == nil {
			unlock()
			return domain.ErrValidation("再起動構成が不足しています。", nil)
		}
		if err := e.stopInternal(ctx, serverID, false); err != nil {
			unlock()
			return err
		}
		go func() {
			defer unlock()
			_ = e.startInternal(context.Background(), *spec)
		}()
		return nil

	default:
		return domain.ErrValidation("不正な電源アクションです: "+action, nil)
	}
}

func (e *Engine) stopInternal(ctx context.Context, serverID string, force bool) error {
	e.mu.Lock()
	ent := e.servers[serverID]
	var stopSpec template.StopSpec
	var wasStopping bool
	if ent != nil {
		wasStopping = ent.stopping
		ent.stopping = true
		stopSpec = ent.spec.TemplateSpec.Runtime.Stop
	}
	e.mu.Unlock()

	var err error
	if force {
		err = e.rt.KillServer(ctx, serverID)
	} else {
		err = e.rt.StopServer(ctx, serverID, stopSpec.Type, stopSpec.Command, stopSpec.TimeoutSeconds)
	}
	if err != nil {
		if ent != nil {
			e.mu.Lock()
			ent.stopping = wasStopping
			e.mu.Unlock()
		}
		return fmt.Errorf("stop game server: %w", err)
	}
	e.tunnelSup.Stop(serverID)
	e.setServerState(serverID, domain.ServerStatusStopped, "")
	return nil
}

func (e *Engine) SendCommand(ctx context.Context, serverID, command string) error {
	return e.rt.WriteStdin(ctx, serverID, command)
}

func (e *Engine) SyncTunnel(_ context.Context, req nodegateway.TunnelSyncRequest) error {
	e.mu.Lock()
	ent, ok := e.servers[req.ServerID]
	var bridgeIP string
	var portMap map[int]int
	if ok {
		ent.spec.ProxlaneToken = req.ProxlaneToken
		ent.spec.Tunnels = req.Tunnels
		bridgeIP = ent.bridgeIP
		portMap = ent.portMap
	}
	e.mu.Unlock()

	if bridgeIP == "" {
		return nil
	}
	return e.tunnelSup.Sync(req.ServerID, bridgeIP, req.ProxlaneToken, remapTunnelSpecs(req.Tunnels, portMap))
}

func (e *Engine) DeleteServerData(ctx context.Context, serverID string) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	if err := e.stopInternal(ctx, serverID, false); err != nil {
		return err
	}
	if err := e.rt.RemoveServer(ctx, serverID); err != nil {
		return fmt.Errorf("remove game server runtime: %w", err)
	}

	for _, directory := range []string{"servers", "tunnels", "backups"} {
		if err := os.RemoveAll(filepath.Join(e.dataDir, directory, serverID)); err != nil {
			return fmt.Errorf("remove game server %s directory: %w", directory, err)
		}
	}

	e.mu.Lock()
	delete(e.servers, serverID)
	e.persistRuntimeStateLocked()
	e.mu.Unlock()
	return nil
}

func (e *Engine) GetConsoleBacklog(_ context.Context, serverID string) ([]string, *domain.ServerStats, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	ent, ok := e.servers[serverID]
	if !ok {
		return []string{}, nil, nil
	}
	lines := append([]string{}, ent.backlog...)
	var stats *domain.ServerStats
	if ent.latestStats != nil {
		cp := *ent.latestStats
		stats = &cp
	}
	return lines, stats, nil
}

// --- File & Backup operations delegated through SafeFS ---

func (e *Engine) ListFiles(serverID, relPath string) ([]domain.FileEntry, error) {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return nil, err
	}
	return sfs.List(relPath)
}

func (e *Engine) ReadFile(serverID, relPath string, maxBytes int64) ([]byte, error) {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return nil, err
	}
	return sfs.ReadBytes(relPath, maxBytes)
}

func (e *Engine) WriteFile(serverID, relPath string, data []byte, diskLimitMB int) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return err
	}
	return sfs.WriteBytes(relPath, data, diskLimitMB)
}

func (e *Engine) UploadStream(serverID, relPath string, r io.Reader, diskLimitMB int) (int64, error) {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return 0, err
	}
	return sfs.WriteStream(relPath, r, diskLimitMB)
}

func (e *Engine) DownloadStream(serverID, relPath string, w io.Writer) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return err
	}
	return sfs.ReadStream(relPath, w)
}

func (e *Engine) MutateFile(serverID, op, srcPath, dstPath string) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return err
	}
	return sfs.Mutate(op, srcPath, dstPath)
}

func (e *Engine) CompressFiles(serverID string, paths []string, destArchive, format string, diskLimitMB int) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return err
	}
	return sfs.Compress(paths, destArchive, format, diskLimitMB)
}

func (e *Engine) DecompressArchive(serverID, archivePath, destDir string, diskLimitMB int) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return err
	}
	return sfs.Decompress(archivePath, destDir, diskLimitMB)
}

func (e *Engine) CreateLocalBackup(serverID, backupID string) (string, int64, string, error) {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return "", 0, "", err
	}
	dest := filepath.Join(e.dataDir, "backups", serverID, backupID+".tar.gz")
	size, sum, err := sfs.ArchiveEntireDirToTarGz(dest)
	return dest, size, sum, err
}

func (e *Engine) RestoreLocalBackup(ctx context.Context, serverID, storagePath string, diskLimitMB int) error {
	unlock := e.lockOperation(serverID)
	defer unlock()
	sfs, err := e.safeFS(serverID)
	if err != nil {
		return err
	}
	return sfs.RestoreFromTarGz(storagePath, diskLimitMB, func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		return e.stopInternal(ctx, serverID, false)
	})
}

func (e *Engine) DeleteLocalBackup(storagePath string) error {
	if storagePath == "" {
		return nil
	}
	_ = os.Remove(storagePath)
	return nil
}
