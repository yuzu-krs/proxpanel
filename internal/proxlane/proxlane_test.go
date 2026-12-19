package proxlane_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/agent/tunnel"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
)

func TestMockServerAndClientOverviewAndYAML(t *testing.T) {
	mock := proxlane.NewMockServer()
	mock.SetActiveTunnelsForToken("pxl_plus_demo_token_1234", []proxlane.RemoteActiveTunnel{
		{
			ID:          "tun_01",
			Protocol:    "tcp",
			PublicURL:   "tcp://mc-lobby.tcp.proxlane.com:12001",
			Hostname:    "mc-lobby.tcp.proxlane.com",
			RemotePort:  12001,
			ProfileName: "proxpanel-srv1/game-primary",
			ConnectedAt: "2026-12-20T00:00:00.000Z",
		},
	})
	srv := httptest.NewServer(mock.Handler())
	defer srv.Close()

	client := proxlane.NewClient(srv.URL, srv.Client())
	ctx := context.Background()

	ov, err := client.GetOverview(ctx, "pxl_plus_demo_token_1234")
	if err != nil {
		t.Fatalf("get overview: %v", err)
	}
	if ov.Account.Plan != "plus" ||
		ov.Limits.ConcurrentTunnels != 3 ||
		ov.Limits.ProtocolTunnels["tcp"] != 3 ||
		ov.Limits.ReservedHTTP != 1 ||
		len(ov.ReservedEndpoints) != 2 ||
		len(ov.ActiveTunnels) != 1 ||
		ov.ActiveTunnels[0].ProfileName != "proxpanel-srv1/game-primary" {
		t.Fatalf("unexpected overview: %+v", ov)
	}

	// Verify 403 ACCOUNT_SUSPENDED maps to PROXLANE_ACCOUNT_SUSPENDED
	_, suspErr := client.GetOverview(ctx, "pxl_plus_suspended_token")
	var appErr *domain.AppError
	if !errors.As(suspErr, &appErr) || appErr.HTTPStatus != http.StatusForbidden || appErr.Code != "PROXLANE_ACCOUNT_SUSPENDED" {
		t.Fatalf("expected 403 PROXLANE_ACCOUNT_SUSPENDED, got %v", suspErr)
	}

	// Verify exact upstream agent-integration.md JSON payload unmarshals losslessly
	rawUpstreamJSON := `{
	  "account": { "id": "clx123", "plan": "plus", "status": "active" },
	  "limits": {
	    "concurrent_tunnels": 3,
	    "protocol_tunnels": { "http": 3, "tcp": 3, "udp": 3 },
	    "reserved_http": 1,
	    "reserved_tcp": 1,
	    "reserved_udp": 1,
	    "udp_allowed": true,
	    "bandwidth_limit_bytes": 53687091200
	  },
	  "usage": {
	    "active_tunnels_total": 1,
	    "active_tunnels_by_protocol": { "http": 0, "tcp": 1, "udp": 0 },
	    "bandwidth_used_bytes": 15240192000,
	    "bandwidth_by_protocol": { "http": 0, "tcp": 15000000000, "udp": 240192000 },
	    "period_start": "2026-12-01T00:00:00.000Z",
	    "period_resets_at": "2027-01-01T00:00:00.000Z"
	  },
	  "reserved_endpoints": [
	    {
	      "id": "ep_tcp_1",
	      "protocol": "tcp",
	      "subdomain": "mc-lobby",
	      "hostname": "mc-lobby.tcp.proxlane.com",
	      "remote_port": 12001,
	      "public_host": "mc-lobby.tcp.proxlane.com",
	      "custom_domain": false,
	      "verified": true,
	      "in_use": true
	    }
	  ],
	  "active_tunnels": [
	    {
	      "id": "tun_abc",
	      "protocol": "tcp",
	      "public_url": "tcp://mc-lobby.tcp.proxlane.com:12001",
	      "hostname": "mc-lobby.tcp.proxlane.com",
	      "remote_port": 12001,
	      "profile_name": "proxpanel-srv1/game-primary",
	      "connected_at": "2026-12-20T00:00:00.000Z"
	    }
	  ]
	}`
	var parsed proxlane.OverviewResponse
	if err := json.Unmarshal([]byte(rawUpstreamJSON), &parsed); err != nil {
		t.Fatalf("unmarshal upstream overview json: %v", err)
	}
	if parsed.ReservedEndpoints[0].Hostname != "mc-lobby.tcp.proxlane.com" || !parsed.ReservedEndpoints[0].IsVerified() || !parsed.ReservedEndpoints[0].InUse {
		t.Fatalf("unexpected parsed reserved endpoint: %+v", parsed.ReservedEndpoints[0])
	}

	// Verify strict proxlane.yml protocol field sanitization:
	// - subdomain stripped on udp
	// - remote-port stripped on http
	yml, err := proxlane.RenderYAML("srv-123", proxlane.FileConfig{
		Tunnels: map[string]proxlane.TunnelEntry{
			"game": {
				Protocol:   "tcp",
				Local:      "172.30.0.11:25565",
				Subdomain:  "mc-lobby",
				RemotePort: 12001,
				ExpiresIn:  "3h",
			},
			"voice": {
				Protocol:   "udp",
				Local:      "172.30.0.11:24454",
				Subdomain:  "must-be-stripped-on-udp",
				RemotePort: 22001,
			},
			"extapi": {
				Protocol:   "http",
				Local:      "127.0.0.1:8081",
				Subdomain:  "panel-ext-api",
				RemotePort: 443, // must be stripped on http
			},
		},
	})
	if err != nil {
		t.Fatalf("render yaml: %v", err)
	}
	ymlStr := string(yml)
	if !strings.Contains(ymlStr, "172.30.0.11:25565") || !strings.Contains(ymlStr, "remote-port: 12001") || !strings.Contains(ymlStr, "expires-in: 3h") {
		t.Fatalf("unexpected rendered yaml:\n%s", ymlStr)
	}
	if strings.Contains(ymlStr, "must-be-stripped-on-udp") || strings.Contains(ymlStr, "remote-port: 443") {
		t.Fatalf("expected invalid per-protocol fields to be stripped:\n%s", ymlStr)
	}

	// Verify all finalized Proxlane CLI error codes are classified as non-retryable fatal errors
	fatalCodes := []string{
		"PLAN_ACTIVE_TUNNEL_LIMIT",
		"PLAN_PROTOCOL_TUNNEL_LIMIT",
		"PLAN_UDP_UNAVAILABLE",
		"PLAN_TRANSFER_LIMIT",
		"PLAN_FIXED_TCP_PORT_UNAVAILABLE",
		"PLAN_FIXED_UDP_PORT_UNAVAILABLE",
		"ENDPOINT_TCP_PORT_NOT_RESERVED",
		"ENDPOINT_UDP_PORT_NOT_RESERVED",
		"ENDPOINT_TCP_SUBDOMAIN_NOT_RESERVED",
		"TCP_SUBDOMAIN_PORT_MISMATCH",
		"AUTH_INVALID_TOKEN",
		"AUTH_REVOKED_TOKEN",
		"CREDENTIAL_REVOKED",
		"ACCOUNT_SUSPENDED",
	}
	for _, code := range fatalCodes {
		if !tunnel.IsFatalTunnelError(code) {
			t.Fatalf("expected %s to be fatal non-retryable error", code)
		}
	}
}
