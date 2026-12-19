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
		Configured:           cfg.AgentTokenEnc != "",
		PlanName:             cfg.PlanName,
		SyncStatus:           cfg.SyncStatus,
		UDPAllowed:           cfg.UDPAllowed,
		UsedTunnelsPanel:     usedPanel,
		UsedTunnelsTotal:     usedTotal,
		MaxTunnels:           cfg.MaxConcurrentTunnels,
		AvailableTunnels:     avail,
		AssignedReservedHTTP: assignedHTTP,
		MaxReservedHTTP:      cfg.MaxReservedHTTP,
		AssignedReservedTCP:  assignedTCP,
		MaxReservedTCP:       cfg.MaxReservedTCP,
		AssignedReservedUDP:  assignedUDP,
		MaxReservedUDP:       cfg.MaxReservedUDP,
		BandwidthUsedBytes:   cfg.BandwidthUsedBytes,
		BandwidthLimitBytes:  cfg.BandwidthLimitBytes,
		CLIVersion:           c.Cfg.ProxlaneCLIVersion,
		MockMode:             c.Cfg.MockProxlane,
		LastSyncedAt:         cfg.LastSyncedAt,
	}

	if includeAdminDetails {
		ov.TokenMasked = cfg.TokenMasked
		if extTun, err := c.Store.Proxlane().GetExternalAPITunnel(ctx); err == nil {
			if c.Cfg.ExternalAPIListen != "" {
				extTun.LocalListenAddr = c.Cfg.ExternalAPIListen
			}
			ov.ExternalAPITunnel = extTun
		}
		ov.ActiveSessions = c.collectTunnelSessions(ctx, ov.ExternalAPITunnel)
	}
	eps, err := c.Store.Proxlane().ListReservedEndpoints(ctx)
	if err == nil {
		ov.ReservedEndpoints = eps
	}
	return ov, nil
}

func (c *Container) collectTunnelSessions(ctx context.Context, extTun *domain.ExternalAPITunnel) []domain.ActiveTunnelSession {
	sessions := make([]domain.ActiveTunnelSession, 0)
	if extTun != nil && extTun.Enabled {
		sessions = append(sessions, domain.ActiveTunnelSession{
			Kind:          "external_api",
			TargetID:      "__external_api__",
			TargetName:    "External Provisioning API (/api/external/v1)",
			PortKey:       "external-api",
			Protocol:      "http",
			LocalTarget:   extTun.LocalListenAddr,
			Mode:          extTun.AssignmentMode,
			Status:        extTun.TunnelStatus,
			PublicAddress: extTun.PublicURL,
			ErrorMessage:  extTun.LastErrorMessage,
		})
	}

	servers, err := c.Store.Servers().ListAll(ctx)
	if err != nil {
		return sessions
	}
	for _, srv := range servers {
		for _, p := range srv.Ports {
			if !p.TunnelEnabled {
				continue
			}
			sessions = append(sessions, domain.ActiveTunnelSession{
				Kind:          "game_server",
				TargetID:      srv.ID,
				TargetName:    srv.Name,
				PortKey:       p.PortKey,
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
	return sessions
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
		ID:                   "default",
		AgentTokenEnc:        enc,
		TokenMasked:          security.MaskSecret(trimmed),
		PlanName:             remoteOv.Account.Plan,
		MaxConcurrentTunnels: remoteOv.Limits.ConcurrentTunnels,
		MaxReservedHTTP:      remoteOv.Limits.ReservedHTTP,
		MaxReservedTCP:       remoteOv.Limits.ReservedTCP,
		MaxReservedUDP:       remoteOv.Limits.ReservedUDP,
		UDPAllowed:           remoteOv.Limits.UDPAllowed,
		BandwidthUsedBytes:   remoteOv.Usage.BandwidthUsedBytes,
		BandwidthLimitBytes:  remoteOv.Limits.BandwidthLimitBytes,
		SyncStatus:           "synced",
		LastSyncedAt:         &now,
	}

	domainEps := make([]domain.ReservedEndpoint, 0, len(remoteOv.ReservedEndpoints))
	for _, re := range remoteOv.ReservedEndpoints {
		domainEps = append(domainEps, domain.ReservedEndpoint{
			RemoteEndpointID: re.ID,
			Protocol:         re.Protocol,
			Subdomain:        re.Subdomain,
			RemotePort:       re.RemotePort,
			PublicHost:       re.PublicHost,
			SyncedAt:         now,
		})
	}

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
		if errors.As(syncErr, &appErr) && appErr.Code == "PROXLANE_AUTH_INVALID" {
			cfg.SyncStatus = "auth_error"
		} else {
			cfg.SyncStatus = "degraded"
		}
		_ = c.Store.Proxlane().SaveConfig(ctx, cfg)
		return c.GetProxlaneOverview(ctx, true)
	}

	now := domain.NowUTC()
	cfg.PlanName = remoteOv.Account.Plan
	cfg.MaxConcurrentTunnels = remoteOv.Limits.ConcurrentTunnels
	cfg.MaxReservedHTTP = remoteOv.Limits.ReservedHTTP
	cfg.MaxReservedTCP = remoteOv.Limits.ReservedTCP
	cfg.MaxReservedUDP = remoteOv.Limits.ReservedUDP
	cfg.UDPAllowed = remoteOv.Limits.UDPAllowed
	cfg.BandwidthUsedBytes = remoteOv.Usage.BandwidthUsedBytes
	cfg.BandwidthLimitBytes = remoteOv.Limits.BandwidthLimitBytes
	cfg.SyncStatus = "synced"
	cfg.LastSyncedAt = &now

	domainEps := make([]domain.ReservedEndpoint, 0, len(remoteOv.ReservedEndpoints))
	for _, re := range remoteOv.ReservedEndpoints {
		domainEps = append(domainEps, domain.ReservedEndpoint{
			RemoteEndpointID: re.ID,
			Protocol:         re.Protocol,
			Subdomain:        re.Subdomain,
			RemotePort:       re.RemotePort,
			PublicHost:       re.PublicHost,
			SyncedAt:         now,
		})
	}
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
		ID:         "default",
		PlanName:   "unconfigured",
		SyncStatus: "unconfigured",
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
	ep := &domain.ReservedEndpoint{
		RemoteEndpointID: remoteEp.ID,
		Protocol:         remoteEp.Protocol,
		Subdomain:        remoteEp.Subdomain,
		RemotePort:       remoteEp.RemotePort,
		PublicHost:       remoteEp.PublicHost,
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

// --- Dedicated External API Proxlane HTTP Tunnel ---

type UpdateExternalAPITunnelInput struct {
	Enabled            bool    `json:"enabled"`
	AssignmentMode     string  `json:"assignment_mode"` // dynamic | reserved
	ReservedEndpointID *string `json:"reserved_endpoint_id,omitempty"`
}

func (c *Container) UpdateExternalAPITunnel(ctx context.Context, in UpdateExternalAPITunnelInput) (*domain.ExternalAPITunnel, error) {
	listenAddr := c.Cfg.ExternalAPIListen
	if listenAddr == "" {
		listenAddr = "127.0.0.1:8081"
	}

	mode := strings.ToLower(strings.TrimSpace(in.AssignmentMode))
	if mode != "reserved" {
		mode = "dynamic"
	}

	err := c.Store.WithTx(ctx, func(tx repository.Store) error {
		cur, err := tx.Proxlane().GetExternalAPITunnel(ctx)
		if err != nil {
			return err
		}
		cur.Enabled = in.Enabled
		cur.AssignmentMode = mode
		cur.LocalListenAddr = listenAddr

		if in.Enabled {
			// Check concurrent tunnel slot availability (1 HTTP tunnel slot)
			pseudoPorts := []domain.ServerPort{{Protocol: "http", TunnelEnabled: true}}
			if err := c.validateTunnelQuotaTx(ctx, tx, "__external_api__", pseudoPorts); err != nil {
				return err
			}

			if mode == "reserved" {
				if in.ReservedEndpointID != nil && *in.ReservedEndpointID != "" {
					ep, epErr := tx.Proxlane().GetReservedEndpointByID(ctx, *in.ReservedEndpointID)
					if epErr != nil {
						return domain.ErrNotFound("予約HTTPエンドポイント")
					}
					if ep.Protocol != "http" {
						return domain.ErrValidation("外部APIトンネルには HTTP プロトコルの予約エンドポイントを指定してください。", nil)
					}
					if ep.AssignedServerID != nil && *ep.AssignedServerID != "__external_api__" {
						return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "この予約エンドポイントは既に使用中です。", nil)
					}
					cur.ReservedEndpointID = &ep.ID
				} else {
					// Keep existing if already HTTP, else find free HTTP endpoint
					if cur.ReservedEndpointID == nil {
						freeEp, freeErr := tx.Proxlane().FindFirstFreeReservedEndpoint(ctx, "http")
						if freeErr != nil {
							return domain.ErrConflict("PROXLANE_RESERVED_SLOT_EXHAUSTED", "利用可能な予約HTTPエンドポイントの空き枠がありません（先にHTTP枠を予約するか動的モードを選択してください）。", nil)
						}
						cur.ReservedEndpointID = &freeEp.ID
					}
				}
			} else {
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
	return c.Store.Proxlane().GetExternalAPITunnel(ctx)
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

	listenAddr := c.Cfg.ExternalAPIListen
	if listenAddr == "" {
		listenAddr = extTun.LocalListenAddr
	}
	host, portStr, splitErr := net.SplitHostPort(listenAddr)
	if splitErr != nil || host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	portNum, _ := strconv.Atoi(portStr)
	if portNum <= 0 {
		portNum = 8081
	}

	spec := nodegateway.TunnelPortSpec{
		PortKey:       "external-api",
		Protocol:      "http",
		ContainerPort: portNum,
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
			Name:   "Proxlane Control API",
			Status: "fail",
			Detail: apiErr.Error(),
		})
	} else {
		rep.APIReachable = true
		rep.PlanName = remoteOv.Account.Plan
		rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
			Name:   "Proxlane Control API",
			Status: "pass",
			Detail: fmt.Sprintf("Authenticated (plan=%s, latency=%dms)", strings.ToUpper(remoteOv.Account.Plan), rep.APILatencyMs),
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
			Detail: fmt.Sprintf("Active %d / %d (Available: %d)", ov.UsedTunnelsTotal, ov.MaxTunnels, ov.AvailableTunnels),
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
				if ov.ExternalAPITunnel.TunnelStatus == domain.TunnelStatusConnected {
					extDetail = "Connected (" + ov.ExternalAPITunnel.PublicURL + " -> " + ov.ExternalAPITunnel.LocalListenAddr + ")"
				} else if ov.ExternalAPITunnel.TunnelStatus == domain.TunnelStatusError {
					extSt = "fail"
					rep.SummaryStatus = "error"
					extDetail = "Error: " + ov.ExternalAPITunnel.LastErrorMessage
				} else {
					extDetail = "State: " + ov.ExternalAPITunnel.TunnelStatus
				}
			}
			rep.Checks = append(rep.Checks, domain.ProxlaneDoctorCheck{
				Name:   "External Provisioning API Tunnel",
				Status: extSt,
				Detail: extDetail,
			})
		}
	}

	return rep, nil
}

// validateTunnelQuotaTx checks Proxlane plan constraints inside a repository transaction to prevent quota races.
func (c *Container) validateTunnelQuotaTx(ctx context.Context, tx repository.Store, excludeTargetID string, ports []domain.ServerPort) error {
	enabledCount := 0
	needsUDP := false
	for _, p := range ports {
		if p.TunnelEnabled {
			enabledCount++
			if p.Protocol == "udp" {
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
	if needsUDP && !cfg.UDPAllowed {
		return domain.NewError(422, "PROXLANE_UDP_NOT_ALLOWED", "現在の Proxlane 契約プラン（Free）では UDP トンネルは利用できません。Plus / Pro プランが必要です。", nil)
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
	return nil
}
