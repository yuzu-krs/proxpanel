package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
	"github.com/yuzu-krs/proxpanel/internal/repository"
	"github.com/yuzu-krs/proxpanel/internal/security"
)

func (c *Container) GetProxlanePlainToken(ctx context.Context) (string, error) {
	cfg, err := c.Store.Proxlane().GetConfig(ctx)
	if err != nil || cfg.AgentTokenEnc == "" {
		return "", nil
	}
	return c.Cipher.Decrypt(cfg.AgentTokenEnc)
}

func (c *Container) GetProxlaneOverview(ctx context.Context, includeAdminDetails bool) (*domain.ProxlaneOverview, error) {
	cfg, err := c.Store.Proxlane().GetConfig(ctx)
	if err != nil {
		return nil, err
	}
	usedPanel, _ := c.Store.Proxlane().CountActiveTunnelsInPanel(ctx, "")
	assignedHTTP, _ := c.Store.Proxlane().CountAssignedReservedByProtocol(ctx, "http")
	assignedTCP, _ := c.Store.Proxlane().CountAssignedReservedByProtocol(ctx, "tcp")
	assignedUDP, _ := c.Store.Proxlane().CountAssignedReservedByProtocol(ctx, "udp")

	usedTotal := usedPanel + cfg.ExternalActiveTunnels
	avail := cfg.MaxConcurrentTunnels - usedTotal
	if avail < 0 {
		avail = 0
	}

	ov := &domain.ProxlaneOverview{
		Configured:            cfg.AgentTokenEnc != "",
		PlanName:              cfg.PlanName,
		AccountStatus:         cfg.AccountStatus,
		SyncStatus:            cfg.SyncStatus,
		UDPAllowed:            cfg.UDPAllowed,
		UsedTunnelsPanel:      usedPanel,
		ExternalActiveTunnels: cfg.ExternalActiveTunnels,
		UsedTunnelsTotal:      usedTotal,
		MaxTunnels:            cfg.MaxConcurrentTunnels,
		ProtocolLimits:        cfg.ProtocolLimits,
		AvailableTunnels:      avail,
		AssignedReservedHTTP:  assignedHTTP,
		MaxReservedHTTP:       cfg.MaxReservedHTTP,
		AssignedReservedTCP:   assignedTCP,
		MaxReservedTCP:        cfg.MaxReservedTCP,
		AssignedReservedUDP:   assignedUDP,
		MaxReservedUDP:        cfg.MaxReservedUDP,
		BandwidthUsedBytes:    cfg.BandwidthUsedBytes,
		BandwidthLimitBytes:   cfg.BandwidthLimitBytes,
		PeriodResetsAt:        cfg.PeriodResetsAt,
		CLIVersion:            c.Cfg.ProxlaneCLIVersion,
		MockMode:              c.Cfg.MockProxlane,
		LastSyncedAt:          cfg.LastSyncedAt,
	}

	if includeAdminDetails {
		ov.TokenMasked = cfg.TokenMasked
		ov.PanelListen = &c.Cfg.PanelListen
		ov.ExternalAPIListen = &c.Cfg.ExternalAPIListen
		if extTun, err := c.Store.Proxlane().GetExternalAPITunnel(ctx); err == nil {
			extTun.LocalListenAddr = c.resolveControlPlaneListenAddr(extTun.TargetSurface)
			ov.ExternalAPITunnel = extTun
		}
		ov.ActiveSessions = c.collectTunnelSessions(ctx, cfg, ov.ExternalAPITunnel)
	}
	eps, err := c.Store.Proxlane().ListReservedEndpoints(ctx)
	if err == nil {
		ov.ReservedEndpoints = eps
	}
	return ov, nil
}

func (c *Container) collectTunnelSessions(ctx context.Context, cfg *domain.ProxlaneConfig, extTun *domain.ExternalAPITunnel) []domain.ActiveTunnelSession {
	relayByProfile := make(map[string]domain.RelayActiveTunnel, len(cfg.RelayTunnels))
	for _, rt := range cfg.RelayTunnels {
		if rt.ProfileName != "" {
			relayByProfile[rt.ProfileName] = rt
		}
	}

	sessions := make([]domain.ActiveTunnelSession, 0)
	if extTun != nil && extTun.Enabled {
		prof := proxlane.ClientNameForTarget("__external_api__") + "/external-api"
		rt := relayByProfile[prof]
		targetName := "External Provisioning API (/api/external/v1)"
		if extTun.TargetSurface == "full_panel" {
			targetName = "Proxpanel Web Panel (Web UI + API)"
		}
		sessions = append(sessions, domain.ActiveTunnelSession{
			Kind:          "external_api",
			TargetID:      "__external_api__",
			TargetName:    targetName,
			PortKey:       "external-api",
			ProfileName:   prof,
			RelayTunnelID: rt.ID,
			Protocol:      "http",
			LocalTarget:   extTun.LocalListenAddr,
			Mode:          extTun.AssignmentMode,
			ExpiresIn:     extTun.ExpiresIn,
			Status:        extTun.TunnelStatus,
			PublicAddress: extTun.PublicURL,
			ErrorMessage:  extTun.LastErrorMessage,
		})
	}

	servers, err := c.Store.Servers().ListAll(ctx)
	if err == nil {
		for _, srv := range servers {
			clientName := proxlane.ClientNameForTarget(srv.ID)
			for _, p := range srv.Ports {
				if !p.TunnelEnabled {
					continue
				}
				prof := clientName + "/" + p.PortKey
				rt := relayByProfile[prof]
				sessions = append(sessions, domain.ActiveTunnelSession{
					Kind:          "game_server",
					TargetID:      srv.ID,
					TargetName:    srv.Name,
					PortKey:       p.PortKey,
					ProfileName:   prof,
					RelayTunnelID: rt.ID,
					Protocol:      p.Protocol,
					LocalTarget:   fmt.Sprintf("container:%d", p.ContainerPort),
					Mode:          p.AssignmentMode,
					ExpiresIn:     p.ExpiresIn,
					Status:        p.TunnelStatus,
					PublicAddress: p.PublicAddress,
					ErrorMessage:  p.LastErrorMessage,
				})
			}
		}
	}

	// Include external sessions running on other devices (Windows Launcher / CLI / secondary panels) reported by Proxlane Overview API
	for _, rt := range cfg.RelayTunnels {
		if !rt.IsExternal {
			continue
		}
		label := rt.ProfileName
		if label == "" {
			label = "External Device / CLI"
		}
		pubAddr := rt.PublicURL
		if rt.Protocol != "http" && rt.Hostname != "" && rt.RemotePort > 0 {
			pubAddr = fmt.Sprintf("%s:%d", rt.Hostname, rt.RemotePort)
		}
		sessions = append(sessions, domain.ActiveTunnelSession{
			Kind:          "external_device",
			TargetID:      rt.ID,
			TargetName:    label,
			PortKey:       "external",
			ProfileName:   rt.ProfileName,
			RelayTunnelID: rt.ID,
			Protocol:      rt.Protocol,
			LocalTarget:   "external-device",
			Mode:          "external",
			Status:        domain.TunnelStatusConnected,
			PublicAddress: pubAddr,
		})
	}

	return sessions
}

func (c *Container) applyRemoteOverview(ctx context.Context, cfg *domain.ProxlaneConfig, remoteOv *proxlane.OverviewResponse, now time.Time) []domain.ReservedEndpoint {
	localPrefixes := map[string]struct{}{
		proxlane.ClientNameForTarget("__external_api__"): {},
	}
	localPublicAddrs := map[string]struct{}{}
	if extTun, err := c.Store.Proxlane().GetExternalAPITunnel(ctx); err == nil && extTun.Enabled && extTun.PublicURL != "" {
		localPublicAddrs[extTun.PublicURL] = struct{}{}
	}
	if servers, err := c.Store.Servers().ListAll(ctx); err == nil {
		for _, srv := range servers {
			localPrefixes[proxlane.ClientNameForTarget(srv.ID)] = struct{}{}
			for _, p := range srv.Ports {
				if p.TunnelEnabled && p.PublicAddress != "" {
					localPublicAddrs[p.PublicAddress] = struct{}{}
				}
			}
		}
	}

	extTotal := 0
	extByProto := map[string]int{"http": 0, "tcp": 0, "udp": 0}
	relaySessions := make([]domain.RelayActiveTunnel, 0, len(remoteOv.ActiveTunnels))
	for _, at := range remoteOv.ActiveTunnels {
		proto := strings.ToLower(strings.TrimSpace(at.Protocol))
		prefix := strings.TrimSpace(at.ProfileName)
		if slash := strings.IndexByte(prefix, '/'); slash >= 0 {
			prefix = prefix[:slash]
		}
		_, isLocal := localPrefixes[prefix]
		if !isLocal && prefix == "" {
			cleanAddr := strings.TrimPrefix(strings.TrimPrefix(at.PublicURL, "tcp://"), "udp://")
			if _, ok := localPublicAddrs[cleanAddr]; ok {
				isLocal = true
			}
		}
		if !isLocal {
			extTotal++
			if proto != "" {
				extByProto[proto]++
			}
		}
		relaySessions = append(relaySessions, domain.RelayActiveTunnel{
			ID:          at.ID,
			Protocol:    proto,
			PublicURL:   at.PublicURL,
			Hostname:    at.Hostname,
			RemotePort:  at.RemotePort,
			ProfileName: at.ProfileName,
			ConnectedAt: at.ConnectedAt,
			IsExternal:  !isLocal,
		})
	}
	if len(remoteOv.ActiveTunnels) == 0 && remoteOv.Usage.ActiveTunnelsTotal > 0 {
		usedPanel, _ := c.Store.Proxlane().CountActiveTunnelsInPanel(ctx, "")
		if remoteOv.Usage.ActiveTunnelsTotal > usedPanel {
			extTotal = remoteOv.Usage.ActiveTunnelsTotal - usedPanel
		}
	}

	acctStatus := strings.TrimSpace(remoteOv.Account.Status)
	if acctStatus == "" {
		acctStatus = "active"
	}

	cfg.PlanName = remoteOv.Account.Plan
	cfg.AccountStatus = acctStatus
	cfg.MaxConcurrentTunnels = remoteOv.Limits.ConcurrentTunnels
	cfg.ProtocolLimits = remoteOv.Limits.ProtocolTunnels
	cfg.MaxReservedHTTP = remoteOv.Limits.ReservedHTTP
	cfg.MaxReservedTCP = remoteOv.Limits.ReservedTCP
	cfg.MaxReservedUDP = remoteOv.Limits.ReservedUDP
	cfg.UDPAllowed = remoteOv.Limits.UDPAllowed
	cfg.ExternalActiveTunnels = extTotal
	cfg.ExternalByProtocol = extByProto
	cfg.RelayTunnels = relaySessions
	cfg.BandwidthUsedBytes = remoteOv.Usage.BandwidthUsedBytes
	cfg.BandwidthLimitBytes = remoteOv.Limits.BandwidthLimitBytes
	cfg.PeriodResetsAt = remoteOv.Usage.PeriodResetsAt
	cfg.SyncStatus = "synced"
	cfg.LastSyncedAt = &now

	domainEps := make([]domain.ReservedEndpoint, 0, len(remoteOv.ReservedEndpoints))
	for _, re := range remoteOv.ReservedEndpoints {
		pubHost := re.ResolvedPublicHost()
		hostname := strings.TrimSpace(re.Hostname)
		if hostname == "" {
			hostname = pubHost
		}
		domainEps = append(domainEps, domain.ReservedEndpoint{
			RemoteEndpointID: re.ID,
			Protocol:         strings.ToLower(strings.TrimSpace(re.Protocol)),
			Subdomain:        strings.TrimSpace(re.Subdomain),
			Hostname:         hostname,
			RemotePort:       re.RemotePort,
			PublicHost:       pubHost,
			CustomDomain:     re.CustomDomain,
			Verified:         re.IsVerified(),
			SyncedAt:         now,
		})
	}
	return domainEps
}

func (c *Container) SetProxlaneToken(ctx context.Context, plainToken string) (*domain.ProxlaneOverview, error) {
	trimmed := strings.TrimSpace(plainToken)
	if trimmed == "" {
		return nil, domain.ErrValidation("Proxlane Automation Token を入力してください。", nil)
	}

	remoteOv, err := c.PxClient.GetOverview(ctx, trimmed)
	if err != nil {
		return nil, err
	}

	enc, err := c.Cipher.Encrypt(trimmed)
	if err != nil {
		return nil, err
	}
	now := domain.NowUTC()
	cfg := &domain.ProxlaneConfig{
		ID:            "default",
		AgentTokenEnc: enc,
		TokenMasked:   security.MaskSecret(trimmed),
	}
	domainEps := c.applyRemoteOverview(ctx, cfg, remoteOv, now)

	err = c.Store.WithTx(ctx, func(tx repository.Store) error {
		if err := tx.Proxlane().SaveConfig(ctx, cfg); err != nil {
			return err
		}
		return tx.Proxlane().UpsertReservedEndpoints(ctx, domainEps)
	})
	if err != nil {
		return nil, err
	}
	c.ReconcileExternalAPITunnel(ctx)
	return c.GetProxlaneOverview(ctx, true)
}

func (c *Container) SyncProxlaneOverview(ctx context.Context) (*domain.ProxlaneOverview, error) {
	cfg, err := c.Store.Proxlane().GetConfig(ctx)
	if err != nil {
		return nil, err
	}
	if cfg.AgentTokenEnc == "" {
		return nil, domain.ErrValidation("Proxlane Automation Token が未設定です。", nil)
	}
	plain, err := c.Cipher.Decrypt(cfg.AgentTokenEnc)
	if err != nil {
		return nil, err
	}

	remoteOv, syncErr := c.PxClient.GetOverview(ctx, plain)
	if syncErr != nil {
		var appErr *domain.AppError
		if errors.As(syncErr, &appErr) {
			switch appErr.Code {
			case "PROXLANE_AUTH_INVALID":
				cfg.SyncStatus = "auth_error"
			case "PROXLANE_ACCOUNT_SUSPENDED":
				cfg.SyncStatus = "auth_error"
				cfg.AccountStatus = "suspended"
			default:
				cfg.SyncStatus = "degraded"
			}
		} else {
			cfg.SyncStatus = "degraded"
		}
		_ = c.Store.Proxlane().SaveConfig(ctx, cfg)
		return c.GetProxlaneOverview(ctx, true)
	}

	now := domain.NowUTC()
	domainEps := c.applyRemoteOverview(ctx, cfg, remoteOv, now)
	_ = c.Store.WithTx(ctx, func(tx repository.Store) error {
		if err := tx.Proxlane().SaveConfig(ctx, cfg); err != nil {
			return err
		}
		return tx.Proxlane().UpsertReservedEndpoints(ctx, domainEps)
	})
	return c.GetProxlaneOverview(ctx, true)
}

func (c *Container) UnlinkProxlaneToken(ctx context.Context) error {
	if c.ExtTunnelSup != nil {
		c.ExtTunnelSup.Stop("__external_api__")
	}
	_ = c.Store.Proxlane().UpdateExternalAPITunnelRuntime(ctx, domain.TunnelStatusStopped, "", "", "")
	cfg := &domain.ProxlaneConfig{
		ID:            "default",
		PlanName:      "unconfigured",
		AccountStatus: "active",
		SyncStatus:    "unconfigured",
	}
	return c.Store.Proxlane().SaveConfig(ctx, cfg)
}

func (c *Container) ReserveProxlaneEndpoint(ctx context.Context, protocol, subdomain string) (*domain.ReservedEndpoint, error) {
	protocol = strings.ToLower(strings.TrimSpace(protocol))
	if protocol != "http" && protocol != "tcp" && protocol != "udp" {
		return nil, domain.ErrValidation("protocol は http, tcp, または udp を指定してください。", nil)
	}
	token, err := c.GetProxlanePlainToken(ctx)
	if err != nil || token == "" {
		return nil, domain.ErrValidation("先に Proxlane Automation Token を登録してください。", nil)
	}
	remoteEp, err := c.PxClient.ReserveEndpoint(ctx, token, protocol, subdomain)
	if err != nil {
		return nil, err
	}
	pubHost := remoteEp.ResolvedPublicHost()
	hostname := strings.TrimSpace(remoteEp.Hostname)
	if hostname == "" {
		hostname = pubHost
	}
	ep := &domain.ReservedEndpoint{
		RemoteEndpointID: remoteEp.ID,
		Protocol:         remoteEp.Protocol,
		Subdomain:        remoteEp.Subdomain,
		Hostname:         hostname,
		RemotePort:       remoteEp.RemotePort,
		PublicHost:       pubHost,
		CustomDomain:     remoteEp.CustomDomain,
		Verified:         remoteEp.IsVerified(),
		SyncedAt:         domain.NowUTC(),
	}
	if err := c.Store.Proxlane().CreateReservedEndpoint(ctx, ep); err != nil {
		return nil, err
	}
	return ep, nil
}

func (c *Container) DeleteProxlaneEndpoint(ctx context.Context, id string) error {
	ep, err := c.Store.Proxlane().GetReservedEndpointByID(ctx, id)
	if err != nil {
		return domain.ErrNotFound("予約エンドポイント")
	}
	if ep.AssignedServerID != nil {
		return domain.ErrConflict("ENDPOINT_ASSIGNED", "割り当て中の予約エンドポイントは解放できません。先に公開設定を変更してください。", nil)
	}
	if token, _ := c.GetProxlanePlainToken(ctx); token != "" {
		_ = c.PxClient.ReleaseEndpoint(ctx, token, ep.RemoteEndpointID)
	}
	return c.Store.Proxlane().DeleteReservedEndpoint(ctx, id)
}

// --- Control-Plane Proxlane HTTP Tunnel (Off | External API :8081 | Full Web Panel :8080) ---

type UpdateExternalAPITunnelInput struct {
	Enabled            bool    `json:"enabled"`
	TargetSurface      string  `json:"target_surface,omitempty"` // off | external_api | full_panel
	AssignmentMode     string  `json:"assignment_mode"`          // dynamic | reserved
	ReservedEndpointID *string `json:"reserved_endpoint_id,omitempty"`
	ExpiresIn          string  `json:"expires_in,omitempty"`
}

func (c *Container) resolveControlPlaneListenAddr(surface string) string {
	if surface == "full_panel" {
		raw := strings.TrimSpace(c.Cfg.PanelListen)
		if raw == "" {
			return "127.0.0.1:8080"
		}
		if strings.HasPrefix(raw, ":") {
			return "127.0.0.1" + raw
		}
		host, portStr, err := net.SplitHostPort(raw)
		if err == nil && (host == "" || host == "0.0.0.0" || host == "::") {
			return net.JoinHostPort("127.0.0.1", portStr)
		}
		return raw
	}
	raw := strings.TrimSpace(c.Cfg.ExternalAPIListen)
	if raw == "" {
		return "127.0.0.1:8081"
	}
	if strings.HasPrefix(raw, ":") {
		return "127.0.0.1" + raw
	}
	return raw
}

func (c *Container) UpdateExternalAPITunnel(ctx context.Context, in UpdateExternalAPITunnelInput) (*domain.ExternalAPITunnel, error) {
	rawSurface := strings.ToLower(strings.TrimSpace(in.TargetSurface))
	enabled := in.Enabled
	surface := "external_api"
	switch rawSurface {
	case "off":
		enabled = false
	case "full_panel":
		surface = "full_panel"
	case "external_api":
		surface = "external_api"
	}

	if exp := strings.TrimSpace(in.ExpiresIn); exp != "" {
		switch exp {
		case "1h", "3h", "6h", "12h", "24h", "3d", "7d":
		default:
			if d, err := time.ParseDuration(exp); err != nil || d < time.Minute || d > 7*24*time.Hour {
				return nil, domain.ErrValidation("公開期限は 1m〜7d の範囲（例: 1h, 24h, 7d）で指定してください。", nil)
			}
		}
	}

	mode := strings.ToLower(strings.TrimSpace(in.AssignmentMode))
	if mode != "reserved" {
		mode = "dynamic"
	}

	listenAddr := c.resolveControlPlaneListenAddr(surface)

	err := c.Store.WithTx(ctx, func(tx repository.Store) error {
		cur, err := tx.Proxlane().GetExternalAPITunnel(ctx)
		if err != nil {
			return err
		}
		prevSurface := cur.TargetSurface
		if rawSurface != "" && rawSurface != "off" {
			cur.TargetSurface = surface
		} else if cur.TargetSurface == "" {
			cur.TargetSurface = "external_api"
		}
		listenAddr = c.resolveControlPlaneListenAddr(cur.TargetSurface)

		cur.Enabled = enabled
		cur.AssignmentMode = mode
		cur.ExpiresIn = strings.TrimSpace(in.ExpiresIn)
		cur.LocalListenAddr = listenAddr
		if prevSurface != cur.TargetSurface {
			cur.PublicURL = ""
		}

		if mode == "reserved" && in.ReservedEndpointID != nil && *in.ReservedEndpointID != "" {
			ep, epErr := tx.Proxlane().GetReservedEndpointByID(ctx, *in.ReservedEndpointID)
			if epErr != nil {
				return domain.ErrNotFound("予約HTTPエンドポイント")
			}
			if ep.Protocol != "http" {
				return domain.ErrValidation("パネル・外部API公開には HTTP プロトコルの予約エンドポイントを指定してください。", nil)
			}
			if ep.AssignedServerID != nil && *ep.AssignedServerID != "__external_api__" {
				return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "この予約エンドポイントは既に使用中です。", nil)
			}
			cur.ReservedEndpointID = &ep.ID
		}

		if enabled {
			pseudoPorts := []domain.ServerPort{{Protocol: "http", TunnelEnabled: true}}
			if err := c.validateTunnelQuotaTx(ctx, tx, "__external_api__", pseudoPorts); err != nil {
				return err
			}

			if mode == "reserved" && cur.ReservedEndpointID == nil {
				freeEp, freeErr := tx.Proxlane().FindFirstFreeReservedEndpoint(ctx, "http")
				if freeErr != nil {
					return domain.ErrConflict("PROXLANE_RESERVED_SLOT_EXHAUSTED", "利用可能な予約HTTPエンドポイントの空き枠がありません（Proxlaneダッシュボードで予約して同期するか、動的モードを選択してください）。", nil)
				}
				cur.ReservedEndpointID = &freeEp.ID
			}
			if mode != "reserved" {
				cur.ReservedEndpointID = nil
			}
			cur.TunnelStatus = domain.TunnelStatusStarting
		} else {
			if mode != "reserved" {
				cur.ReservedEndpointID = nil
			}
			cur.TunnelStatus = domain.TunnelStatusStopped
			cur.PublicURL = ""
			cur.LastErrorCode = ""
			cur.LastErrorMessage = ""
		}

		return tx.Proxlane().SaveExternalAPITunnel(ctx, cur)
	})
	if err != nil {
		return nil, err
	}

	c.ReconcileExternalAPITunnel(ctx)
	out, err := c.Store.Proxlane().GetExternalAPITunnel(ctx)
	if err == nil && out != nil {
		out.LocalListenAddr = c.resolveControlPlaneListenAddr(out.TargetSurface)
	}
	return out, err
}

func (c *Container) ReconcileExternalAPITunnel(ctx context.Context) {
	if c.ExtTunnelSup == nil {
		return
	}
	extTun, err := c.Store.Proxlane().GetExternalAPITunnel(ctx)
	if err != nil || !extTun.Enabled {
		c.ExtTunnelSup.Stop("__external_api__")
		_ = c.Store.Proxlane().UpdateExternalAPITunnelRuntime(ctx, domain.TunnelStatusStopped, "", "", "")
		return
	}

	listenAddr := c.resolveControlPlaneListenAddr(extTun.TargetSurface)
	host, portStr, splitErr := net.SplitHostPort(listenAddr)
	if splitErr != nil || host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	portNum, _ := strconv.Atoi(portStr)
	if portNum <= 0 {
		if extTun.TargetSurface == "full_panel" {
			portNum = 8080
		} else {
			portNum = 8081
		}
	}

	spec := nodegateway.TunnelPortSpec{
		PortKey:       "external-api",
		Protocol:      "http",
		ContainerPort: portNum,
		ExpiresIn:     extTun.ExpiresIn,
		Enabled:       true,
	}
	if extTun.AssignmentMode == "reserved" && extTun.ReservedEndpointID != nil {
		if ep, epErr := c.Store.Proxlane().GetReservedEndpointByID(ctx, *extTun.ReservedEndpointID); epErr == nil {
			spec.Subdomain = ep.Subdomain
		}
	}

	token, _ := c.GetProxlanePlainToken(ctx)
	_ = c.ExtTunnelSup.Sync("__external_api__", host, token, []nodegateway.TunnelPortSpec{spec})
}

// RunProxlaneDoctor performs a live multi-point health diagnostic of the Proxlane CLI, Token, Relay API, Quota, and External API Tunnel.
func (c *Container) RunProxlaneDoctor(ctx context.Context) (*domain.ProxlaneDoctorReport, error) {
	rep := &domain.ProxlaneDoctorReport{
		CheckedAt:         domain.NowUTC(),
		CLIVersion:        c.Cfg.ProxlaneCLIVersion,
		CLIDetected:       c.Cfg.ProxlaneCLIVersion != "" && c.Cfg.ProxlaneCLIVersion != "not-detected",
		ExternalAPIListen: c.Cfg.ExternalAPIListen,
		SummaryStatus:     "healthy",
		Checks:            make([]domain.ProxlaneDoctorCheck, 0, 5),
	}

	if rep.CLIDetected {
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Proxlane CLI Binary",
			Status: "pass",
			Detail: "Detected (" + rep.CLIVersion + ")",
		})
	} else {
		rep.SummaryStatus = "error"
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Proxlane CLI Binary",
			Status: "fail",
			Detail: "proxlane executable not found in PATH",
		})
	}

	token, _ := c.GetProxlanePlainToken(ctx)
	rep.TokenConfigured = token != ""
	if !rep.TokenConfigured {
		rep.SummaryStatus = "warning"
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Automation Token",
			Status: "warn",
			Detail: "PROXLANE_AGENT_TOKEN is not configured yet",
		})
		return rep, nil
	}

	start := time.Now()
	remoteOv, apiErr := c.PxClient.GetOverview(ctx, token)
	rep.APILatencyMs = time.Since(start).Milliseconds()
	if apiErr != nil {
		rep.SummaryStatus = "error"
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Proxlane Control API (/api/v1/agent/overview)",
			Status: "fail",
			Detail: apiErr.Error(),
		})
	} else {
		rep.APIReachable = true
		rep.PlanName = remoteOv.Account.Plan
		apiSt := "pass"
		if remoteOv.Account.Status == "suspended" {
			apiSt = "fail"
			rep.SummaryStatus = "error"
		}
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Proxlane Control API (/api/v1/agent/overview)",
			Status: apiSt,
			Detail: fmt.Sprintf("Authenticated (plan=%s, status=%s, latency=%dms)", strings.ToUpper(remoteOv.Account.Plan), remoteOv.Account.Status, rep.APILatencyMs),
		})
	}

	ov, _ := c.GetProxlaneOverview(ctx, true)
	if ov != nil {
		rep.QuotaHealthy = ov.AvailableTunnels > 0
		qStatus := "pass"
		if ov.AvailableTunnels == 0 {
			qStatus = "warn"
			if rep.SummaryStatus == "healthy" {
				rep.SummaryStatus = "warning"
			}
		}
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Tunnel Slot Headroom",
			Status: qStatus,
			Detail: fmt.Sprintf("Active %d / %d (Panel: %d, External: %d, Available: %d)", ov.UsedTunnelsTotal, ov.MaxTunnels, ov.UsedTunnelsPanel, ov.ExternalActiveTunnels, ov.AvailableTunnels),
		})

		bwPct := int64(0)
		if ov.BandwidthLimitBytes > 0 {
			bwPct = (ov.BandwidthUsedBytes * 100) / ov.BandwidthLimitBytes
		}
		rep.BandwidthHealthy = bwPct < 100
		bwStatus := "pass"
		if bwPct >= 100 {
			bwStatus = "fail"
			rep.SummaryStatus = "error"
		} else if bwPct >= 80 {
			bwStatus = "warn"
			if rep.SummaryStatus == "healthy" {
				rep.SummaryStatus = "warning"
			}
		}
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Monthly Transfer Quota",
			Status: bwStatus,
			Detail: fmt.Sprintf("%d%% used", bwPct),
		})

		if ov.ExternalAPITunnel != nil {
			rep.ExternalAPITunnel = ov.ExternalAPITunnel.TunnelStatus
			extDetail := "Disabled (LAN / private access only)"
			extSt := "pass"
			if ov.ExternalAPITunnel.Enabled {
				surfLabel := "External API Only"
				if ov.ExternalAPITunnel.TargetSurface == "full_panel" {
					surfLabel = "Full Web Panel"
				}
				if ov.ExternalAPITunnel.TunnelStatus == domain.TunnelStatusConnected {
					extDetail = fmt.Sprintf("Connected [%s] (%s -> %s)", surfLabel, ov.ExternalAPITunnel.PublicURL, ov.ExternalAPITunnel.LocalListenAddr)
				} else if ov.ExternalAPITunnel.TunnelStatus == domain.TunnelStatusError {
					extSt = "fail"
					rep.SummaryStatus = "error"
					extDetail = "Error: " + ov.ExternalAPITunnel.LastErrorMessage
				} else {
					extDetail = fmt.Sprintf("State [%s]: %s", surfLabel, ov.ExternalAPITunnel.TunnelStatus)
				}
			}
			rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
				Name:   "Control-Plane HTTP Tunnel",
				Status: extSt,
				Detail: extDetail,
			})
		}
	}

	return rep, nil
}

// validateTunnelQuotaTx checks Proxlane plan constraints (concurrent & per-protocol limits) inside a repository transaction.
func (c *Container) validateTunnelQuotaTx(ctx context.Context, tx repository.Store, excludeTargetID string, ports []domain.ServerPort) error {
	enabledCount := 0
	needsUDP := false
	reqByProto := map[string]int{}
	for _, p := range ports {
		if p.TunnelEnabled {
			enabledCount++
			proto := strings.ToLower(strings.TrimSpace(p.Protocol))
			reqByProto[proto]++
			if proto == "udp" {
				needsUDP = true
			}
		}
	}
	if enabledCount == 0 {
		return nil
	}

	cfg, err := tx.Proxlane().GetConfig(ctx)
	if err != nil {
		return err
	}
	if cfg.AgentTokenEnc == "" {
		return domain.NewError(409, "PROXLANE_UNCONFIGURED", "外部公開を有効にするには、管理画面で Proxlane Automation Token を連携してください。", nil)
	}
	if cfg.AccountStatus == "suspended" {
		return domain.NewError(403, "PROXLANE_ACCOUNT_SUSPENDED", "Proxlane アカウントが停止中 (ACCOUNT_SUSPENDED) のため公開を開始できません。", nil)
	}
	if needsUDP && !cfg.UDPAllowed {
		return domain.NewError(422, "PROXLANE_UDP_NOT_ALLOWED", "連携中の Proxlane 契約では UDP トンネルを利用できません。", nil)
	}

	activeOther, err := tx.Proxlane().CountActiveTunnelsInPanel(ctx, excludeTargetID)
	if err != nil {
		return err
	}
	totalAfter := activeOther + cfg.ExternalActiveTunnels + enabledCount
	if cfg.MaxConcurrentTunnels > 0 && totalAfter > cfg.MaxConcurrentTunnels {
		return domain.ErrConflict("PROXLANE_QUOTA_EXCEEDED", "Proxlane の同時トンネル上限に達しているため公開枠を確保できません。", map[string]any{
			"limit":     cfg.MaxConcurrentTunnels,
			"active":    activeOther + cfg.ExternalActiveTunnels,
			"requested": enabledCount,
		})
	}

	if len(cfg.ProtocolLimits) > 0 {
		panelByProto, err := tx.Proxlane().CountActiveTunnelsByProtocolInPanel(ctx, excludeTargetID)
		if err != nil {
			return err
		}
		for proto, reqCnt := range reqByProto {
			limit, hasLimit := cfg.ProtocolLimits[proto]
			if !hasLimit {
				continue
			}
			protoActive := panelByProto[proto] + cfg.ExternalByProtocol[proto]
			if protoActive+reqCnt > limit {
				return domain.ErrConflict("PROXLANE_PROTOCOL_QUOTA_EXCEEDED", fmt.Sprintf("Proxlane の %s プロトコル別トンネル上限 (%d枠) に達しています。", strings.ToUpper(proto), limit), map[string]any{
					"protocol":  proto,
					"limit":     limit,
					"active":    protoActive,
					"requested": reqCnt,
				})
			}
		}
	}
	return nil
}
