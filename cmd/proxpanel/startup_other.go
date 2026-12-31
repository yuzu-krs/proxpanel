//go:build !windows

package main

import "github.com/yuzu-krs/proxpanel/internal/service"

func newLoginStartup(_, _, _, _ string) service.LoginStartup {
	return nil
}
