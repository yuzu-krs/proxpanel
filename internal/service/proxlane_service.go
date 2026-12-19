package service

import (
	"context"
	"errors"
	"strings"

	"github.com/yuzu-krs/proxpanel/internal/domain"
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
	assignedTCP, _ := c.Store.Proxlane().CountAssignedReservedByProtocol(ctx, "tcp")
	assignedUDP, _ := c.Store.Proxlane().CountAssignedReservedByProtocol(ctx, "udp")

	usedTotal := usedPanel + cfg.ExternalActiveTunnels
	avail := cfg.MaxConcurrentTunnels - usedTotal
	if avail < 0 {
		avail = 0
	}

	ov := &domain.ProxlaneOverview{
		Configured:          cfg.AgentTokenEnc != "",
		PlanName:            cfg.PlanName,
		SyncStatus:          cfg.SyncStatus,
		UDPAllowed:          cfg.UDPAllowed,
		UsedTunnelsPanel:    usedPanel,
		UsedTunnelsTotal:    usedTotal,
		MaxTunnels:          cfg.MaxConcurrentTunnels,
		AvailableTunnels:    avail,
		AssignedReservedTCP: assignedTCP,
		MaxReservedTCP:      cfg.MaxReservedTCP,
		AssignedReservedUDP: assignedUDP,
		MaxReservedUDP:      cfg.MaxReservedUDP,
		BandwidthUsedBytes:  cfg.BandwidthUsedBytes,
		BandwidthLimitBytes: cfg.BandwidthLimitBytes,
		CLIVersion:          c.Cfg.ProxlaneCLIVersion,
		MockMode:            c.Cfg.MockProxlane,
		LastSyncedAt:        cfg.LastSyncedAt,
	}

	if includeAdminDetails {
		ov.TokenMasked = cfg.TokenMasked
	}
	eps, err := c.Store.Proxlane().ListReservedEndpoints(ctx)
	if err == nil {
		ov.ReservedEndpoints = eps
	}
	return ov, nil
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
			// Degraded mode: preserve cached plan/endpoints so local operations keep working!
			cfg.SyncStatus = "degraded"
		}
		_ = c.Store.Proxlane().SaveConfig(ctx, cfg)
		return c.GetProxlaneOverview(ctx, true)
	}

	now := domain.NowUTC()
	cfg.PlanName = remoteOv.Account.Plan
	cfg.MaxConcurrentTunnels = remoteOv.Limits.ConcurrentTunnels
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
	cfg := &domain.ProxlaneConfig{
		ID:         "default",
		PlanName:   "unconfigured",
		SyncStatus: "unconfigured",
	}
	return c.Store.Proxlane().SaveConfig(ctx, cfg)
}

func (c *Container) ReserveProxlaneEndpoint(ctx context.Context, protocol, subdomain string) (*domain.ReservedEndpoint, error) {
	if protocol != "tcp" && protocol != "udp" {
		return nil, domain.ErrValidation("protocol は tcp または udp を指定してください。", nil)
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
		return domain.ErrConflict("ENDPOINT_ASSIGNED", "サーバーに割り当て中の予約エンドポイントは解放できません。先にサーバーの公開設定を変更してください。", nil)
	}
	if token, _ := c.GetProxlanePlainToken(ctx); token != "" {
		_ = c.PxClient.ReleaseEndpoint(ctx, token, ep.RemoteEndpointID)
	}
	return c.Store.Proxlane().DeleteReservedEndpoint(ctx, id)
}

// validateTunnelQuotaTx checks Proxlane plan constraints inside a repository transaction to prevent quota races.
func (c *Container) validateTunnelQuotaTx(ctx context.Context, tx repository.Store, excludeServerID string, ports []domain.ServerPort) error {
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

	activeOther, err := tx.Proxlane().CountActiveTunnelsInPanel(ctx, excludeServerID)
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
