package service

import (
	"context"
	"errors"
	"log/slog"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

// LoginStartup is supplied only by a host that can register this installation.
type LoginStartup interface {
	Enabled() (bool, error)
	SetEnabled(bool) error
}

// Register once, after setup, so subsequent starts respect changes made in
// Windows as well as the panel. Never prevent login if Windows denies access.
func (c *Container) InitLoginStartup(ctx context.Context) {
	if c.LoginStartup == nil {
		return
	}
	const initialized = "windows_login_startup_initialized"
	_, err := c.Store.Settings().Get(ctx, initialized)
	if err == nil {
		return
	}
	if !errors.Is(err, domain.ErrNoRows) {
		slog.Warn("Could not read login startup preference", "error", err)
		return
	}
	done, err := c.IsSetupCompleted(ctx)
	if err != nil || !done {
		return
	}
	if err := c.LoginStartup.SetEnabled(true); err != nil {
		slog.Warn("Could not enable Windows login startup", "error", err)
		return
	}
	if err := c.Store.Settings().Set(ctx, initialized, "true"); err != nil {
		slog.Warn("Could not save login startup preference", "error", err)
	}
}
