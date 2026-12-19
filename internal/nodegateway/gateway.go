package nodegateway

import (
	"context"
	"io"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/template"
)

type TunnelPortSpec struct {
	PortKey       string `json:"port_key"`
	Protocol      string `json:"protocol"`
	ContainerPort int    `json:"container_port"`
	Enabled       bool   `json:"enabled"`
	Subdomain     string `json:"subdomain,omitempty"`
	RemotePort    int    `json:"remote_port,omitempty"`
	ExpiresIn     string `json:"expires_in,omitempty"`
}

type DeployRequest struct {
	ServerID           string            `json:"server_id"`
	ServerName         string            `json:"server_name"`
	RunInstaller       bool              `json:"run_installer"`
	StartAfterDeploy   bool              `json:"start_after_deploy"`
	DockerImage        string            `json:"docker_image"`
	Command            []string          `json:"command"`
	EnvVars            map[string]string `json:"env_vars"`
	CPULimitPercent    int               `json:"cpu_limit_percent"`
	MemoryLimitMB      int               `json:"memory_limit_mb"`
	DiskLimitMB        int               `json:"disk_limit_mb"`
	AutoRestartOnCrash bool              `json:"auto_restart_on_crash"`
	TemplateSpec       template.Spec     `json:"template_spec"`
	ProxlaneToken      string            `json:"proxlane_token,omitempty"`
	Tunnels            []TunnelPortSpec  `json:"tunnels"`
}

type TunnelSyncRequest struct {
	ServerID      string           `json:"server_id"`
	ProxlaneToken string           `json:"proxlane_token,omitempty"`
	Tunnels       []TunnelPortSpec `json:"tunnels"`
}

type AgentEvent struct {
	Type          string              `json:"type"` // server.state | console.line | server.stats | tunnel.state
	NodeID        string              `json:"node_id"`
	ServerID      string              `json:"server_id"`
	ServerStatus  string              `json:"server_status,omitempty"`
	ContainerID   string              `json:"container_id,omitempty"`
	ConsoleLine   string              `json:"console_line,omitempty"`
	Stats         *domain.ServerStats `json:"stats,omitempty"`
	PortKey       string              `json:"port_key,omitempty"`
	TunnelStatus  string              `json:"tunnel_status,omitempty"`
	PublicAddress string              `json:"public_address,omitempty"`
	ErrorCode     string              `json:"error_code,omitempty"`
	ErrorMessage  string              `json:"error_message,omitempty"`
}

type EventSink func(ev AgentEvent)

// NodeGateway decouples Panel services from whether the target Node Agent runs in-process (all-in-one) or over mTLS (multi-node).
type NodeGateway interface {
	DeployServer(ctx context.Context, nodeID string, req DeployRequest) error
	PowerAction(ctx context.Context, nodeID, serverID, action string, spec *DeployRequest) error
	SendCommand(ctx context.Context, nodeID, serverID, command string) error
	SyncTunnel(ctx context.Context, nodeID string, req TunnelSyncRequest) error
	DeleteServerData(ctx context.Context, nodeID, serverID string) error
	GetConsoleBacklog(ctx context.Context, nodeID, serverID string) ([]string, *domain.ServerStats, error)

	ListFiles(ctx context.Context, nodeID, serverID, relPath string) ([]domain.FileEntry, error)
	ReadFile(ctx context.Context, nodeID, serverID, relPath string, maxBytes int64) ([]byte, error)
	WriteFile(ctx context.Context, nodeID, serverID, relPath string, data []byte, diskLimitMB int) error
	UploadStream(ctx context.Context, nodeID, serverID, relPath string, r io.Reader, diskLimitMB int) (int64, error)
	DownloadStream(ctx context.Context, nodeID, serverID, relPath string, w io.Writer) error
	MutateFile(ctx context.Context, nodeID, serverID, op, srcPath, dstPath string) error
	CompressFiles(ctx context.Context, nodeID, serverID string, paths []string, destArchive, format string, diskLimitMB int) error
	DecompressArchive(ctx context.Context, nodeID, serverID, archivePath, destDir string, diskLimitMB int) error

	CreateLocalBackup(ctx context.Context, nodeID, serverID, backupID string) (storagePath string, sizeBytes int64, sha256Hex string, err error)
	RestoreLocalBackup(ctx context.Context, nodeID, serverID, storagePath string, diskLimitMB int) error
	DeleteLocalBackup(ctx context.Context, nodeID, storagePath string) error
}
