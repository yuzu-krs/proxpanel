package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository"
	"github.com/yuzu-krs/proxpanel/internal/security"
)

// CreateExternalAPIKey issues a scoped Application API Key (`pxp_live_...`) for external billing/storefront integration.
func (c *Container) CreateExternalAPIKey(ctx context.Context, name string, scopes, allowedIPs []string, createdBy *string) (*domain.ExternalAPIKey, string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, "", domain.ErrValidation("APIキー名を入力してください。", nil)
	}
	if len(scopes) == 0 {
		scopes = domain.AllExternalScopes()
	}
	validScopes := map[string]bool{}
	for _, s := range domain.AllExternalScopes() {
		validScopes[s] = true
	}
	for _, sc := range scopes {
		if !validScopes[sc] {
			return nil, "", domain.ErrValidation("不正なスコープが含まれています: "+sc, nil)
		}
	}
	for _, cidrOrIP := range allowedIPs {
		trimmed := strings.TrimSpace(cidrOrIP)
		if trimmed == "" {
			continue
		}
		if strings.Contains(trimmed, "/") {
			if _, _, err := net.ParseCIDR(trimmed); err != nil {
				return nil, "", domain.ErrValidation("不正な CIDR 表記です: "+trimmed, nil)
			}
		} else if net.ParseIP(trimmed) == nil {
			return nil, "", domain.ErrValidation("不正な IP アドレス表記です: "+trimmed, nil)
		}
	}

	plain, prefix, hash, err := security.GenerateRandomToken("pxp_live_", 24)
	if err != nil {
		return nil, "", err
	}
	rec := &domain.ExternalAPIKey{
		Name:       name,
		KeyPrefix:  prefix,
		KeyHash:    hash,
		Scopes:     scopes,
		AllowedIPs: allowedIPs,
		CreatedBy:  createdBy,
	}
	if err := c.Store.APIKeys().Create(ctx, rec); err != nil {
		return nil, "", err
	}
	return rec, plain, nil
}

// AuthenticateExternalKey validates a Bearer `pxp_live_...` key, client IP restriction, and required scope.
func (c *Container) AuthenticateExternalKey(ctx context.Context, rawToken, clientIP, requiredScope string) (*domain.ExternalAPIKey, error) {
	trimmed := strings.TrimSpace(rawToken)
	if !strings.HasPrefix(trimmed, "pxp_live_") && !strings.HasPrefix(trimmed, "pxp_test_") {
		return nil, domain.ErrUnauthorized("有効な外部プロビジョニング API キー（pxp_live_...）を指定してください。")
	}
	rec, err := c.Store.APIKeys().GetByHash(ctx, security.SHA256Hex(trimmed))
	if err != nil {
		if errors.Is(err, domain.ErrNoRows) {
			return nil, domain.ErrUnauthorized("API キーが無効です。")
		}
		return nil, err
	}
	if rec.IsRevoked {
		return nil, domain.ErrUnauthorized("この API キーは失効済みです。")
	}
	if rec.ExpiresAt != nil && rec.ExpiresAt.Before(domain.NowUTC()) {
		return nil, domain.ErrUnauthorized("この API キーは有効期限切れです。")
	}

	if len(rec.AllowedIPs) > 0 {
		ipObj := net.ParseIP(clientIP)
		if ipObj == nil {
			return nil, domain.ErrForbidden("送信元 IP を確認できません。")
		}
		allowed := false
		for _, rule := range rec.AllowedIPs {
			rule = strings.TrimSpace(rule)
			if strings.Contains(rule, "/") {
				if _, ipNet, pErr := net.ParseCIDR(rule); pErr == nil && ipNet.Contains(ipObj) {
					allowed = true
					break
				}
			} else if ipObj.Equal(net.ParseIP(rule)) {
				allowed = true
				break
			}
		}
		if !allowed {
			return nil, domain.ErrForbidden("送信元 IP がこの API キーの許可リストに含まれていません。")
		}
	}

	if requiredScope != "" {
		has := false
		for _, s := range rec.Scopes {
			if s == requiredScope {
				has = true
				break
			}
		}
		if !has {
			return nil, domain.ErrForbidden("この操作に必要な API スコープがありません: " + requiredScope)
		}
	}

	_ = c.Store.APIKeys().TouchLastUsed(ctx, rec.ID, domain.NowUTC())
	return rec, nil
}

// BeginIdempotentRequest reserves the operation before it can have side effects.
// A returned record with status zero belongs to this request.
func (c *Container) BeginIdempotentRequest(ctx context.Context, apiKeyID, idemKey, method, path string, rawBody []byte) (*domain.IdempotencyRecord, error) {
	if idemKey == "" {
		return nil, nil
	}
	now := domain.NowUTC()
	record := &domain.IdempotencyRecord{
		KeyHash:            security.SHA256Hex(apiKeyID + ":" + idemKey),
		APIKeyID:           apiKeyID,
		RequestFingerprint: security.SHA256Hex(method + ":" + path + ":" + string(rawBody)),
		CreatedAt:          now,
		ExpiresAt:          now.Add(24 * time.Hour),
	}
	err := c.Store.WithTx(ctx, func(tx repository.Store) error {
		keys := tx.APIKeys()
		reserved, err := keys.ReserveIdempotency(ctx, record)
		if err != nil || reserved {
			return err
		}
		existing, err := keys.GetIdempotency(ctx, record.KeyHash, now)
		if err != nil {
			return err
		}
		if existing.RequestFingerprint != record.RequestFingerprint {
			return domain.NewError(422, "IDEMPOTENCY_KEY_CONFLICT", "同一の Idempotency-Key で異なるリクエスト内容が送信されました。", nil)
		}
		if existing.ResponseStatus == 0 {
			return domain.ErrConflict("IDEMPOTENCY_IN_PROGRESS", "この Idempotency-Key の処理結果はまだ確定していません。", nil)
		}
		record = existing
		return nil
	})
	return record, err
}

func (c *Container) CompleteIdempotentRequest(ctx context.Context, record *domain.IdempotencyRecord, status int, respBody []byte) error {
	record.ResponseStatus = status
	record.ResponseBodyJSON = string(respBody)
	record.ExpiresAt = domain.NowUTC().Add(24 * time.Hour)
	return c.Store.APIKeys().CompleteIdempotency(ctx, record)
}

// --- Outbound Signed Webhooks ---

func (c *Container) CreateWebhookEndpoint(ctx context.Context, name, targetURL string, events []string) (*domain.WebhookEndpoint, string, error) {
	name = strings.TrimSpace(name)
	targetURL = strings.TrimSpace(targetURL)
	if name == "" || (!strings.HasPrefix(targetURL, "http://") && !strings.HasPrefix(targetURL, "https://")) {
		return nil, "", domain.ErrValidation("有効な通知先名と URL (http/https) を指定してください。", nil)
	}
	if len(events) == 0 {
		events = []string{
			"server.provisioned",
			"server.install_failed",
			"server.tunnel_ready",
			"server.tunnel_error",
			"server.suspended",
			"server.unsuspended",
			"server.deleted",
		}
	}
	plainSecret, _, _, err := security.GenerateRandomToken("whsec_", 24)
	if err != nil {
		return nil, "", err
	}
	encSecret, err := c.Cipher.Encrypt(plainSecret)
	if err != nil {
		return nil, "", err
	}
	ep := &domain.WebhookEndpoint{
		Name:             name,
		TargetURL:        targetURL,
		SigningSecretEnc: encSecret,
		Events:           events,
		IsActive:         true,
	}
	if err := c.Store.Webhooks().CreateEndpoint(ctx, ep); err != nil {
		return nil, "", err
	}
	return ep, plainSecret, nil
}

func (c *Container) DispatchWebhookEvent(ctx context.Context, eventType string, srv *domain.Server, extra map[string]any) {
	endpoints, err := c.Store.Webhooks().ListEndpoints(ctx)
	if err != nil || len(endpoints) == 0 {
		return
	}

	payloadMap := map[string]any{
		"event":     eventType,
		"timestamp": domain.NowUTC().Format(time.RFC3339),
	}
	if srv != nil {
		payloadMap["server"] = map[string]any{
			"id":           srv.ID,
			"external_id":  srv.ExternalID,
			"name":         srv.Name,
			"owner_id":     srv.OwnerID,
			"status":       srv.Status,
			"is_suspended": srv.IsSuspended,
			"ports":        srv.Ports,
		}
	}
	for k, v := range extra {
		payloadMap[k] = v
	}
	rawBody, _ := json.Marshal(payloadMap)

	for _, ep := range endpoints {
		if !ep.IsActive {
			continue
		}
		subscribed := false
		for _, ev := range ep.Events {
			if ev == "*" || ev == eventType {
				subscribed = true
				break
			}
		}
		if !subscribed {
			continue
		}

		deliv := &domain.WebhookDelivery{
			ID:          domain.NewID(),
			EndpointID:  ep.ID,
			EventType:   eventType,
			PayloadJSON: string(rawBody),
			Status:      "pending",
		}
		if err := c.Store.Webhooks().CreateDelivery(ctx, deliv); err != nil {
			continue
		}

		epCopy := ep
		delivCopy := *deliv
		go c.deliverWebhookAsync(epCopy, delivCopy, rawBody)
	}
}

func (c *Container) deliverWebhookAsync(ep domain.WebhookEndpoint, deliv domain.WebhookDelivery, rawBody []byte) {
	secret, err := c.Cipher.Decrypt(ep.SigningSecretEnc)
	if err != nil {
		return
	}
	ts := time.Now().Unix()
	sig := security.SignWebhook(secret, ts, rawBody)

	client := &http.Client{Timeout: 8 * time.Second}
	req, err := http.NewRequest(http.MethodPost, ep.TargetURL, bytes.NewReader(rawBody))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Proxpanel-Event", deliv.EventType)
	req.Header.Set("X-Proxpanel-Delivery", deliv.ID)
	req.Header.Set("X-Proxpanel-Signature", sig)

	resp, doErr := client.Do(req)
	deliv.AttemptCount++
	if doErr == nil {
		deliv.HTTPStatus = resp.StatusCode
		_ = resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			deliv.Status = "delivered"
			_ = c.Store.Webhooks().UpdateDelivery(context.Background(), &deliv)
			return
		}
	}

	deliv.Status = "dead"
	_ = c.Store.Webhooks().UpdateDelivery(context.Background(), &deliv)
}
