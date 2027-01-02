package runtime

import (
	"context"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

type InstallOptions struct {
	DockerOnly     bool
	ServerID       string
	TemplateSlug   string
	JavaMajor      int
	DataDir        string
	Image          string
	Script         string
	EnvVars        map[string]string
	TimeoutSeconds int
}

type StartOptions struct {
	DockerOnly      bool
	ServerID        string
	TemplateSlug    string
	JavaMajor       int
	DataDir         string
	Image           string
	Workdir         string
	Command         []string
	EnvVars         map[string]string
	CPULimitPercent int
	MemoryLimitMB   int
}

type ContainerCallbacks struct {
	OnLine  func(serverID, line string)
	OnStats func(stats domain.ServerStats)
	OnExit  func(serverID string, exitCode int)
}

type RunningInfo struct {
	ContainerID string
	BridgeIP    string
	PortMap     map[int]int
}

// ContainerRuntime abstracts Docker Engine vs Mock Runtime for cross-platform development and testing.
type ContainerRuntime interface {
	Name() string
	EnsureNetwork(ctx context.Context) error
	RunInstaller(ctx context.Context, opts InstallOptions, onLine func(string)) error
	StartServer(ctx context.Context, opts StartOptions, cb ContainerCallbacks) (*RunningInfo, error)
	StopServer(ctx context.Context, serverID, stopType, stopCommand string, timeoutSec int) error
	KillServer(ctx context.Context, serverID string) error
	WriteStdin(ctx context.Context, serverID, command string) error
	RemoveServer(ctx context.Context, serverID string) error
}
