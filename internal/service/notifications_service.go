package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/security"
)

const discordSettingsKey = "discord_notifications"

type discordStoredSettings struct {
	Enabled       bool     `json:"enabled"`
	WebhookURLEnc string   `json:"webhook_url_enc"`
	WebhookMasked string   `json:"webhook_masked"`
	Events        []string `json:"events"`
}

type DiscordNotificationView struct {
	Enabled         bool     `json:"enabled"`
	Configured      bool     `json:"configured"`
	WebhookMasked   string   `json:"webhook_masked"`
	Events          []string `json:"events"`
	AvailableEvents []string `json:"available_events"`
}

func AllDiscordAlertEvents() []string {
	return []string{
		"server.crashed",
		"backup.completed",
		"proxlane.alert",
	}
}

func (c *Container) loadDiscordStoredSettings(ctx context.Context) discordStoredSettings {
	raw, err := c.Store.Settings().Get(ctx, discordSettingsKey)
	if err != nil || raw == "" {
		return discordStoredSettings{
			Enabled: false,
			Events:  AllDiscordAlertEvents(),
		}
	}
	var st discordStoredSettings
	if json.Unmarshal([]byte(raw), &st) != nil {
		return discordStoredSettings{Events: AllDiscordAlertEvents()}
	}
	if len(st.Events) == 0 {
		st.Events = AllDiscordAlertEvents()
	}
	return st
}

func (c *Container) GetDiscordNotifications(ctx context.Context) (*DiscordNotificationView, error) {
	st := c.loadDiscordStoredSettings(ctx)
	return &DiscordNotificationView{
		Enabled:         st.Enabled,
		Configured:      st.WebhookURLEnc != "",
		WebhookMasked:   st.WebhookMasked,
		Events:          st.Events,
		AvailableEvents: AllDiscordAlertEvents(),
	}, nil
}

type UpdateDiscordNotificationsInput struct {
	Enabled    bool     `json:"enabled"`
	WebhookURL string   `json:"webhook_url"`
	Events     []string `json:"events"`
}

func (c *Container) SaveDiscordNotifications(ctx context.Context, in UpdateDiscordNotificationsInput) (*DiscordNotificationView, error) {
	st := c.loadDiscordStoredSettings(ctx)
	trimmedURL := strings.TrimSpace(in.WebhookURL)
	if trimmedURL != "" {
		if !strings.HasPrefix(trimmedURL, "https://discord.com/api/webhooks/") &&
			!strings.HasPrefix(trimmedURL, "https://discordapp.com/api/webhooks/") &&
			!strings.HasPrefix(trimmedURL, "http://127.0.0.1:") {
			return nil, domain.ErrValidation("有効な Discord Webhook URL (`https://discord.com/api/webhooks/...`) を指定してください。", nil)
		}
		enc, err := c.Cipher.Encrypt(trimmedURL)
		if err != nil {
			return nil, err
		}
		st.WebhookURLEnc = enc
		st.WebhookMasked = security.MaskSecret(trimmedURL)
	}
	if in.Enabled && st.WebhookURLEnc == "" {
		return nil, domain.ErrValidation("通知を有効にするには Discord Webhook URL を入力してください。", nil)
	}
	st.Enabled = in.Enabled
	if len(in.Events) > 0 {
		st.Events = in.Events
	}

	raw, _ := json.Marshal(st)
	if err := c.Store.Settings().Set(ctx, discordSettingsKey, string(raw)); err != nil {
		return nil, err
	}
	return c.GetDiscordNotifications(ctx)
}

func (c *Container) SendDiscordTestNotification(ctx context.Context) error {
	st := c.loadDiscordStoredSettings(ctx)
	if st.WebhookURLEnc == "" {
		return domain.ErrValidation("先に Discord Webhook URL を保存してください。", nil)
	}
	webhookURL, err := c.Cipher.Decrypt(st.WebhookURLEnc)
	if err != nil || webhookURL == "" {
		return errors.New("webhook URL decrypt failed")
	}
	return postDiscordEmbed(ctx, webhookURL, "Proxpanel 通知テスト", "Discord Webhook 通知連携が正常に構成されています。", 0x12b886)
}

// SendDiscordNotification asynchronously sends a rich Discord embed if enabled and subscribed to eventKey.
func (c *Container) SendDiscordNotification(ctx context.Context, eventKey, title, description string, color int) {
	st := c.loadDiscordStoredSettings(ctx)
	if !st.Enabled || st.WebhookURLEnc == "" {
		return
	}
	subscribed := false
	for _, ev := range st.Events {
		if ev == eventKey || ev == "*" {
			subscribed = true
			break
		}
	}
	if !subscribed {
		return
	}
	webhookURL, err := c.Cipher.Decrypt(st.WebhookURLEnc)
	if err != nil || webhookURL == "" {
		return
	}
	go func() {
		bgCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = postDiscordEmbed(bgCtx, webhookURL, title, description, color)
	}()
}

func postDiscordEmbed(ctx context.Context, webhookURL, title, description string, color int) error {
	payload, _ := json.Marshal(map[string]any{
		"username": "Proxpanel",
		"embeds": []map[string]any{
			{
				"title":       title,
				"description": description,
				"color":       color,
				"timestamp":   domain.NowUTC().Format(time.RFC3339),
			},
		},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, webhookURL, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return domain.NewError(502, "DISCORD_WEBHOOK_FAILED", "Discord Webhook への送信に失敗しました。", map[string]any{"cause": err.Error()})
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return domain.NewError(502, "DISCORD_WEBHOOK_HTTP_ERROR", fmt.Sprintf("Discord Webhook が HTTP %d を返しました。", resp.StatusCode), nil)
	}
	return nil
}
