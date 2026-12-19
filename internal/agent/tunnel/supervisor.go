package tunnel

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
)

type StatusCallback func(serverID, portKey, status, publicAddr, errCode, errMsg string)

// Supervisor manages isolated per-server `proxlane start --config <proxlane.yml>` processes.
type Supervisor struct {
	tunnelsDir string
	cliBin     string
	cliBaseArg []string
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
	return &Supervisor{
		tunnelsDir: tunnelsDir,
		cliBin:     cliBin,
		cliBaseArg: cliBaseArg,
		onStatus:   onStatus,
		workers:    make(map[string]*tunnelWorker),
	}
}

var fallbackURLRegex = regexp.MustCompile(`([a-zA-Z0-9.-]+\.proxlane\.com):([0-9]{2,5})`)

// Sync writes /var/lib/proxpanel/tunnels/<serverID>/proxlane.yml targeting containerIP and starts/restarts or stops the process.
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
		cfg.Tunnels[sp.PortKey] = proxlane.TunnelEntry{
			Protocol:   sp.Protocol,
			Local:      fmt.Sprintf("%s:%d", containerIP, sp.ContainerPort),
			Subdomain:  sp.Subdomain,
			RemotePort: sp.RemotePort,
			ExpiresIn:  sp.ExpiresIn,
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
		case <-time.After(3 * time.Second):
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
		fatalErr := s.runOnce(ctx, serverID, cfgPath, token, specs)
		if ctx.Err() != nil || fatalErr {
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

func (s *Supervisor) runOnce(ctx context.Context, serverID, cfgPath, token string, specs []nodegateway.TunnelPortSpec) (fatal bool) {
	args := append([]string{}, s.cliBaseArg...)
	args = append(args, "start", "--config", cfgPath, "--log-format", "json")

	cmd := exec.CommandContext(ctx, s.cliBin, args...)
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
	cmd.Stderr = cmd.Stdout

	if err := cmd.Start(); err != nil {
		for _, sp := range specs {
			if s.onStatus != nil {
				s.onStatus(serverID, sp.PortKey, domain.TunnelStatusError, "", "CLI_EXEC_FAILED", err.Error())
			}
		}
		return true
	}

	stopRetry := false
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var ev proxlane.JSONLEvent
		if strings.HasPrefix(line, "{") && json.Unmarshal([]byte(line), &ev) == nil && ev.Event != "" {
			switch ev.Event {
			case "tunnel_ready":
				addr := fmt.Sprintf("%s:%d", ev.PublicHost, ev.PublicPort)
				if ev.Protocol == "http" {
					if ev.PublicURL != "" {
						addr = ev.PublicURL
					} else {
						addr = "https://" + ev.PublicHost
					}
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
					s.onStatus(serverID, ev.Tunnel, domain.TunnelStatusReconnecting, "", "", ev.Reason)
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
				if ev.Code == "AUTH_INVALID" || ev.Code == "QUOTA_EXCEEDED" || ev.Code == "BANDWIDTH_LIMIT_REACHED" || ev.Code == "UDP_NOT_ALLOWED" {
					stopRetry = true
				}
			}
			continue
		}

		// Fallback parser for plain-text CLI output
		if m := fallbackURLRegex.FindStringSubmatch(line); len(m) == 3 && len(specs) > 0 {
			portNum, _ := strconv.Atoi(m[2])
			addr := fmt.Sprintf("%s:%d", m[1], portNum)
			if s.onStatus != nil {
				s.onStatus(serverID, specs[0].PortKey, domain.TunnelStatusConnected, addr, "", "")
			}
		}
	}

	_ = cmd.Wait()
	return stopRetry
}
