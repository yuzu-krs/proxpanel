package tunnel

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
)

type StatusCallback func(serverID, portKey, status, publicAddr, errCode, errMsg string)

// Supervisor manages isolated per-server `proxlane start --config <proxlane.yml>` child processes.
type Supervisor struct {
	tunnelsDir string
	cliBin     string
	cliBaseArg []string
	caps       proxlane.StartCapabilities
	onStatus   StatusCallback

	mu      sync.Mutex
	workers map[string]*tunnelWorker
}

type tunnelWorker struct {
	cancel context.CancelFunc
	done   chan struct{}
}

func NewSupervisor(tunnelsDir, cliBin string, cliBaseArg []string, onStatus StatusCallback) *Supervisor {
	_ = os.MkdirAll(tunnelsDir, 0o700)
	caps := proxlane.ProbeStartCapabilities(context.Background(), cliBin, cliBaseArg)
	return &Supervisor{
		tunnelsDir: tunnelsDir,
		cliBin:     cliBin,
		cliBaseArg: cliBaseArg,
		caps:       caps,
		onStatus:   onStatus,
		workers:    make(map[string]*tunnelWorker),
	}
}

var (
	plainNameBracketRe = regexp.MustCompile(`\[([a-zA-Z0-9_-]+)\]`)
	plainHTTPURLRe     = regexp.MustCompile(`(https://[a-zA-Z0-9.-]+(?::[0-9]{2,5})?|http://(?:[a-zA-Z0-9-]+\.)*proxlane\.[a-zA-Z0-9.-]+(?::[0-9]{2,5})?)`)
	plainHostPortRe    = regexp.MustCompile(`(?:(?:tcp|udp)://)?((?:[a-zA-Z0-9-]+\.)*proxlane\.[a-zA-Z0-9.-]+:[0-9]{2,5})`)
)

func parsePlainTunnelLine(line string, specs []nodegateway.TunnelPortSpec) (portKey, publicAddr string, ok bool) {
	if len(specs) == 0 {
		return "", "", false
	}
	if m := plainNameBracketRe.FindStringSubmatch(line); len(m) == 2 {
		for _, sp := range specs {
			if sp.PortKey == m[1] {
				portKey = sp.PortKey
				break
			}
		}
	}
	if portKey == "" {
		portKey = specs[0].PortKey
	}

	var targetProto string
	for _, sp := range specs {
		if sp.PortKey == portKey {
			targetProto = sp.Protocol
			break
		}
	}

	if targetProto == "http" {
		if m := plainHTTPURLRe.FindStringSubmatch(line); len(m) == 2 {
			return portKey, m[1], true
		}
	}
	if m := plainHostPortRe.FindStringSubmatch(line); len(m) == 2 {
		return portKey, m[1], true
	}
	if m := plainHTTPURLRe.FindStringSubmatch(line); len(m) == 2 {
		return portKey, m[1], true
	}
	return "", "", false
}

// IsFatalTunnelError returns true for policy, quota, endpoint-reservation, and authentication errors
// defined in Proxlane's agent-integration.md where the CLI exits with status 1 and must not be tight-loop retried.
func IsFatalTunnelError(code string) bool {
	c := strings.ToUpper(strings.TrimSpace(code))
	if strings.HasPrefix(c, "PLAN_") || strings.HasPrefix(c, "ENDPOINT_") || strings.HasPrefix(c, "AUTH_") {
		return true
	}
	switch c {
	case "TCP_SUBDOMAIN_PORT_MISMATCH",
		"CREDENTIAL_REVOKED",
		"ACCOUNT_SUSPENDED",
		"QUOTA_EXCEEDED",
		"BANDWIDTH_LIMIT_REACHED",
		"UDP_NOT_ALLOWED":
		return true
	default:
		return false
	}
}

// Sync writes <tunnelsDir>/<serverID>/proxlane.yml targeting containerIP and starts/restarts or stops the process.
func (s *Supervisor) Sync(serverID, containerIP, agentToken string, specs []nodegateway.TunnelPortSpec) error {
	s.Stop(serverID)

	enabledSpecs := make([]nodegateway.TunnelPortSpec, 0, len(specs))
	for _, sp := range specs {
		if sp.Enabled {
			enabledSpecs = append(enabledSpecs, sp)
		} else if s.onStatus != nil {
			s.onStatus(serverID, sp.PortKey, domain.TunnelStatusStopped, "", "", "")
		}
	}
	if len(enabledSpecs) == 0 || containerIP == "" {
		return nil
	}

	if strings.TrimSpace(agentToken) == "" {
		for _, sp := range enabledSpecs {
			if s.onStatus != nil {
				s.onStatus(serverID, sp.PortKey, domain.TunnelStatusError, "", "PROXLANE_UNCONFIGURED", "Proxlane Automation Token が未設定です。")
			}
		}
		return nil
	}

	cfg := proxlane.FileConfig{
		Tunnels: make(map[string]proxlane.TunnelEntry, len(enabledSpecs)),
	}
	for _, sp := range enabledSpecs {
		proto := strings.ToLower(strings.TrimSpace(sp.Protocol))
		sub := strings.TrimSpace(sp.Subdomain)
		remPort := sp.RemotePort
		if proto == "udp" {
			sub = ""
		}
		if proto == "http" {
			remPort = 0
		}
		cfg.Tunnels[sp.PortKey] = proxlane.TunnelEntry{
			Protocol:   proto,
			Local:      net.JoinHostPort(containerIP, strconv.Itoa(sp.ContainerPort)),
			Subdomain:  sub,
			RemotePort: remPort,
			ExpiresIn:  strings.TrimSpace(sp.ExpiresIn),
		}
		if s.onStatus != nil {
			s.onStatus(serverID, sp.PortKey, domain.TunnelStatusStarting, "", "", "")
		}
	}

	ymlBytes, err := proxlane.RenderYAML(serverID, cfg)
	if err != nil {
		return err
	}
	srvDir := filepath.Join(s.tunnelsDir, serverID)
	if err := os.MkdirAll(srvDir, 0o700); err != nil {
		return err
	}
	cfgPath := filepath.Join(srvDir, "proxlane.yml")
	if err := os.WriteFile(cfgPath, ymlBytes, 0o600); err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(context.Background())
	w := &tunnelWorker{cancel: cancel, done: make(chan struct{})}

	s.mu.Lock()
	s.workers[serverID] = w
	s.mu.Unlock()

	go s.superviseLoop(ctx, w.done, serverID, cfgPath, agentToken, enabledSpecs)
	return nil
}

func (s *Supervisor) Stop(serverID string) {
	s.mu.Lock()
	w, ok := s.workers[serverID]
	if ok {
		delete(s.workers, serverID)
	}
	s.mu.Unlock()

	if ok {
		w.cancel()
		select {
		case <-w.done:
		case <-time.After(4 * time.Second):
		}
	}
}

func (s *Supervisor) StopAll() {
	s.mu.Lock()
	ids := make([]string, 0, len(s.workers))
	for id := range s.workers {
		ids = append(ids, id)
	}
	s.mu.Unlock()
	for _, id := range ids {
		s.Stop(id)
	}
}

func (s *Supervisor) superviseLoop(ctx context.Context, done chan struct{}, serverID, cfgPath, token string, specs []nodegateway.TunnelPortSpec) {
	defer close(done)
	backoff := time.Second

	for {
		if ctx.Err() != nil {
			return
		}
		stopRetry := s.runOnce(ctx, serverID, cfgPath, token, specs)
		if ctx.Err() != nil || stopRetry {
			return
		}
		for _, sp := range specs {
			if s.onStatus != nil {
				s.onStatus(serverID, sp.PortKey, domain.TunnelStatusReconnecting, "", "", "")
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff *= 2
		if backoff > 30*time.Second {
			backoff = 30 * time.Second
		}
	}
}

func (s *Supervisor) runOnce(ctx context.Context, serverID, cfgPath, token string, specs []nodegateway.TunnelPortSpec) (stopRetry bool) {
	clientCfgPath := filepath.Join(filepath.Dir(cfgPath), "client.yaml")
	clientName := proxlane.ClientNameForTarget(serverID)

	args := append([]string{}, s.cliBaseArg...)
	args = append(args, "start", "--config", cfgPath)
	if s.caps.ClientConfig {
		args = append(args, "--client-config", clientCfgPath)
	}
	if s.caps.ClientName {
		args = append(args, "--client-name", clientName)
	}
	if s.caps.LogFormat {
		args = append(args, "--log-format", "json")
	}
	if s.caps.NoLocalCheck {
		args = append(args, "--no-local-check")
	}
	if s.caps.NoAutoUpdate {
		args = append(args, "--no-auto-update")
	}

	cmd := exec.CommandContext(ctx, s.cliBin, args...)
	// Send SIGTERM first so Proxlane CLI closes the Relay control stream and frees active tunnel slots immediately.
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
			return cmd.Process.Kill()
		}
		return nil
	}
	cmd.WaitDelay = 3 * time.Second

	env := make([]string, 0, len(os.Environ())+2)
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "PROXLANE_AGENT_TOKEN=") && !strings.HasPrefix(kv, "PROXLANE_NO_AUTO_UPDATE=") {
			env = append(env, kv)
		}
	}
	env = append(env, "PROXLANE_AGENT_TOKEN="+token, "PROXLANE_NO_AUTO_UPDATE=1")
	cmd.Env = env

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return false
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return false
	}

	if err := cmd.Start(); err != nil {
		for _, sp := range specs {
			if s.onStatus != nil {
				s.onStatus(serverID, sp.PortKey, domain.TunnelStatusError, "", "CLI_EXEC_FAILED", err.Error())
			}
		}
		return true
	}

	var stateMu sync.Mutex
	sawEvent := false
	var lastStderr string
	var stderrWG sync.WaitGroup
	stderrWG.Add(1)
	go func() {
		defer stderrWG.Done()
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			txt := strings.TrimSpace(sc.Text())
			if txt == "" {
				continue
			}
			stateMu.Lock()
			lastStderr = txt
			stateMu.Unlock()
			// If running an older CLI without `--log-format json`, also inspect stderr for plain-text tunnel URLs
			if !s.caps.LogFormat {
				if pk, addr, ok := parsePlainTunnelLine(txt, specs); ok {
					stateMu.Lock()
					sawEvent = true
					stateMu.Unlock()
					if s.onStatus != nil {
						s.onStatus(serverID, pk, domain.TunnelStatusConnected, addr, "", "")
					}
				}
			}
		}
	}()

	expiredTunnels := make(map[string]struct{})
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var ev proxlane.JSONLEvent
		if strings.HasPrefix(line, "{") && json.Unmarshal([]byte(line), &ev) == nil && ev.Event != "" {
			stateMu.Lock()
			sawEvent = true
			stateMu.Unlock()
			switch ev.Event {
			case "tunnel_ready":
				var addr string
				if ev.Protocol == "http" {
					if ev.PublicURL != "" {
						addr = ev.PublicURL
					} else {
						addr = "https://" + ev.PublicHost
					}
				} else if ev.PublicHost != "" && ev.PublicPort > 0 {
					addr = fmt.Sprintf("%s:%d", ev.PublicHost, ev.PublicPort)
				} else if ev.PublicURL != "" {
					addr = strings.TrimPrefix(strings.TrimPrefix(ev.PublicURL, "tcp://"), "udp://")
				}
				portKey := ev.Tunnel
				if portKey == "" && len(specs) > 0 {
					portKey = specs[0].PortKey
				}
				if s.onStatus != nil {
					s.onStatus(serverID, portKey, domain.TunnelStatusConnected, addr, "", "")
				}

			case "tunnel_reconnecting":
				if s.onStatus != nil && ev.Tunnel != "" {
					msg := ev.Reason
					if ev.Error != "" {
						msg = msg + ": " + ev.Error
					}
					s.onStatus(serverID, ev.Tunnel, domain.TunnelStatusReconnecting, "", "", msg)
				}

			case "tunnel_stopped":
				portKey := ev.Tunnel
				if portKey == "" && len(specs) > 0 {
					portKey = specs[0].PortKey
				}
				if s.onStatus != nil && portKey != "" {
					s.onStatus(serverID, portKey, domain.TunnelStatusStopped, "", ev.Reason, "")
				}
				if ev.Reason == "publication_expired" {
					expiredTunnels[portKey] = struct{}{}
					if len(expiredTunnels) >= len(specs) {
						stopRetry = true
					}
				}

			case "tunnel_error":
				targets := specs
				if ev.Tunnel != "" {
					targets = []nodegateway.TunnelPortSpec{{PortKey: ev.Tunnel}}
				}
				for _, t := range targets {
					if s.onStatus != nil {
						s.onStatus(serverID, t.PortKey, domain.TunnelStatusError, "", ev.Code, ev.Message)
					}
				}
				if IsFatalTunnelError(ev.Code) {
					stopRetry = true
				}
			}
			continue
		}

		// Plain-text fallback parser for CLI versions without `--log-format json`
		if pk, addr, ok := parsePlainTunnelLine(line, specs); ok {
			stateMu.Lock()
			sawEvent = true
			stateMu.Unlock()
			if s.onStatus != nil {
				s.onStatus(serverID, pk, domain.TunnelStatusConnected, addr, "", "")
			}
		}
	}

	stderrWG.Wait()
	waitErr := cmd.Wait()

	stateMu.Lock()
	hadEvent := sawEvent
	errDetail := lastStderr
	stateMu.Unlock()

	if waitErr != nil && ctx.Err() == nil && !hadEvent {
		if errDetail == "" {
			errDetail = waitErr.Error()
		}
		for _, sp := range specs {
			if s.onStatus != nil {
				s.onStatus(serverID, sp.PortKey, domain.TunnelStatusError, "", "CLI_CONFIG_OR_INIT_ERROR", errDetail)
			}
		}
		return true
	}

	return stopRetry
}
