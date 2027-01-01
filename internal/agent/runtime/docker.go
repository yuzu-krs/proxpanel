package runtime

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

const (
	dockerAPIVersion = "v1.44"
	isolatedNetName  = "proxpanel_games"
)

// DockerRuntime talks directly to Docker Engine API over Unix socket or TCP with zero bloated SDK dependencies.
type DockerRuntime struct {
	httpClient *http.Client
	dialer     func(ctx context.Context, network, addr string) (net.Conn, error)
	baseHost   string

	mu       sync.Mutex
	attached map[string]context.CancelFunc
}

// NewAutoRuntime selects DockerRuntime when reachable, HostJavaRuntime when Java is installed on the host,
// or MockRuntime when PROXPANEL_RUNTIME=mock or neither Docker nor Java is available.
func NewAutoRuntime(ctx context.Context, mode string) (ContainerRuntime, error) {
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode == "mock" {
		return NewMockRuntime(), nil
	}
	if mode == "host" || mode == "java" {
		return NewHostJavaRuntime()
	}
	dr, err := NewDockerRuntime()
	if err == nil {
		pingCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		if pingErr := dr.Ping(pingCtx); pingErr == nil {
			return dr, nil
		} else if mode == "docker" {
			return nil, fmt.Errorf("docker engine unreachable: %w", pingErr)
		}
	} else if mode == "docker" {
		return nil, err
	}
	if hj, hjErr := NewHostJavaRuntime(); hjErr == nil {
		return hj, nil
	}
	return NewMockRuntime(), nil
}

func NewDockerRuntime() (*DockerRuntime, error) {
	host := strings.TrimSpace(os.Getenv("DOCKER_HOST"))
	if host == "" {
		if runtime.GOOS == "windows" {
			host = "tcp://127.0.0.1:2375"
		} else {
			host = "unix:///var/run/docker.sock"
		}
	}

	var dialFn func(ctx context.Context, network, addr string) (net.Conn, error)
	baseHost := "http://docker"

	if strings.HasPrefix(host, "unix://") {
		sockPath := strings.TrimPrefix(host, "unix://")
		d := &net.Dialer{Timeout: 5 * time.Second}
		dialFn = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return d.DialContext(ctx, "unix", sockPath)
		}
	} else if strings.HasPrefix(host, "tcp://") || strings.HasPrefix(host, "http://") {
		addr := strings.TrimPrefix(strings.TrimPrefix(host, "tcp://"), "http://")
		d := &net.Dialer{Timeout: 5 * time.Second}
		dialFn = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return d.DialContext(ctx, "tcp", addr)
		}
	} else {
		return nil, fmt.Errorf("unsupported DOCKER_HOST: %s", host)
	}

	tr := &http.Transport{DialContext: dialFn}
	return &DockerRuntime{
		httpClient: &http.Client{Transport: tr},
		dialer:     dialFn,
		baseHost:   baseHost,
		attached:   make(map[string]context.CancelFunc),
	}, nil
}

func (d *DockerRuntime) Name() string {
	return "docker-engine"
}

func (d *DockerRuntime) apiURL(path string) string {
	return fmt.Sprintf("%s/%s%s", d.baseHost, dockerAPIVersion, path)
}

func (d *DockerRuntime) Ping(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.baseHost+"/_ping", nil)
	if err != nil {
		return err
	}
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("docker ping status %d", resp.StatusCode)
	}
	return nil
}

func (d *DockerRuntime) EnsureNetwork(ctx context.Context) error {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, d.apiURL("/networks/"+isolatedNetName), nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return err
	}
	_ = resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return nil
	}

	payload, _ := json.Marshal(map[string]any{
		"Name":   isolatedNetName,
		"Driver": "bridge",
		"Options": map[string]string{
			"com.docker.network.bridge.enable_icc": "false",
		},
	})
	creq, _ := http.NewRequestWithContext(ctx, http.MethodPost, d.apiURL("/networks/create"), bytes.NewReader(payload))
	creq.Header.Set("Content-Type", "application/json")
	cresp, err := d.httpClient.Do(creq)
	if err != nil {
		return err
	}
	defer cresp.Body.Close()
	if cresp.StatusCode >= 300 {
		b, _ := io.ReadAll(cresp.Body)
		return fmt.Errorf("docker create network failed (%d): %s", cresp.StatusCode, string(b))
	}
	return nil
}

func (d *DockerRuntime) pullImage(ctx context.Context, image string) error {
	u := d.apiURL("/images/create?fromImage=" + url.QueryEscape(image))
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, u, nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode >= 300 {
		return fmt.Errorf("docker pull %s HTTP %d", image, resp.StatusCode)
	}
	return nil
}

func containerNameFor(serverID string) string {
	return "proxpanel-" + domain.ShortID(serverID)
}

func (d *DockerRuntime) RunInstaller(ctx context.Context, opts InstallOptions, onLine func(string)) error {
	if opts.TimeoutSeconds > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, time.Duration(opts.TimeoutSeconds)*time.Second)
		defer cancel()
	}
	if err := d.pullImage(ctx, opts.Image); err != nil && onLine != nil {
		onLine("[Installer] Pull note: " + err.Error())
	}

	envList := make([]string, 0, len(opts.EnvVars))
	for k, v := range opts.EnvVars {
		envList = append(envList, k+"="+v)
	}
	name := containerNameFor(opts.ServerID) + "-install"
	if err := d.deleteContainerByName(ctx, name); err != nil {
		return err
	}

	hostConfig := map[string]any{
		"Binds":       []string{opts.DataDir + ":/mnt/server"},
		"CapDrop":     []string{"ALL"},
		"SecurityOpt": []string{"no-new-privileges:true"},
		"PidsLimit":   256,
	}
	config := map[string]any{
		"Image":      opts.Image,
		"WorkingDir": "/mnt/server",
		"Env":        envList,
		"Cmd":        []string{"/bin/sh", "-c", opts.Script},
		"HostConfig": hostConfig,
	}
	if opts.DockerOnly || opts.TemplateSlug == "minecraft-java-mohist" {
		uid, gid := dockerGameUser()
		config["User"] = "0:0"
		config["Entrypoint"] = []string{"/bin/sh", "-c"}
		config["Cmd"] = []string{`/bin/sh -c "$1" && chown -hR "$2" /mnt/server`, "proxpanel-install", opts.Script, fmt.Sprintf("%d:%d", uid, gid)}
		// Game installers can use the package manager and prepare their
		// data directory. The game itself still runs as a non-root user.
		hostConfig["CapAdd"] = []string{"CHOWN", "DAC_OVERRIDE", "FOWNER", "SETUID", "SETGID"}
	}
	body, _ := json.Marshal(config)
	cid, err := d.createContainer(ctx, name, body)
	if err != nil {
		return err
	}
	defer func() { _ = d.deleteContainerByName(context.Background(), cid) }()

	if err := d.postEmpty(ctx, "/containers/"+cid+"/start"); err != nil {
		return err
	}

	go d.streamDockerLogs(ctx, cid, func(line string) {
		if onLine != nil {
			onLine(line)
		}
	})

	wreq, _ := http.NewRequestWithContext(ctx, http.MethodPost, d.apiURL("/containers/"+cid+"/wait"), nil)
	wresp, err := d.httpClient.Do(wreq)
	if err != nil {
		return err
	}
	defer wresp.Body.Close()
	if wresp.StatusCode != http.StatusOK {
		return fmt.Errorf("wait for installer: HTTP %d", wresp.StatusCode)
	}
	var waitRes struct {
		StatusCode int `json:"StatusCode"`
	}
	if err := json.NewDecoder(wresp.Body).Decode(&waitRes); err != nil {
		return err
	}
	if waitRes.StatusCode != 0 {
		return fmt.Errorf("installer exited with code %d", waitRes.StatusCode)
	}
	return nil
}

func (d *DockerRuntime) StartServer(ctx context.Context, opts StartOptions, cb ContainerCallbacks) (*RunningInfo, error) {
	if err := d.EnsureNetwork(ctx); err != nil {
		return nil, err
	}
	_ = d.pullImage(ctx, opts.Image)

	name := containerNameFor(opts.ServerID)
	if err := d.deleteContainerByName(ctx, name); err != nil {
		return nil, err
	}

	envList := make([]string, 0, len(opts.EnvVars))
	for k, v := range opts.EnvVars {
		envList = append(envList, k+"="+v)
	}
	memBytes := int64(opts.MemoryLimitMB) * 1024 * 1024
	nanoCPUs := int64(opts.CPULimitPercent) * 10_000_000

	config := map[string]any{
		"Image":      opts.Image,
		"User":       "1000:1000",
		"WorkingDir": opts.Workdir,
		"Cmd":        opts.Command,
		"Env":        envList,
		"OpenStdin":  true,
		"StdinOnce":  false,
		"Tty":        false,
		"Labels": map[string]string{
			"proxpanel.managed":   "true",
			"proxpanel.server_id": opts.ServerID,
		},
		"HostConfig": map[string]any{
			"Binds":       []string{opts.DataDir + ":" + opts.Workdir},
			"NetworkMode": isolatedNetName,
			"Memory":      memBytes,
			"MemorySwap":  memBytes,
			"NanoCPUs":    nanoCPUs,
			"PidsLimit":   512,
			"CapDrop":     []string{"ALL"},
			"SecurityOpt": []string{"no-new-privileges:true"},
			"LogConfig": map[string]any{
				"Type":   "json-file",
				"Config": map[string]string{"max-size": "20m", "max-file": "2"},
			},
		},
	}
	if opts.DockerOnly || opts.TemplateSlug == "minecraft-java-mohist" {
		if len(opts.Command) == 0 || opts.Command[0] == "" {
			return nil, fmt.Errorf("game startup command is empty")
		}
		uid, gid := dockerGameUser()
		if os.Geteuid() == 0 {
			// Settings may have been replaced by the panel since installation.
			if err := filepath.WalkDir(opts.DataDir, func(name string, _ os.DirEntry, err error) error {
				if err != nil {
					return err
				}
				return os.Lchown(name, uid, gid)
			}); err != nil {
				return nil, fmt.Errorf("prepare game file ownership: %w", err)
			}
		}
		config["User"] = fmt.Sprintf("%d:%d", uid, gid)
		config["Entrypoint"] = opts.Command[:1]
		config["Cmd"] = append([]string{}, opts.Command[1:]...)
	}
	body, _ := json.Marshal(config)
	cid, err := d.createContainer(ctx, name, body)
	if err != nil {
		return nil, err
	}
	if err := d.postEmpty(ctx, "/containers/"+cid+"/start"); err != nil {
		return nil, err
	}

	bridgeIP, err := d.inspectBridgeIP(ctx, cid)
	if err != nil {
		return nil, err
	}

	watchCtx, cancel := context.WithCancel(context.Background())
	d.mu.Lock()
	if prev, ok := d.attached[opts.ServerID]; ok {
		prev()
	}
	d.attached[opts.ServerID] = cancel
	d.mu.Unlock()

	go d.streamDockerLogs(watchCtx, cid, func(line string) {
		if cb.OnLine != nil {
			cb.OnLine(opts.ServerID, line)
		}
	})
	go d.pollStatsAndWait(watchCtx, opts.ServerID, cid, memBytes, cb)

	return &RunningInfo{ContainerID: cid, BridgeIP: bridgeIP}, nil
}

func dockerGameUser() (int, int) {
	uid, gid := os.Geteuid(), os.Getegid()
	if uid <= 0 {
		return 1000, 1000
	}
	return uid, gid
}

func (d *DockerRuntime) pollStatsAndWait(ctx context.Context, serverID, cid string, memLimit int64, cb ContainerCallbacks) {
	started := time.Now()
	statsDone := make(chan struct{})
	go func() {
		defer close(statsDone)
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if st, err := d.fetchOneShotStats(ctx, serverID, cid, memLimit, int64(time.Since(started).Seconds())); err == nil && cb.OnStats != nil {
					cb.OnStats(*st)
				}
			}
		}
	}()

	wreq, _ := http.NewRequestWithContext(ctx, http.MethodPost, d.apiURL("/containers/"+cid+"/wait"), nil)
	wresp, err := d.httpClient.Do(wreq)
	exitCode := 0
	if err == nil {
		var waitRes struct {
			StatusCode int `json:"StatusCode"`
		}
		_ = json.NewDecoder(wresp.Body).Decode(&waitRes)
		_ = wresp.Body.Close()
		exitCode = waitRes.StatusCode
	}

	d.mu.Lock()
	if cancel, ok := d.attached[serverID]; ok {
		cancel()
		delete(d.attached, serverID)
	}
	d.mu.Unlock()
	<-statsDone

	if cb.OnExit != nil && ctx.Err() == nil {
		cb.OnExit(serverID, exitCode)
	}
}

func (d *DockerRuntime) fetchOneShotStats(ctx context.Context, serverID, cid string, memLimit, uptime int64) (*domain.ServerStats, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, d.apiURL("/containers/"+cid+"/stats?stream=false"), nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var raw struct {
		CPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
			SystemCPUUsage uint64 `json:"system_cpu_usage"`
			OnlineCPUs     uint32 `json:"online_cpus"`
		} `json:"cpu_stats"`
		PreCPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
			SystemCPUUsage uint64 `json:"system_cpu_usage"`
		} `json:"precpu_stats"`
		MemoryStats struct {
			Usage int64 `json:"usage"`
		} `json:"memory_stats"`
		Networks map[string]struct {
			RxBytes int64 `json:"rx_bytes"`
			TxBytes int64 `json:"tx_bytes"`
		} `json:"networks"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}
	var cpuPct float64
	cpuDelta := float64(raw.CPUStats.CPUUsage.TotalUsage) - float64(raw.PreCPUStats.CPUUsage.TotalUsage)
	sysDelta := float64(raw.CPUStats.SystemCPUUsage) - float64(raw.PreCPUStats.SystemCPUUsage)
	if sysDelta > 0 && cpuDelta > 0 {
		cpus := float64(raw.CPUStats.OnlineCPUs)
		if cpus == 0 {
			cpus = 1
		}
		cpuPct = (cpuDelta / sysDelta) * cpus * 100.0
	}
	var rx, tx int64
	for _, nw := range raw.Networks {
		rx += nw.RxBytes
		tx += nw.TxBytes
	}
	return &domain.ServerStats{
		ServerID:         serverID,
		State:            domain.ServerStatusRunning,
		CPUPercent:       cpuPct,
		MemoryBytes:      raw.MemoryStats.Usage,
		MemoryLimitBytes: memLimit,
		NetRxBytes:       rx,
		NetTxBytes:       tx,
		UptimeSeconds:    uptime,
		Timestamp:        domain.NowUTC(),
	}, nil
}

func (d *DockerRuntime) StopServer(ctx context.Context, serverID, stopType, stopCommand string, timeoutSec int) error {
	if stopType == "stdin" && stopCommand != "" {
		_ = d.WriteStdin(ctx, serverID, stopCommand)
	}
	name := containerNameFor(serverID)
	if timeoutSec <= 0 {
		timeoutSec = 30
	}
	return d.postEmpty(ctx, "/containers/"+name+"/stop?t="+strconv.Itoa(timeoutSec), http.StatusNotModified, http.StatusNotFound)
}

func (d *DockerRuntime) KillServer(ctx context.Context, serverID string) error {
	return d.postEmpty(ctx, "/containers/"+containerNameFor(serverID)+"/kill", http.StatusConflict, http.StatusNotFound)
}

func (d *DockerRuntime) WriteStdin(ctx context.Context, serverID, command string) error {
	conn, err := d.dialer(ctx, "", "")
	if err != nil {
		return err
	}
	defer conn.Close()

	name := containerNameFor(serverID)
	reqStr := fmt.Sprintf("POST /%s/containers/%s/attach?stdin=1&stream=1 HTTP/1.1\r\nHost: docker\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n", dockerAPIVersion, name)
	if _, err := conn.Write([]byte(reqStr)); err != nil {
		return err
	}
	br := bufio.NewReader(conn)
	if _, err := http.ReadResponse(br, nil); err != nil {
		return err
	}
	_, err = conn.Write([]byte(strings.TrimRight(command, "\r\n") + "\n"))
	return err
}

func (d *DockerRuntime) RemoveServer(ctx context.Context, serverID string) error {
	d.mu.Lock()
	if cancel, ok := d.attached[serverID]; ok {
		cancel()
		delete(d.attached, serverID)
	}
	d.mu.Unlock()
	return d.deleteContainerByName(ctx, containerNameFor(serverID))
}

func (d *DockerRuntime) createContainer(ctx context.Context, name string, jsonBody []byte) (string, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, d.apiURL("/containers/create?name="+url.QueryEscape(name)), bytes.NewReader(jsonBody))
	req.Header.Set("Content-Type", "application/json")
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("docker create container (%d): %s", resp.StatusCode, string(b))
	}
	var out struct {
		ID string `json:"Id"`
	}
	if err := json.Unmarshal(b, &out); err != nil {
		return "", err
	}
	return out.ID, nil
}

func (d *DockerRuntime) inspectBridgeIP(ctx context.Context, cid string) (string, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, d.apiURL("/containers/"+cid+"/json"), nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var info struct {
		NetworkSettings struct {
			Networks map[string]struct {
				IPAddress string `json:"IPAddress"`
			} `json:"Networks"`
		} `json:"NetworkSettings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return "", err
	}
	if nw, ok := info.NetworkSettings.Networks[isolatedNetName]; ok && nw.IPAddress != "" {
		return nw.IPAddress, nil
	}
	for _, nw := range info.NetworkSettings.Networks {
		if nw.IPAddress != "" {
			return nw.IPAddress, nil
		}
	}
	return "", fmt.Errorf("docker container has no isolated bridge IP")
}

func (d *DockerRuntime) postEmpty(ctx context.Context, path string, accepted ...int) error {
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, d.apiURL(path), nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	for _, status := range accepted {
		if resp.StatusCode == status {
			return nil
		}
	}
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fmt.Errorf("docker %s HTTP %d: %s", path, resp.StatusCode, string(b))
}

func (d *DockerRuntime) deleteContainerByName(ctx context.Context, nameOrID string) error {
	req, _ := http.NewRequestWithContext(ctx, http.MethodDelete, d.apiURL("/containers/"+nameOrID+"?force=true&v=true"), nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusNotFound {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("docker remove container HTTP %d: %s", resp.StatusCode, string(b))
	}
	return nil
}

// streamDockerLogs decodes Docker's 8-byte multiplexed log frames into clean lines.
func (d *DockerRuntime) streamDockerLogs(ctx context.Context, cid string, onLine func(string)) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, d.apiURL("/containers/"+cid+"/logs?stdout=1&stderr=1&follow=1&tail=100"), nil)
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()

	hdr := make([]byte, 8)
	for {
		if _, err := io.ReadFull(resp.Body, hdr); err != nil {
			return
		}
		frameLen := binary.BigEndian.Uint32(hdr[4:8])
		if frameLen == 0 || frameLen > 4*1024*1024 {
			continue
		}
		payload := make([]byte, frameLen)
		if _, err := io.ReadFull(resp.Body, payload); err != nil {
			return
		}
		for _, line := range strings.Split(strings.TrimRight(string(payload), "\r\n"), "\n") {
			onLine(strings.TrimRight(line, "\r"))
		}
	}
}
