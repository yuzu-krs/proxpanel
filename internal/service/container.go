package service

import (
	"context"
	"encoding/json"
	"io/fs"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/agent/tunnel"
	"github.com/yuzu-krs/proxpanel/internal/api/ws"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
	"github.com/yuzu-krs/proxpanel/internal/repository"
	"github.com/yuzu-krs/proxpanel/internal/security"
	"github.com/yuzu-krs/proxpanel/internal/template"
	"github.com/yuzu-krs/proxpanel/templates"
)

type Config struct {
	DataDir            string
	AllInOne           bool
	MockProxlane       bool
	ProxlaneCLIVersion string
	RuntimeName        string
	PanelListen        string
	ExternalAPIListen  string
	DefaultNodeMemMB   int
	DefaultNodeDiskMB  int
}

// Container wires all application use-case services cleanly over Repository and NodeGateway interfaces.
type Container struct {
	LoginStartup  LoginStartup
	autoStartOnce sync.Once
	serverActions [64]sync.Mutex

	Cfg          Config
	Store        repository.Store
	Cipher       *security.Cipher
	CA           *security.InternalCA
	Gateway      nodegateway.NodeGateway
	PxClient     *proxlane.Client
	ExtTunnelSup *tunnel.Supervisor
	WSHub        *ws.Hub
}

func NewContainer(
	cfg Config,
	store repository.Store,
	cipher *security.Cipher,
	ca *security.InternalCA,
	gw nodegateway.NodeGateway,
	pxClient *proxlane.Client,
	wsHub *ws.Hub,
) *Container {
	if cfg.DefaultNodeMemMB <= 0 {
		cfg.DefaultNodeMemMB = 16384
	}
	if cfg.DefaultNodeDiskMB <= 0 {
		cfg.DefaultNodeDiskMB = 204800
	}
	return &Container{
		Cfg:      cfg,
		Store:    store,
		Cipher:   cipher,
		CA:       ca,
		Gateway:  gw,
		PxClient: pxClient,
		WSHub:    wsHub,
	}
}

// Bootstrap seeds official embedded templates and registers the local node in all-in-one mode.
func (c *Container) Bootstrap(ctx context.Context) (*domain.Node, error) {
	if err := c.syncOfficialTemplates(ctx); err != nil {
		return nil, err
	}
	if err := c.Store.Backups().FailInterrupted(ctx); err != nil {
		return nil, err
	}

	var localNode *domain.Node
	if c.Cfg.AllInOne {
		n, err := c.Store.Nodes().UpsertLocal(ctx, &domain.Node{
			Name:               "local-node",
			Address:            "in-process",
			MemoryTotalMB:      c.Cfg.DefaultNodeMemMB,
			DiskTotalMB:        c.Cfg.DefaultNodeDiskMB,
			ProxlaneCLIVersion: c.Cfg.ProxlaneCLIVersion,
		})
		if err != nil {
			return nil, err
		}
		localNode = n
	}
	c.ReconcileExternalAPITunnel(ctx)
	return localNode, nil
}

// ReconcileAutoStartServers runs once after the gateway is ready. The agent
// owns subsequent crash retries and their backoff for the rest of this boot.
func (c *Container) ReconcileAutoStartServers(ctx context.Context) {
	c.autoStartOnce.Do(func() {
		c.startServersAtBoot(ctx)
	})
}

func (c *Container) startServersAtBoot(ctx context.Context) {
	servers, err := c.Store.Servers().ListAll(ctx)
	if err != nil {
		slog.Warn("could not load servers for automatic startup", "error", err)
		return
	}
	for _, srv := range servers {
		if ctx.Err() != nil {
			return
		}
		if srv.IsSuspended {
			continue
		}
		node, err := c.Store.Nodes().GetByID(ctx, srv.NodeID)
		if err != nil || node.Status != "online" {
			continue
		}
		switch srv.Status {
		case domain.ServerStatusStarting, domain.ServerStatusStopping:
			// An interrupted transition belongs to the previous agent process.
			err := c.Store.WithTx(ctx, func(tx repository.Store) error {
				if err := tx.Servers().UpdateStatus(ctx, srv.ID, domain.ServerStatusStopped, ""); err != nil {
					return err
				}
				return tx.Servers().ResetServerPortsRuntime(ctx, srv.ID, domain.TunnelStatusStopped)
			})
			if err != nil {
				slog.Warn("could not clear interrupted server state", "server_id", srv.ID, "error", err)
				continue
			}
		case domain.ServerStatusRunning, domain.ServerStatusStopped, domain.ServerStatusCrashed:
		default:
			continue
		}
		if srv.AutoStart {
			if err := c.PowerServer(ctx, srv.ID, "start"); err != nil {
				slog.Warn("automatic server start failed", "server_id", srv.ID, "error", err)
			}
		}
	}
}

func (c *Container) syncOfficialTemplates(ctx context.Context) error {
	entries, err := fs.ReadDir(templates.OfficialFS, "official")
	if err != nil {
		return err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".yaml") {
			continue
		}
		rawBytes, err := fs.ReadFile(templates.OfficialFS, "official/"+e.Name())
		if err != nil {
			return err
		}
		raw := string(rawBytes)
		spec, err := template.ParseAndValidateYAML(raw)
		if err != nil {
			return err
		}
		specJSON, _ := json.Marshal(spec)
		_, err = c.Store.Templates().UpsertBySlug(ctx, &domain.GameTemplate{
			Slug:           spec.Metadata.Slug,
			Name:           spec.Metadata.Name,
			GameCategory:   spec.Metadata.GameCategory,
			SourceType:     "official",
			Version:        spec.Metadata.Version,
			Description:    spec.Metadata.Description,
			RawYAML:        raw,
			ParsedSpecJSON: string(specJSON),
			ChecksumSHA256: security.SHA256Hex(raw),
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// RecordAudit appends an immutable audit log entry.
func (c *Container) RecordAudit(ctx context.Context, actorType string, actorID *string, actorName string, serverID *string, action, targetType, targetID, ip string, meta map[string]any) {
	_ = c.Store.AuditLogs().Create(ctx, &domain.AuditLog{
		ActorType:  actorType,
		ActorID:    actorID,
		ActorName:  actorName,
		ServerID:   serverID,
		Action:     action,
		TargetType: targetType,
		TargetID:   targetID,
		IPAddress:  ip,
		Metadata:   meta,
		CreatedAt:  domain.NowUTC(),
	})
}

// HandleAgentEvent processes asynchronous state/console/metrics/tunnel events from in-process or remote Node Agents.
func (c *Container) HandleAgentEvent(ev nodegateway.AgentEvent) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	switch ev.Type {
	case "console.line":
		c.WSHub.BroadcastJSON(ev.ServerID, map[string]any{
			"type":  "console.output",
			"lines": []string{ev.ConsoleLine},
		})

	case "server.stats":
		if ev.Stats != nil {
			c.WSHub.BroadcastJSON(ev.ServerID, map[string]any{
				"type":               "server.stats",
				"state":              ev.Stats.State,
				"cpu_percent":        ev.Stats.CPUPercent,
				"memory_bytes":       ev.Stats.MemoryBytes,
				"memory_limit_bytes": ev.Stats.MemoryLimitBytes,
				"disk_bytes":         ev.Stats.DiskBytes,
				"disk_limit_bytes":   ev.Stats.DiskLimitBytes,
				"net_rx_bytes":       ev.Stats.NetRxBytes,
				"net_tx_bytes":       ev.Stats.NetTxBytes,
				"uptime_seconds":     ev.Stats.UptimeSeconds,
			})
		}

	case "server.state":
		prevSrv, _ := c.Store.Servers().GetByID(ctx, ev.ServerID)
		_ = c.Store.Servers().UpdateStatus(ctx, ev.ServerID, ev.ServerStatus, ev.ContainerID)
		if ev.ServerStatus == domain.ServerStatusStopped || ev.ServerStatus == domain.ServerStatusCrashed || ev.ServerStatus == domain.ServerStatusInstallFailed {
			_ = c.Store.Servers().ResetServerPortsRuntime(ctx, ev.ServerID, domain.TunnelStatusStopped)
		}
		c.WSHub.BroadcastJSON(ev.ServerID, map[string]any{
			"type":   "server.state",
			"status": ev.ServerStatus,
		})
		if prevSrv != nil && prevSrv.Status == domain.ServerStatusInstalling {
			if ev.ServerStatus == domain.ServerStatusRunning || ev.ServerStatus == domain.ServerStatusStopped || ev.ServerStatus == domain.ServerStatusStarting {
				c.DispatchWebhookEvent(ctx, "server.provisioned", prevSrv, nil)
			} else if ev.ServerStatus == domain.ServerStatusInstallFailed {
				c.DispatchWebhookEvent(ctx, "server.install_failed", prevSrv, nil)
			}
		}
		if prevSrv != nil && ev.ServerStatus == domain.ServerStatusCrashed {
			c.SendDiscordNotification(ctx, "server.crashed", "ゲームサーバー異常終了検知",
				"サーバー `"+prevSrv.Name+"` が異常終了（Crashed）しました。", 0xe03131)
		}

	case "tunnel.state":
		_ = c.Store.Servers().UpdatePortTunnelRuntime(ctx, ev.ServerID, ev.PortKey, ev.TunnelStatus, ev.PublicAddress, ev.ErrorCode, ev.ErrorMessage)
		c.WSHub.BroadcastJSON(ev.ServerID, map[string]any{
			"type":           "tunnel.state",
			"port_key":       ev.PortKey,
			"status":         ev.TunnelStatus,
			"public_address": ev.PublicAddress,
			"error_code":     ev.ErrorCode,
			"error_message":  ev.ErrorMessage,
		})
		if ev.TunnelStatus == domain.TunnelStatusConnected && ev.PublicAddress != "" {
			if srv, err := c.Store.Servers().GetByID(ctx, ev.ServerID); err == nil {
				c.DispatchWebhookEvent(ctx, "server.tunnel_ready", srv, map[string]any{
					"port_key":       ev.PortKey,
					"public_address": ev.PublicAddress,
				})
			}
		} else if ev.TunnelStatus == domain.TunnelStatusError {
			if srv, err := c.Store.Servers().GetByID(ctx, ev.ServerID); err == nil {
				c.DispatchWebhookEvent(ctx, "server.tunnel_error", srv, map[string]any{
					"port_key":      ev.PortKey,
					"error_code":    ev.ErrorCode,
					"error_message": ev.ErrorMessage,
				})
				c.SendDiscordNotification(ctx, "proxlane.alert", "Proxlane トンネルエラー",
					"サーバー `"+srv.Name+"` ("+ev.PortKey+"): `"+ev.ErrorCode+"` "+ev.ErrorMessage, 0xe03131)
			}
		}
	}
}
