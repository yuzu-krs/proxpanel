package domain

import "time"

// Global roles
const (
	GlobalRoleAdmin = "admin"
	GlobalRoleUser  = "user"
)

// Granular per-server permissions
const (
	PermServerView     = "server.view"
	PermConsoleRead    = "console.read"
	PermConsoleWrite   = "console.write"
	PermPowerManage    = "power.manage"
	PermFilesRead      = "files.read"
	PermFilesWrite     = "files.write"
	PermBackupsManage  = "backups.manage"
	PermTunnelManage   = "tunnel.manage"
	PermSettingsManage = "settings.manage"
	PermSubusersManage = "subusers.manage"
)

// AllServerPermissions returns the complete list of server-scoped permissions.
func AllServerPermissions() []string {
	return []string{
		PermServerView,
		PermConsoleRead,
		PermConsoleWrite,
		PermPowerManage,
		PermFilesRead,
		PermFilesWrite,
		PermBackupsManage,
		PermTunnelManage,
		PermSettingsManage,
		PermSubusersManage,
	}
}

// PresetPermissions expands a preset role name into granular permissions.
func PresetPermissions(preset string) []string {
	switch preset {
	case "operator":
		return []string{
			PermServerView, PermConsoleRead, PermConsoleWrite,
			PermPowerManage, PermFilesRead, PermFilesWrite,
			PermBackupsManage, PermTunnelManage, PermSettingsManage,
		}
	case "developer":
		return []string{
			PermServerView, PermConsoleRead, PermConsoleWrite,
			PermPowerManage, PermFilesRead, PermFilesWrite, PermBackupsManage,
		}
	case "viewer":
		return []string{
			PermServerView, PermConsoleRead, PermFilesRead,
		}
	default:
		return []string{PermServerView}
	}
}

// External API scopes
const (
	ScopeUsersRead      = "users:read"
	ScopeUsersWrite     = "users:write"
	ScopeServersRead    = "servers:read"
	ScopeServersWrite   = "servers:write"
	ScopeServersSuspend = "servers:suspend"
	ScopeServersPower   = "servers:power"
	ScopeCatalogRead    = "catalog:read"
)

func AllExternalScopes() []string {
	return []string{
		ScopeUsersRead, ScopeUsersWrite,
		ScopeServersRead, ScopeServersWrite,
		ScopeServersSuspend, ScopeServersPower,
		ScopeCatalogRead,
	}
}

type User struct {
	ID            string    `json:"id"`
	Email         string    `json:"email"`
	Username      string    `json:"username"`
	DisplayName   string    `json:"display_name"`
	PasswordHash  string    `json:"-"`
	GlobalRole    string    `json:"global_role"`
	TOTPEnabled   bool      `json:"totp_enabled"`
	TOTPSecretEnc string    `json:"-"`
	ExternalID    *string   `json:"external_id,omitempty"`
	IsActive      bool      `json:"is_active"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type Session struct {
	ID        string    `json:"id"`
	UserID    string    `json:"user_id"`
	TokenHash string    `json:"-"`
	CSRFToken string    `json:"csrf_token"`
	IPAddress string    `json:"ip_address"`
	UserAgent string    `json:"user_agent"`
	ExpiresAt time.Time `json:"expires_at"`
	CreatedAt time.Time `json:"created_at"`
}

type PersonalAccessToken struct {
	ID          string     `json:"id"`
	UserID      string     `json:"user_id"`
	Name        string     `json:"name"`
	TokenPrefix string     `json:"token_prefix"`
	TokenHash   string     `json:"-"`
	LastUsedAt  *time.Time `json:"last_used_at,omitempty"`
	ExpiresAt   *time.Time `json:"expires_at,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`
}

type Node struct {
	ID                  string     `json:"id"`
	Name                string     `json:"name"`
	IsLocal             bool       `json:"is_local"`
	Address             string     `json:"address"`
	CertFingerprint     string     `json:"cert_fingerprint,omitempty"`
	EnrollmentTokenHash string     `json:"-"`
	EnrollmentExpiresAt *time.Time `json:"enrollment_expires_at,omitempty"`
	Status              string     `json:"status"` // online | offline | maintenance
	MemoryTotalMB       int        `json:"memory_total_mb"`
	DiskTotalMB         int        `json:"disk_total_mb"`
	ProxlaneCLIVersion  string     `json:"proxlane_cli_version"`
	LastSeenAt          *time.Time `json:"last_seen_at,omitempty"`
	CreatedAt           time.Time  `json:"created_at"`
}

type RelayActiveTunnel struct {
	ID          string `json:"id"`
	Protocol    string `json:"protocol"`
	PublicURL   string `json:"public_url"`
	Hostname    string `json:"hostname"`
	RemotePort  int    `json:"remote_port"`
	ProfileName string `json:"profile_name"`
	ConnectedAt string `json:"connected_at"`
	IsExternal  bool   `json:"is_external"`
}

type ProxlaneConfig struct {
	ID                    string              `json:"id"`
	AgentTokenEnc         string              `json:"-"`
	TokenMasked           string              `json:"token_masked"`
	PlanName              string              `json:"plan_name"`
	AccountStatus         string              `json:"account_status"`
	MaxConcurrentTunnels  int                 `json:"max_concurrent_tunnels"`
	ProtocolLimits        map[string]int      `json:"protocol_limits,omitempty"`
	MaxReservedHTTP       int                 `json:"max_reserved_http"`
	MaxReservedTCP        int                 `json:"max_reserved_tcp"`
	MaxReservedUDP        int                 `json:"max_reserved_udp"`
	UDPAllowed            bool                `json:"udp_allowed"`
	ExternalActiveTunnels int                 `json:"external_active_tunnels"`
	ExternalByProtocol    map[string]int      `json:"external_by_protocol,omitempty"`
	RelayTunnels          []RelayActiveTunnel `json:"relay_tunnels,omitempty"`
	BandwidthUsedBytes    int64               `json:"bandwidth_used_bytes"`
	BandwidthLimitBytes   int64               `json:"bandwidth_limit_bytes"`
	PeriodResetsAt        string              `json:"period_resets_at,omitempty"`
	SyncStatus            string              `json:"sync_status"` // unconfigured | synced | degraded | auth_error
	LastSyncedAt          *time.Time          `json:"last_synced_at,omitempty"`
	UpdatedAt             time.Time           `json:"updated_at"`
}

type ReservedEndpoint struct {
	ID               string    `json:"id"`
	RemoteEndpointID string    `json:"remote_endpoint_id"`
	Protocol         string    `json:"protocol"` // http | tcp | udp
	Subdomain        string    `json:"subdomain"`
	Hostname         string    `json:"hostname,omitempty"`
	RemotePort       int       `json:"remote_port"`
	PublicHost       string    `json:"public_host"`
	CustomDomain     bool      `json:"custom_domain"`
	Verified         bool      `json:"verified"`
	Notes            string    `json:"notes"`
	AssignedServerID *string   `json:"assigned_server_id,omitempty"`
	AssignedServer   *string   `json:"assigned_server_name,omitempty"`
	SyncedAt         time.Time `json:"synced_at"`
}

type ExternalAPITunnel struct {
	ID                 string    `json:"id"`
	Enabled            bool      `json:"enabled"`
	TargetSurface      string    `json:"target_surface"`  // external_api | full_panel
	AssignmentMode     string    `json:"assignment_mode"` // dynamic | reserved
	ReservedEndpointID *string   `json:"reserved_endpoint_id,omitempty"`
	ExpiresIn          string    `json:"expires_in,omitempty"`
	TunnelStatus       string    `json:"tunnel_status"`
	PublicURL          string    `json:"public_url"`
	LocalListenAddr    string    `json:"local_listen_addr"`
	LastErrorCode      string    `json:"last_error_code,omitempty"`
	LastErrorMessage   string    `json:"last_error_message,omitempty"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ActiveTunnelSession struct {
	Kind          string `json:"kind"` // game_server | external_api | external_device
	TargetID      string `json:"target_id"`
	TargetName    string `json:"target_name"`
	PortKey       string `json:"port_key"`
	ProfileName   string `json:"profile_name,omitempty"`
	RelayTunnelID string `json:"relay_tunnel_id,omitempty"`
	Protocol      string `json:"protocol"`
	LocalTarget   string `json:"local_target"`
	Mode          string `json:"mode"`
	ExpiresIn     string `json:"expires_in,omitempty"`
	Status        string `json:"status"`
	PublicAddress string `json:"public_address"`
	ErrorMessage  string `json:"error_message,omitempty"`
}

type ProxlaneDoctorCheck struct {
	Name   string `json:"name"`
	Status string `json:"status"` // pass | warn | fail
	Detail string `json:"detail"`
}

type ProxlaneDoctorReport struct {
	CheckedAt         time.Time             `json:"checked_at"`
	CLIDetected       bool                  `json:"cli_detected"`
	CLIVersion        string                `json:"cli_version"`
	TokenConfigured   bool                  `json:"token_configured"`
	APIReachable      bool                  `json:"api_reachable"`
	APILatencyMs      int64                 `json:"api_latency_ms"`
	PlanName          string                `json:"plan_name"`
	QuotaHealthy      bool                  `json:"quota_healthy"`
	BandwidthHealthy  bool                  `json:"bandwidth_healthy"`
	ExternalAPIListen string                `json:"external_api_listen"`
	ExternalAPITunnel string                `json:"external_api_tunnel_status"`
	SummaryStatus     string                `json:"summary_status"` // healthy | warning | error
	Checks            []ProxlaneDoctorCheck `json:"checks"`
}

type ProxlaneOverview struct {
	Configured            bool                  `json:"configured"`
	TokenMasked           string                `json:"token_masked,omitempty"`
	PlanName              string                `json:"plan_name"`
	AccountStatus         string                `json:"account_status"`
	SyncStatus            string                `json:"sync_status"`
	UDPAllowed            bool                  `json:"udp_allowed"`
	UsedTunnelsPanel      int                   `json:"used_tunnels_panel"`
	ExternalActiveTunnels int                   `json:"external_active_tunnels"`
	UsedTunnelsTotal      int                   `json:"used_tunnels_total"`
	MaxTunnels            int                   `json:"max_tunnels"`
	ProtocolLimits        map[string]int        `json:"protocol_limits,omitempty"`
	AvailableTunnels      int                   `json:"available_tunnels"`
	AssignedReservedHTTP  int                   `json:"assigned_reserved_http"`
	MaxReservedHTTP       int                   `json:"max_reserved_http"`
	AssignedReservedTCP   int                   `json:"assigned_reserved_tcp"`
	MaxReservedTCP        int                   `json:"max_reserved_tcp"`
	AssignedReservedUDP   int                   `json:"assigned_reserved_udp"`
	MaxReservedUDP        int                   `json:"max_reserved_udp"`
	BandwidthUsedBytes    int64                 `json:"bandwidth_used_bytes"`
	BandwidthLimitBytes   int64                 `json:"bandwidth_limit_bytes"`
	PeriodResetsAt        string                `json:"period_resets_at,omitempty"`
	CLIVersion            string                `json:"cli_version"`
	MockMode              bool                  `json:"mock_mode"`
	LastSyncedAt          *time.Time            `json:"last_synced_at,omitempty"`
	ReservedEndpoints     []ReservedEndpoint    `json:"reserved_endpoints,omitempty"`
	ExternalAPITunnel     *ExternalAPITunnel    `json:"external_api_tunnel,omitempty"`
	PanelListen           *string               `json:"panel_listen,omitempty"`
	ExternalAPIListen     *string               `json:"external_api_listen,omitempty"`
	ActiveSessions        []ActiveTunnelSession `json:"active_sessions,omitempty"`
}

type GameTemplate struct {
	ID             string    `json:"id"`
	Slug           string    `json:"slug"`
	Name           string    `json:"name"`
	GameCategory   string    `json:"game_category"`
	SourceType     string    `json:"source_type"` // official | custom
	Version        string    `json:"version"`
	Description    string    `json:"description"`
	RawYAML        string    `json:"raw_yaml,omitempty"`
	ParsedSpecJSON string    `json:"-"`
	Spec           any       `json:"spec,omitempty"`
	ChecksumSHA256 string    `json:"checksum_sha256"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

// Server statuses
const (
	ServerStatusInstalling    = "installing"
	ServerStatusStopped       = "stopped"
	ServerStatusStarting      = "starting"
	ServerStatusRunning       = "running"
	ServerStatusStopping      = "stopping"
	ServerStatusCrashed       = "crashed"
	ServerStatusInstallFailed = "install_failed"
)

// Tunnel statuses
const (
	TunnelStatusStopped      = "stopped"
	TunnelStatusStarting     = "starting"
	TunnelStatusConnected    = "connected"
	TunnelStatusReconnecting = "reconnecting"
	TunnelStatusError        = "error"
)

type Server struct {
	ID                     string            `json:"id"`
	Name                   string            `json:"name"`
	Description            string            `json:"description"`
	OwnerID                string            `json:"owner_id"`
	OwnerUsername          string            `json:"owner_username,omitempty"`
	NodeID                 string            `json:"node_id"`
	NodeName               string            `json:"node_name,omitempty"`
	TemplateID             string            `json:"template_id"`
	TemplateSlug           string            `json:"template_slug,omitempty"`
	TemplateName           string            `json:"template_name,omitempty"`
	ExternalID             *string           `json:"external_id,omitempty"`
	Status                 string            `json:"status"`
	IsSuspended            bool              `json:"is_suspended"`
	SuspendReason          string            `json:"suspend_reason,omitempty"`
	CPULimitPercent        int               `json:"cpu_limit_percent"`
	MemoryLimitMB          int               `json:"memory_limit_mb"`
	DiskLimitMB            int               `json:"disk_limit_mb"`
	AutoStart              bool              `json:"auto_start"`
	AutoRestartOnCrash     bool              `json:"auto_restart_on_crash"`
	MaxBackups             int               `json:"max_backups"`
	DockerImage            string            `json:"docker_image"`
	EnvVars                map[string]string `json:"env_vars"`
	StartupCommandOverride string            `json:"startup_command_override,omitempty"`
	ContainerID            string            `json:"container_id,omitempty"`
	Ports                  []ServerPort      `json:"ports"`
	Permissions            []string          `json:"permissions,omitempty"`
	Stats                  *ServerStats      `json:"stats,omitempty"`
	CreatedAt              time.Time         `json:"created_at"`
	UpdatedAt              time.Time         `json:"updated_at"`
}

type ServerPort struct {
	ID                 string    `json:"id"`
	ServerID           string    `json:"server_id"`
	PortKey            string    `json:"port_key"`
	Name               string    `json:"name"`
	Protocol           string    `json:"protocol"` // tcp | udp
	ContainerPort      int       `json:"container_port"`
	IsPrimary          bool      `json:"is_primary"`
	TunnelEnabled      bool      `json:"tunnel_enabled"`
	AssignmentMode     string    `json:"assignment_mode"` // dynamic | reserved
	ReservedEndpointID *string   `json:"reserved_endpoint_id,omitempty"`
	ExpiresIn          string    `json:"expires_in,omitempty"`
	TunnelStatus       string    `json:"tunnel_status"`
	PublicAddress      string    `json:"public_address"`
	LastErrorCode      string    `json:"last_error_code,omitempty"`
	LastErrorMessage   string    `json:"last_error_message,omitempty"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ServerStats struct {
	ServerID         string    `json:"server_id"`
	State            string    `json:"state"`
	CPUPercent       float64   `json:"cpu_percent"`
	MemoryBytes      int64     `json:"memory_bytes"`
	MemoryLimitBytes int64     `json:"memory_limit_bytes"`
	DiskBytes        int64     `json:"disk_bytes"`
	DiskLimitBytes   int64     `json:"disk_limit_bytes"`
	NetRxBytes       int64     `json:"net_rx_bytes"`
	NetTxBytes       int64     `json:"net_tx_bytes"`
	UptimeSeconds    int64     `json:"uptime_seconds"`
	Timestamp        time.Time `json:"timestamp"`
}

type ServerMember struct {
	ID          string    `json:"id"`
	ServerID    string    `json:"server_id"`
	UserID      string    `json:"user_id"`
	Username    string    `json:"username,omitempty"`
	Email       string    `json:"email,omitempty"`
	RolePreset  string    `json:"role_preset"`
	Permissions []string  `json:"permissions"`
	CreatedAt   time.Time `json:"created_at"`
}

type Backup struct {
	ID             string     `json:"id"`
	ServerID       string     `json:"server_id"`
	Name           string     `json:"name"`
	StorageDriver  string     `json:"storage_driver"` // local | s3
	StoragePath    string     `json:"-"`
	SizeBytes      int64      `json:"size_bytes"`
	ChecksumSHA256 string     `json:"checksum_sha256"`
	IsLocked       bool       `json:"is_locked"`
	Status         string     `json:"status"` // creating | completed | failed | restoring
	CreatedAt      time.Time  `json:"created_at"`
	CompletedAt    *time.Time `json:"completed_at,omitempty"`
}

type Schedule struct {
	ID             string         `json:"id"`
	ServerID       string         `json:"server_id"`
	Name           string         `json:"name"`
	CronExpr       string         `json:"cron_expr"`
	OnlyWhenOnline bool           `json:"only_when_online"`
	IsActive       bool           `json:"is_active"`
	LastRunAt      *time.Time     `json:"last_run_at,omitempty"`
	NextRunAt      *time.Time     `json:"next_run_at,omitempty"`
	Tasks          []ScheduleTask `json:"tasks,omitempty"`
	CreatedAt      time.Time      `json:"created_at"`
}

type ScheduleTask struct {
	ID            string         `json:"id"`
	ScheduleID    string         `json:"schedule_id"`
	SequenceOrder int            `json:"sequence_order"`
	ActionType    string         `json:"action_type"` // command | power | backup
	Payload       map[string]any `json:"payload"`
	DelaySeconds  int            `json:"delay_seconds"`
}

type ExternalAPIKey struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	KeyPrefix  string     `json:"key_prefix"`
	KeyHash    string     `json:"-"`
	Scopes     []string   `json:"scopes"`
	AllowedIPs []string   `json:"allowed_ips"`
	ExpiresAt  *time.Time `json:"expires_at,omitempty"`
	LastUsedAt *time.Time `json:"last_used_at,omitempty"`
	IsRevoked  bool       `json:"is_revoked"`
	CreatedBy  *string    `json:"created_by,omitempty"`
	CreatedAt  time.Time  `json:"created_at"`
}

type IdempotencyRecord struct {
	KeyHash            string    `json:"key_hash"`
	APIKeyID           string    `json:"api_key_id"`
	RequestFingerprint string    `json:"request_fingerprint"`
	ResponseStatus     int       `json:"response_status"`
	ResponseBodyJSON   string    `json:"response_body_json"`
	ExpiresAt          time.Time `json:"expires_at"`
	CreatedAt          time.Time `json:"created_at"`
}

type WebhookEndpoint struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	TargetURL        string    `json:"target_url"`
	SigningSecretEnc string    `json:"-"`
	Events           []string  `json:"events"`
	IsActive         bool      `json:"is_active"`
	CreatedAt        time.Time `json:"created_at"`
}

type WebhookDelivery struct {
	ID           string     `json:"id"`
	EndpointID   string     `json:"endpoint_id"`
	EventType    string     `json:"event_type"`
	PayloadJSON  string     `json:"payload_json"`
	HTTPStatus   int        `json:"http_status"`
	AttemptCount int        `json:"attempt_count"`
	NextRetryAt  *time.Time `json:"next_retry_at,omitempty"`
	Status       string     `json:"status"` // pending | delivered | dead
	CreatedAt    time.Time  `json:"created_at"`
}

type AuditLog struct {
	ID         string         `json:"id"`
	ActorType  string         `json:"actor_type"` // user | external_api_key | system
	ActorID    *string        `json:"actor_id,omitempty"`
	ActorName  string         `json:"actor_name"`
	ServerID   *string        `json:"server_id,omitempty"`
	Action     string         `json:"action"`
	TargetType string         `json:"target_type"`
	TargetID   string         `json:"target_id"`
	IPAddress  string         `json:"ip_address"`
	Metadata   map[string]any `json:"metadata"`
	CreatedAt  time.Time      `json:"created_at"`
}

type FileEntry struct {
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	IsDir     bool      `json:"is_dir"`
	SizeBytes int64     `json:"size_bytes"`
	ModTime   time.Time `json:"mod_time"`
}
