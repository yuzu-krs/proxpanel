package runtime

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

// MockRuntime simulates isolated Docker game containers for Windows/macOS local dev and CI without requiring Docker Desktop.
type MockRuntime struct {
	mu         sync.Mutex
	containers map[string]*mockProc
	ipSeq      int
}

type mockProc struct {
	containerID   string
	bridgeIP      string
	stdinCh       chan string
	cancel        context.CancelFunc
	done          chan struct{}
	memoryLimitMB int
	startedAt     time.Time
}

func NewMockRuntime() *MockRuntime {
	return &MockRuntime{
		containers: make(map[string]*mockProc),
		ipSeq:      10,
	}
}

func (m *MockRuntime) Name() string {
	return "mock-container-runtime"
}

func (m *MockRuntime) EnsureNetwork(_ context.Context) error {
	return nil
}

func (m *MockRuntime) RunInstaller(ctx context.Context, opts InstallOptions, onLine func(string)) error {
	if onLine != nil {
		onLine(fmt.Sprintf("[Installer] Preparing container (%s)...", opts.Image))
	}
	if err := os.MkdirAll(filepath.Join(opts.DataDir, "logs"), 0o750); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(opts.DataDir, "plugins"), 0o750); err != nil {
		return err
	}
	jarName := opts.EnvVars["SERVER_JARFILE"]
	if jarName == "" {
		jarName = "server.jar"
	}
	ver := opts.EnvVars["MC_VERSION"]
	if ver == "" {
		ver = "1.21.4"
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(250 * time.Millisecond):
	}
	placeholderJar := []byte(fmt.Sprintf("MOCK-MINECRAFT-SERVER-JAR version=%s\n", ver))
	if err := os.WriteFile(filepath.Join(opts.DataDir, jarName), placeholderJar, 0o640); err != nil {
		return err
	}
	if onLine != nil {
		onLine(fmt.Sprintf("[Installer] Downloaded and verified %s (Minecraft %s)", jarName, ver))
		onLine("[Installer] Installation completed successfully.")
	}
	return nil
}

func (m *MockRuntime) StartServer(_ context.Context, opts StartOptions, cb ContainerCallbacks) (*RunningInfo, error) {
	m.mu.Lock()
	if existing, ok := m.containers[opts.ServerID]; ok {
		m.mu.Unlock()
		return &RunningInfo{ContainerID: existing.containerID, BridgeIP: existing.bridgeIP}, nil
	}
	m.ipSeq++
	ip := fmt.Sprintf("172.30.0.%d", (m.ipSeq%240)+10)
	cid := "mock-" + domain.ShortID(opts.ServerID)
	runCtx, cancel := context.WithCancel(context.Background())
	proc := &mockProc{
		containerID:   cid,
		bridgeIP:      ip,
		stdinCh:       make(chan string, 32),
		cancel:        cancel,
		done:          make(chan struct{}),
		memoryLimitMB: opts.MemoryLimitMB,
		startedAt:     time.Now().UTC(),
	}
	m.containers[opts.ServerID] = proc
	m.mu.Unlock()

	go m.simulateServerLoop(runCtx, opts, proc, cb)
	return &RunningInfo{ContainerID: cid, BridgeIP: ip}, nil
}

func (m *MockRuntime) simulateServerLoop(ctx context.Context, opts StartOptions, proc *mockProc, cb ContainerCallbacks) {
	exitCode := 0
	defer func() {
		m.mu.Lock()
		delete(m.containers, opts.ServerID)
		m.mu.Unlock()
		close(proc.done)
		if cb.OnExit != nil {
			cb.OnExit(opts.ServerID, exitCode)
		}
	}()

	emit := func(msg string) {
		ts := time.Now().Format("15:04:05")
		line := fmt.Sprintf("[%s INFO]: %s", ts, msg)
		if cb.OnLine != nil {
			cb.OnLine(opts.ServerID, line)
		}
		logPath := filepath.Join(opts.DataDir, "logs", "latest.log")
		if f, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o640); err == nil {
			_, _ = f.WriteString(line + "\n")
			_ = f.Close()
		}
	}

	ver := opts.EnvVars["MC_VERSION"]
	if ver == "" {
		ver = "1.21.4"
	}
	emit(fmt.Sprintf("Starting minecraft server version %s (%s)", ver, strings.Join(opts.Command, " ")))
	emit("Loading properties & preparing spawn area: 0%")

	select {
	case <-ctx.Done():
		return
	case <-time.After(300 * time.Millisecond):
	}
	emit(`Done (0.312s)! For help, type "help"`)

	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	tickCount := 0

	for {
		select {
		case <-ctx.Done():
			emit("Stopping server")
			emit("Saving worlds and closing chunks...")
			return
		case cmdLine := <-proc.stdinCh:
			trimmed := strings.TrimSpace(cmdLine)
			if trimmed == "" {
				continue
			}
			emit("> " + trimmed)
			lower := strings.ToLower(trimmed)
			switch {
			case lower == "stop":
				emit("Stopping the server")
				emit("Saving worlds...")
				return
			case lower == "simulate-crash":
				emit("Encountered an unexpected exception (Simulated Crash)")
				exitCode = 1
				return
			case lower == "list":
				emit(fmt.Sprintf("There are 0 of a max of %s players online:", opts.EnvVars["MAX_PLAYERS"]))
			case lower == "help":
				emit("Available commands: help, list, say <msg>, whitelist <add|list>, save-all, stop")
			case strings.HasPrefix(lower, "say "):
				emit("[Server] " + strings.TrimSpace(trimmed[4:]))
			default:
				emit("Executed command: " + trimmed)
			}
		case <-ticker.C:
			tickCount++
			if cb.OnStats != nil {
				uptime := int64(time.Since(proc.startedAt).Seconds())
				wave := math.Sin(float64(tickCount) * 0.5)
				cpu := 14.5 + wave*6.2
				if cpu < 2.0 {
					cpu = 2.0
				}
				memLimit := int64(proc.memoryLimitMB) * 1024 * 1024
				memUsed := int64(float64(memLimit) * (0.42 + 0.03*wave))
				cb.OnStats(domain.ServerStats{
					ServerID:         opts.ServerID,
					State:            domain.ServerStatusRunning,
					CPUPercent:       math.Round(cpu*10) / 10,
					MemoryBytes:      memUsed,
					MemoryLimitBytes: memLimit,
					NetRxBytes:       int64(tickCount) * 14200,
					NetTxBytes:       int64(tickCount) * 38900,
					UptimeSeconds:    uptime,
					Timestamp:        domain.NowUTC(),
				})
			}
		}
	}
}

func (m *MockRuntime) StopServer(_ context.Context, serverID, _, stopCommand string, timeoutSec int) error {
	m.mu.Lock()
	proc, ok := m.containers[serverID]
	m.mu.Unlock()
	if !ok {
		return nil
	}
	if stopCommand != "" {
		select {
		case proc.stdinCh <- stopCommand:
		default:
		}
	} else {
		proc.cancel()
	}
	waitDur := time.Duration(timeoutSec) * time.Second
	if waitDur <= 0 || waitDur > 5*time.Second {
		waitDur = 2 * time.Second
	}
	select {
	case <-proc.done:
	case <-time.After(waitDur):
		proc.cancel()
		<-proc.done
	}
	return nil
}

func (m *MockRuntime) KillServer(_ context.Context, serverID string) error {
	m.mu.Lock()
	proc, ok := m.containers[serverID]
	m.mu.Unlock()
	if !ok {
		return nil
	}
	proc.cancel()
	<-proc.done
	return nil
}

func (m *MockRuntime) WriteStdin(_ context.Context, serverID, command string) error {
	m.mu.Lock()
	proc, ok := m.containers[serverID]
	m.mu.Unlock()
	if !ok {
		return domain.ErrConflict("SERVER_NOT_RUNNING", "サーバーが稼働していないためコマンドを送信できません。", nil)
	}
	select {
	case proc.stdinCh <- command:
		return nil
	default:
		return fmt.Errorf("stdin buffer full")
	}
}

func (m *MockRuntime) RemoveServer(ctx context.Context, serverID string) error {
	return m.KillServer(ctx, serverID)
}
