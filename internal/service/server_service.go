package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/repository"
	"github.com/yuzu-krs/proxpanel/internal/security"
	"github.com/yuzu-krs/proxpanel/internal/template"
)

type CreateServerInput struct {
	Name               string            `json:"name"`
	Description        string            `json:"description"`
	OwnerUserID        string            `json:"owner_user_id"`
	TemplateSlug       string            `json:"template_slug"`
	NodeID             string            `json:"node_id"` // UUID or "auto"
	ExternalID         *string           `json:"external_id,omitempty"`
	CPULimitPercent    int               `json:"cpu_limit_percent"`
	MemoryLimitMB      int               `json:"memory_limit_mb"`
	DiskLimitMB        int               `json:"disk_limit_mb"`
	MaxBackups         int               `json:"max_backups"`
	AutoStart          *bool             `json:"auto_start,omitempty"`
	AutoRestartOnCrash *bool             `json:"auto_restart_on_crash,omitempty"`
	Variables          map[string]string `json:"variables"`
	TunnelEnabled      *bool             `json:"tunnel_enabled,omitempty"`
	AssignmentMode     string            `json:"assignment_mode,omitempty"` // dynamic | reserved
	ReservedEndpointID *string           `json:"reserved_endpoint_id,omitempty"`
	StartOnCompletion  *bool             `json:"start_on_completion,omitempty"`
}

func (c *Container) CreateServer(ctx context.Context, in CreateServerInput) (*domain.Server, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, domain.ErrValidation("サーバー名を入力してください。", nil)
	}
	if in.CPULimitPercent <= 0 {
		in.CPULimitPercent = 200
	}
	if in.MemoryLimitMB < 512 {
		in.MemoryLimitMB = 2048
	}
	if in.DiskLimitMB < 1024 {
		in.DiskLimitMB = 10240
	}
	if in.MaxBackups <= 0 {
		in.MaxBackups = 3
	}

	tmpl, err := c.Store.Templates().GetBySlug(ctx, strings.TrimSpace(in.TemplateSlug))
	if err != nil {
		if errors.Is(err, domain.ErrNoRows) {
			return nil, domain.ErrNotFound("ゲームテンプレート")
		}
		return nil, err
	}
	var spec template.Spec
	if err := json.Unmarshal([]byte(tmpl.ParsedSpecJSON), &spec); err != nil {
		parsed, pErr := template.ParseAndValidateYAML(tmpl.RawYAML)
		if pErr != nil {
			return nil, pErr
		}
		spec = *parsed
	}
	if err := c.checkTemplateRuntime(&spec); err != nil {
		return nil, err
	}

	resolvedVars, err := template.ResolveVariables(&spec, nil, in.Variables, true)
	if err != nil {
		return nil, err
	}
	if err := resolveJavaInstallVersion(ctx, &spec, resolvedVars); err != nil {
		return nil, err
	}
	dockerImg := template.SelectDockerImage(&spec, resolvedVars)

	node, err := c.selectPlacementNode(ctx, in.NodeID)
	if err != nil {
		return nil, err
	}

	ownerID := strings.TrimSpace(in.OwnerUserID)
	if _, err := c.Store.Users().GetByID(ctx, ownerID); err != nil {
		return nil, domain.ErrNotFound("オーナーユーザー")
	}

	autoRestart := true
	if in.AutoRestartOnCrash != nil {
		autoRestart = *in.AutoRestartOnCrash
	}
	startOnDone := true
	if in.StartOnCompletion != nil {
		startOnDone = *in.StartOnCompletion
	}
	wantTunnel := true
	if in.TunnelEnabled != nil {
		wantTunnel = *in.TunnelEnabled
	}
	assignMode := strings.ToLower(strings.TrimSpace(in.AssignmentMode))
	if assignMode != "reserved" {
		assignMode = "dynamic"
	}

	var createdServer *domain.Server
	err = c.Store.WithTx(ctx, func(tx repository.Store) error {
		ports := make([]domain.ServerPort, 0, len(spec.Ports))
		for _, ps := range spec.Ports {
			enabled := ps.DefaultTunnelEnabled
			if ps.Primary {
				enabled = wantTunnel
			} else if !wantTunnel {
				enabled = false
			}

			mode := "dynamic"
			var resEpID *string
			if ps.Primary && enabled && assignMode == "reserved" {
				mode = "reserved"
				if in.ReservedEndpointID != nil && *in.ReservedEndpointID != "" {
					ep, epErr := tx.Proxlane().GetReservedEndpointByID(ctx, *in.ReservedEndpointID)
					if epErr != nil {
						return domain.ErrNotFound("指定された予約エンドポイント")
					}
					if ep.AssignedServerID != nil {
						return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "指定された予約エンドポイントは既に使用中です。", nil)
					}
					if ep.Protocol != ps.Protocol {
						return domain.ErrValidation("予約エンドポイントのプロトコルが一致しません。", nil)
					}
					resEpID = &ep.ID
				} else {
					freeEp, freeErr := tx.Proxlane().FindFirstFreeReservedEndpoint(ctx, ps.Protocol)
					if freeErr != nil {
						return domain.ErrConflict("PROXLANE_RESERVED_SLOT_EXHAUSTED", "利用可能な予約固定エンドポイントの空き枠がありません。", nil)
					}
					resEpID = &freeEp.ID
				}
			}

			ports = append(ports, domain.ServerPort{
				PortKey:            ps.Key,
				Name:               ps.Name,
				Protocol:           ps.Protocol,
				ContainerPort:      ps.ContainerPort,
				IsPrimary:          ps.Primary,
				TunnelEnabled:      enabled,
				AssignmentMode:     mode,
				ReservedEndpointID: resEpID,
				TunnelStatus:       domain.TunnelStatusStopped,
			})
		}

		if startOnDone {
			if err := c.validateTunnelQuotaTx(ctx, tx, "", ports); err != nil {
				return err
			}
		}

		srv := &domain.Server{
			Name:               name,
			Description:        strings.TrimSpace(in.Description),
			OwnerID:            ownerID,
			NodeID:             node.ID,
			TemplateID:         tmpl.ID,
			ExternalID:         in.ExternalID,
			Status:             domain.ServerStatusInstalling,
			CPULimitPercent:    in.CPULimitPercent,
			MemoryLimitMB:      in.MemoryLimitMB,
			DiskLimitMB:        in.DiskLimitMB,
			AutoStart:          in.AutoStart == nil || *in.AutoStart,
			AutoRestartOnCrash: autoRestart,
			MaxBackups:         in.MaxBackups,
			DockerImage:        dockerImg,
			EnvVars:            resolvedVars,
		}
		if err := tx.Servers().Create(ctx, srv, ports); err != nil {
			return err
		}
		full, err := tx.Servers().GetByID(ctx, srv.ID)
		if err != nil {
			return err
		}
		createdServer = full
		return nil
	})
	if err != nil {
		return nil, err
	}

	deployReq, err := c.buildDeployRequest(ctx, createdServer, true, startOnDone)
	if err != nil {
		return nil, err
	}
	if err := c.Gateway.DeployServer(ctx, createdServer.NodeID, *deployReq); err != nil {
		_ = c.Store.Servers().UpdateStatus(ctx, createdServer.ID, domain.ServerStatusInstallFailed, "")
		return nil, err
	}
	return createdServer, nil
}

func (c *Container) selectPlacementNode(ctx context.Context, nodeID string) (*domain.Node, error) {
	trimmed := strings.TrimSpace(nodeID)
	if trimmed != "" && trimmed != "auto" {
		n, err := c.Store.Nodes().GetByID(ctx, trimmed)
		if err != nil {
			return nil, domain.ErrNotFound("ノード")
		}
		if n.Status != "online" {
			return nil, domain.ErrConflict("NODE_OFFLINE", "指定されたノードが現在オンラインではありません。", nil)
		}
		return n, nil
	}
	nodes, err := c.Store.Nodes().List(ctx)
	if err != nil {
		return nil, err
	}
	for _, n := range nodes {
		if n.Status == "online" {
			cp := n
			return &cp, nil
		}
	}
	return nil, domain.ErrConflict("NO_ONLINE_NODE", "利用可能なオンラインノードがありません。", nil)
}

func (c *Container) buildDeployRequest(ctx context.Context, srv *domain.Server, runInstall, startAfter bool) (*nodegateway.DeployRequest, error) {
	tmpl, err := c.Store.Templates().GetByID(ctx, srv.TemplateID)
	if err != nil {
		return nil, err
	}
	spec, err := template.ParseAndValidateYAML(tmpl.RawYAML)
	if err != nil {
		return nil, err
	}
	if err := c.checkTemplateRuntime(spec); err != nil {
		return nil, err
	}
	cmd := template.RenderCommand(spec, srv.EnvVars, srv.MemoryLimitMB)
	if strings.TrimSpace(srv.StartupCommandOverride) != "" {
		cmd = strings.Fields(srv.StartupCommandOverride)
	}
	image := srv.DockerImage
	if template.MinecraftJavaMajor(spec, srv.EnvVars) != 0 {
		image = template.SelectDockerImage(spec, srv.EnvVars)
	}

	pxToken, _ := c.GetProxlanePlainToken(ctx)
	tunnelSpecs, err := c.buildTunnelSpecs(ctx, srv.Ports)
	if err != nil {
		return nil, err
	}

	return &nodegateway.DeployRequest{
		ServerID:           srv.ID,
		ServerName:         srv.Name,
		RunInstaller:       runInstall,
		StartAfterDeploy:   startAfter,
		DockerImage:        image,
		Command:            cmd,
		EnvVars:            srv.EnvVars,
		CPULimitPercent:    srv.CPULimitPercent,
		MemoryLimitMB:      srv.MemoryLimitMB,
		DiskLimitMB:        srv.DiskLimitMB,
		AutoRestartOnCrash: srv.AutoRestartOnCrash,
		TemplateSpec:       *spec,
		ProxlaneToken:      pxToken,
		Tunnels:            tunnelSpecs,
	}, nil
}

func resolveJavaInstallVersion(ctx context.Context, spec *template.Spec, vars map[string]string) error {
	if err := template.ResolveMinecraftVersion(ctx, spec, vars); err != nil {
		appErr := domain.NewError(502, "MINECRAFT_VERSION_UNAVAILABLE", "Minecraft の最新バージョンを取得できませんでした。バージョンを指定するか、時間をおいて再試行してください。", nil)
		appErr.Err = err
		return appErr
	}
	return nil
}

func (c *Container) checkTemplateRuntime(spec *template.Spec) error {
	if !spec.Runtime.DockerOnly || c.Cfg.RuntimeName == "mock-container-runtime" {
		return nil
	}
	if c.Cfg.RuntimeName != "docker-engine" || runtime.GOOS != "linux" ||
		(spec.Runtime.Architecture != "" && spec.Runtime.Architecture != runtime.GOARCH) {
		message := "このテンプレートには Linux の Docker ノードが必要です。"
		if spec.Runtime.Architecture != "" {
			message = "このテンプレートには Linux " + spec.Runtime.Architecture + " の Docker ノードが必要です。"
		}
		return domain.ErrConflict("TEMPLATE_RUNTIME_REQUIRED", message, nil)
	}
	return nil
}

func (c *Container) buildTunnelSpecs(ctx context.Context, ports []domain.ServerPort) ([]nodegateway.TunnelPortSpec, error) {
	out := make([]nodegateway.TunnelPortSpec, 0, len(ports))
	for _, p := range ports {
		ts := nodegateway.TunnelPortSpec{
			PortKey:       p.PortKey,
			Protocol:      p.Protocol,
			ContainerPort: p.ContainerPort,
			Enabled:       p.TunnelEnabled,
			ExpiresIn:     p.ExpiresIn,
		}
		if p.TunnelEnabled && p.AssignmentMode == "reserved" && p.ReservedEndpointID != nil {
			ep, err := c.Store.Proxlane().GetReservedEndpointByID(ctx, *p.ReservedEndpointID)
			if err == nil {
				if p.Protocol != "udp" {
					ts.Subdomain = ep.Subdomain
				}
				if p.Protocol != "http" {
					ts.RemotePort = ep.RemotePort
				}
			}
		}
		out = append(out, ts)
	}
	return out, nil
}

func (c *Container) lockServerAction(serverID string) func() {
	lock := &c.serverActions[crc32.ChecksumIEEE([]byte(serverID))%uint32(len(c.serverActions))]
	lock.Lock()
	return lock.Unlock
}

func (c *Container) PowerServer(ctx context.Context, serverID, action string) error {
	unlock := c.lockServerAction(serverID)
	defer unlock()
	return c.powerServer(ctx, serverID, action)
}

func (c *Container) powerServer(ctx context.Context, serverID, action string) error {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return domain.ErrNotFound("サーバー")
	}
	if srv.IsSuspended && (action == "start" || action == "restart") {
		return domain.ErrSuspended(srv.SuspendReason)
	}

	if action == "start" || action == "restart" {
		err := c.Store.WithTx(ctx, func(tx repository.Store) error {
			return c.validateTunnelQuotaTx(ctx, tx, srv.ID, srv.Ports)
		})
		if err != nil {
			return err
		}
		deployReq, err := c.buildDeployRequest(ctx, srv, false, true)
		if err != nil {
			return err
		}
		return c.Gateway.PowerAction(ctx, srv.NodeID, srv.ID, action, deployReq)
	}

	return c.Gateway.PowerAction(ctx, srv.NodeID, srv.ID, action, nil)
}

type UpdatePortTunnelInput struct {
	TunnelEnabled      bool    `json:"tunnel_enabled"`
	AssignmentMode     string  `json:"assignment_mode"` // dynamic | reserved
	ReservedEndpointID *string `json:"reserved_endpoint_id,omitempty"`
	ExpiresIn          *string `json:"expires_in,omitempty"`
}

func (c *Container) UpdateServerPortTunnel(ctx context.Context, serverID, portID string, in UpdatePortTunnelInput) (*domain.Server, error) {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	if srv.IsSuspended {
		return nil, domain.ErrSuspended(srv.SuspendReason)
	}

	err = c.Store.WithTx(ctx, func(tx repository.Store) error {
		port, err := tx.Servers().GetPortByID(ctx, portID)
		if err != nil || port.ServerID != serverID {
			return domain.ErrNotFound("サーバーポート")
		}
		port.TunnelEnabled = in.TunnelEnabled
		if in.ExpiresIn != nil {
			port.ExpiresIn = strings.TrimSpace(*in.ExpiresIn)
		}
		if in.AssignmentMode == "reserved" {
			port.AssignmentMode = "reserved"
			if in.ReservedEndpointID == nil || *in.ReservedEndpointID == "" {
				freeEp, freeErr := tx.Proxlane().FindFirstFreeReservedEndpoint(ctx, port.Protocol)
				if freeErr != nil {
					return domain.ErrConflict("PROXLANE_RESERVED_SLOT_EXHAUSTED", "利用可能な予約固定エンドポイントがありません。", nil)
				}
				port.ReservedEndpointID = &freeEp.ID
			} else {
				ep, epErr := tx.Proxlane().GetReservedEndpointByID(ctx, *in.ReservedEndpointID)
				if epErr != nil {
					return domain.ErrNotFound("予約エンドポイント")
				}
				if ep.AssignedServerID != nil && *ep.AssignedServerID != serverID {
					return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "この予約固定エンドポイントは他サーバーに割当済みです。", nil)
				}
				if ep.Protocol != port.Protocol {
					return domain.ErrValidation("予約エンドポイントのプロトコルが一致しません。", nil)
				}
				port.ReservedEndpointID = &ep.ID
			}
		} else {
			port.AssignmentMode = "dynamic"
			port.ReservedEndpointID = nil
		}

		if err := tx.Servers().UpdatePortTunnelConfig(ctx, port); err != nil {
			return err
		}

		updatedPorts, err := tx.Servers().ListPortsByServer(ctx, serverID)
		if err != nil {
			return err
		}
		if srv.Status == domain.ServerStatusRunning || srv.Status == domain.ServerStatusStarting {
			if err := c.validateTunnelQuotaTx(ctx, tx, serverID, updatedPorts); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	fresh, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, err
	}
	if fresh.Status == domain.ServerStatusRunning || fresh.Status == domain.ServerStatusStarting {
		pxToken, _ := c.GetProxlanePlainToken(ctx)
		specs, _ := c.buildTunnelSpecs(ctx, fresh.Ports)
		_ = c.Gateway.SyncTunnel(ctx, fresh.NodeID, nodegateway.TunnelSyncRequest{
			ServerID:      fresh.ID,
			ProxlaneToken: pxToken,
			Tunnels:       specs,
		})
	} else {
		_ = c.Store.Servers().ResetServerPortsRuntime(ctx, fresh.ID, domain.TunnelStatusStopped)
		fresh, _ = c.Store.Servers().GetByID(ctx, serverID)
	}
	return fresh, nil
}

type UpdateServerSettingsInput struct {
	Name               *string           `json:"name,omitempty"`
	Description        *string           `json:"description,omitempty"`
	AutoStart          *bool             `json:"auto_start,omitempty"`
	AutoRestartOnCrash *bool             `json:"auto_restart_on_crash,omitempty"`
	Variables          map[string]string `json:"variables,omitempty"`
}

func (c *Container) UpdateServerSettings(ctx context.Context, serverID string, in UpdateServerSettingsInput, isAdmin bool) (*domain.Server, error) {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	tmpl, err := c.Store.Templates().GetByID(ctx, srv.TemplateID)
	if err != nil {
		return nil, err
	}
	spec, err := template.ParseAndValidateYAML(tmpl.RawYAML)
	if err != nil {
		return nil, err
	}

	if in.Name != nil && strings.TrimSpace(*in.Name) != "" {
		srv.Name = strings.TrimSpace(*in.Name)
	}
	if in.Description != nil {
		srv.Description = strings.TrimSpace(*in.Description)
	}
	if in.AutoStart != nil {
		srv.AutoStart = *in.AutoStart
	}
	if in.AutoRestartOnCrash != nil {
		srv.AutoRestartOnCrash = *in.AutoRestartOnCrash
	}
	if in.Variables != nil {
		resolved, err := template.ResolveVariables(spec, srv.EnvVars, in.Variables, isAdmin)
		if err != nil {
			return nil, err
		}
		if srv.EnvVars["MC_VERSION"] != "latest" {
			if err := resolveJavaInstallVersion(ctx, spec, resolved); err != nil {
				return nil, err
			}
		}
		srv.EnvVars = resolved
		srv.DockerImage = template.SelectDockerImage(spec, resolved)
	}
	if err := c.Store.Servers().Update(ctx, srv); err != nil {
		return nil, err
	}
	return c.Store.Servers().GetByID(ctx, serverID)
}

type UpdateServerBuildInput struct {
	CPULimitPercent *int    `json:"cpu_limit_percent,omitempty"`
	MemoryLimitMB   *int    `json:"memory_limit_mb,omitempty"`
	DiskLimitMB     *int    `json:"disk_limit_mb,omitempty"`
	MaxBackups      *int    `json:"max_backups,omitempty"`
	OwnerUserID     *string `json:"owner_user_id,omitempty"`
}

func (c *Container) UpdateServerBuild(ctx context.Context, serverID string, in UpdateServerBuildInput) (*domain.Server, error) {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	if in.CPULimitPercent != nil && *in.CPULimitPercent >= 25 {
		srv.CPULimitPercent = *in.CPULimitPercent
	}
	if in.MemoryLimitMB != nil && *in.MemoryLimitMB >= 512 {
		srv.MemoryLimitMB = *in.MemoryLimitMB
	}
	if in.DiskLimitMB != nil && *in.DiskLimitMB >= 1024 {
		srv.DiskLimitMB = *in.DiskLimitMB
	}
	if in.MaxBackups != nil && *in.MaxBackups >= 0 {
		srv.MaxBackups = *in.MaxBackups
	}
	if in.OwnerUserID != nil && *in.OwnerUserID != "" {
		if _, err := c.Store.Users().GetByID(ctx, *in.OwnerUserID); err != nil {
			return nil, domain.ErrNotFound("新しいオーナーユーザー")
		}
		srv.OwnerID = *in.OwnerUserID
	}
	if err := c.Store.Servers().Update(ctx, srv); err != nil {
		return nil, err
	}
	return c.Store.Servers().GetByID(ctx, serverID)
}

func (c *Container) ReinstallServer(ctx context.Context, serverID string) (*domain.Server, error) {
	unlock := c.lockServerAction(serverID)
	defer unlock()
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	deployReq, err := c.buildDeployRequest(ctx, srv, true, false)
	if err != nil {
		return nil, err
	}
	previousVersion := srv.EnvVars["MC_VERSION"]
	if err := resolveJavaInstallVersion(ctx, &deployReq.TemplateSpec, srv.EnvVars); err != nil {
		return nil, err
	}
	if err := c.Gateway.PowerAction(ctx, srv.NodeID, srv.ID, "stop", nil); err != nil {
		return nil, err
	}
	if srv.EnvVars["MC_VERSION"] != previousVersion {
		srv.DockerImage = template.SelectDockerImage(&deployReq.TemplateSpec, srv.EnvVars)
		deployReq.DockerImage = srv.DockerImage
		if err := c.Store.Servers().Update(ctx, srv); err != nil {
			return nil, err
		}
	}
	_ = c.Store.Servers().UpdateStatus(ctx, srv.ID, domain.ServerStatusInstalling, "")
	if err := c.Gateway.DeployServer(ctx, srv.NodeID, *deployReq); err != nil {
		return nil, err
	}
	return c.Store.Servers().GetByID(ctx, serverID)
}

func (c *Container) SuspendServer(ctx context.Context, serverID, reason string) (*domain.Server, error) {
	unlock := c.lockServerAction(serverID)
	defer unlock()
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	if strings.TrimSpace(reason) == "" {
		reason = "suspended_by_administrator"
	}
	if err := c.Store.Servers().UpdateSuspension(ctx, serverID, true, reason); err != nil {
		return nil, err
	}
	if err := c.Gateway.PowerAction(ctx, srv.NodeID, srv.ID, "stop", nil); err != nil {
		failure := domain.NewError(503, "SERVER_STOP_FAILED", "新規起動は停止しましたが、稼働中のサーバーの停止を確認できませんでした。", nil)
		failure.Err = err
		return nil, failure
	}
	if err := c.Store.Servers().ResetServerPortsRuntime(ctx, srv.ID, domain.TunnelStatusStopped); err != nil {
		return nil, err
	}

	fresh, err := c.Store.Servers().GetByID(ctx, serverID)
	if err == nil {
		c.DispatchWebhookEvent(ctx, "server.suspended", fresh, map[string]any{"reason": reason})
	}
	return fresh, err
}

func (c *Container) UnsuspendServer(ctx context.Context, serverID string, autoStart bool) (*domain.Server, error) {
	unlock := c.lockServerAction(serverID)
	defer unlock()
	if _, err := c.Store.Servers().GetByID(ctx, serverID); err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	if err := c.Store.Servers().UpdateSuspension(ctx, serverID, false, ""); err != nil {
		return nil, err
	}
	if autoStart {
		_ = c.powerServer(ctx, serverID, "start")
	}
	fresh, err := c.Store.Servers().GetByID(ctx, serverID)
	if err == nil {
		c.DispatchWebhookEvent(ctx, "server.unsuspended", fresh, nil)
	}
	return fresh, err
}

func (c *Container) DeleteServer(ctx context.Context, serverID string) error {
	unlock := c.lockServerAction(serverID)
	defer unlock()
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return domain.ErrNotFound("サーバー")
	}
	if err := c.Gateway.DeleteServerData(ctx, srv.NodeID, srv.ID); err != nil {
		failure := domain.NewError(503, "SERVER_DELETE_FAILED", "サーバーデータの削除を完了できませんでした。再試行できます。", nil)
		failure.Err = err
		return failure
	}
	if err := c.Store.Servers().Delete(ctx, srv.ID); err != nil {
		return err
	}
	c.DispatchWebhookEvent(ctx, "server.deleted", srv, nil)
	return nil
}

// --- Backups with Generation Retention ---

func (c *Container) CreateBackup(ctx context.Context, serverID, name string) (*domain.Backup, error) {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return nil, domain.ErrNotFound("サーバー")
	}
	if strings.TrimSpace(name) == "" {
		name = fmt.Sprintf("Backup %s", time.Now().Format("2006-01-02 15:04"))
	}
	bk := &domain.Backup{
		ID:            domain.NewID(),
		ServerID:      srv.ID,
		Name:          strings.TrimSpace(name),
		StorageDriver: "local",
		Status:        "creating",
	}
	if err := c.Store.WithTx(ctx, func(tx repository.Store) error {
		list, err := tx.Backups().ListByServer(ctx, srv.ID)
		if err != nil {
			return err
		}
		for _, item := range list {
			if item.Status == "creating" {
				return domain.ErrConflict("BACKUP_IN_PROGRESS", "このサーバーのスナップショットを作成中です。", nil)
			}
		}
		return tx.Backups().Create(ctx, bk)
	}); err != nil {
		return nil, err
	}

	// Once creation starts, finish recording its result even if the browser disconnects.
	ctx = context.WithoutCancel(ctx)
	path, size, sum, err := c.Gateway.CreateLocalBackup(ctx, srv.NodeID, srv.ID, bk.ID)
	if err != nil {
		bk.Status = "failed"
		return nil, errors.Join(err, c.Store.Backups().Update(ctx, bk))
	}
	now := domain.NowUTC()
	bk.StoragePath = path
	bk.SizeBytes = size
	bk.ChecksumSHA256 = sum
	bk.Status = "completed"
	bk.CompletedAt = &now
	if err := c.Store.Backups().Update(ctx, bk); err != nil {
		return nil, err
	}
	c.SendDiscordNotification(ctx, "backup.completed", "バックアップ完了",
		fmt.Sprintf("サーバー `%s` のバックアップ `%s` が完了しました (%.2f MB)。", srv.Name, bk.Name, float64(size)/(1024*1024)), 0x12b886)

	// Enforce max_backups generation limit (excluding locked backups)
	if srv.MaxBackups > 0 {
		all, err := c.Store.Backups().ListByServer(ctx, srv.ID)
		if err == nil {
			unlocked := make([]domain.Backup, 0)
			for _, item := range all {
				if !item.IsLocked && item.Status == "completed" {
					unlocked = append(unlocked, item)
				}
			}
			sort.Slice(unlocked, func(i, j int) bool {
				return unlocked[i].CreatedAt.After(unlocked[j].CreatedAt)
			})
			if len(unlocked) > srv.MaxBackups {
				for _, old := range unlocked[srv.MaxBackups:] {
					_ = c.Gateway.DeleteLocalBackup(ctx, srv.NodeID, old.StoragePath)
					_ = c.Store.Backups().Delete(ctx, old.ID)
				}
			}
		}
	}
	return bk, nil
}

func (c *Container) RestoreBackup(ctx context.Context, serverID, backupID string) error {
	unlock := c.lockServerAction(serverID)
	defer unlock()
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return domain.ErrNotFound("サーバー")
	}
	bk, err := c.Store.Backups().GetByID(ctx, backupID)
	if err != nil || bk.ServerID != serverID {
		return domain.ErrNotFound("バックアップ")
	}
	if bk.Status != "completed" || bk.StoragePath == "" {
		return domain.ErrConflict("BACKUP_NOT_READY", "復元できる状態のバックアップではありません。", nil)
	}
	return c.Gateway.RestoreLocalBackup(ctx, srv.NodeID, srv.ID, bk.StoragePath, srv.DiskLimitMB)
}

func (c *Container) DeleteBackup(ctx context.Context, serverID, backupID string) error {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		return domain.ErrNotFound("サーバー")
	}
	bk, err := c.Store.Backups().GetByID(ctx, backupID)
	if err != nil || bk.ServerID != serverID {
		return domain.ErrNotFound("バックアップ")
	}
	if bk.IsLocked {
		return domain.ErrConflict("BACKUP_LOCKED", "ロック保護されているバックアップは削除できません。", nil)
	}
	if bk.Status == "creating" {
		return domain.ErrConflict("BACKUP_IN_PROGRESS", "作成中のバックアップは削除できません。", nil)
	}
	_ = c.Gateway.DeleteLocalBackup(ctx, srv.NodeID, bk.StoragePath)
	return c.Store.Backups().Delete(ctx, bk.ID)
}

// --- Custom Template & Node Enrollment ---

func (c *Container) ImportCustomTemplate(ctx context.Context, rawYAML string) (*domain.GameTemplate, error) {
	spec, err := template.ParseAndValidateYAML(rawYAML)
	if err != nil {
		return nil, err
	}
	existing, err := c.Store.Templates().GetBySlug(ctx, spec.Metadata.Slug)
	if err == nil && existing.SourceType == "official" {
		return nil, domain.ErrConflict("OFFICIAL_TEMPLATE_PROTECTED", "公式同梱テンプレートの slug は上書きできません。別の slug を指定してください。", nil)
	}
	specJSON, _ := json.Marshal(spec)
	return c.Store.Templates().UpsertBySlug(ctx, &domain.GameTemplate{
		Slug:           spec.Metadata.Slug,
		Name:           spec.Metadata.Name,
		GameCategory:   spec.Metadata.GameCategory,
		SourceType:     "custom",
		Version:        spec.Metadata.Version,
		Description:    spec.Metadata.Description,
		RawYAML:        rawYAML,
		ParsedSpecJSON: string(specJSON),
		ChecksumSHA256: security.SHA256Hex(rawYAML),
	})
}

func (c *Container) CreateRemoteNode(ctx context.Context, name, address string, memMB, diskMB int) (*domain.Node, string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, "", domain.ErrValidation("ノード名を入力してください。", nil)
	}
	if memMB <= 0 {
		memMB = 8192
	}
	if diskMB <= 0 {
		diskMB = 102400
	}
	enrollPlain, _, enrollHash, err := security.GenerateRandomToken("pxp_enroll_", 24)
	if err != nil {
		return nil, "", err
	}
	exp := domain.NowUTC().Add(15 * time.Minute)
	n := &domain.Node{
		Name:                name,
		IsLocal:             false,
		Address:             strings.TrimSpace(address),
		EnrollmentTokenHash: enrollHash,
		EnrollmentExpiresAt: &exp,
		Status:              "offline",
		MemoryTotalMB:       memMB,
		DiskTotalMB:         diskMB,
	}
	if err := c.Store.Nodes().Create(ctx, n); err != nil {
		return nil, "", err
	}
	return n, enrollPlain, nil
}
