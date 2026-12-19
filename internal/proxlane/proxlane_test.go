package proxlane_test

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/proxlane"
)

func TestMockServerAndClientOverviewAndYAML(t *testing.T) {
	mock := proxlane.NewMockServer()
	srv := httptest.NewServer(mock.Handler())
	defer srv.Close()

	client := proxlane.NewClient(srv.URL, srv.Client())
	ctx := context.Background()

	ov, err := client.GetOverview(ctx, "pxl_plus_demo_token_1234")
	if err != nil {
		t.Fatalf("get overview: %v", err)
	}
	if ov.Account.Plan != "plus" || ov.Limits.ConcurrentTunnels != 3 || ov.Limits.ReservedHTTP != 1 || len(ov.ReservedEndpoints) != 2 {
		t.Fatalf("unexpected overview: %+v", ov)
	}

	// Plus already has 1/1 TCP endpoint seeded, so reserving a second TCP endpoint should return 409 conflict.
	if _, err := client.ReserveEndpoint(ctx, "pxl_plus_demo_token_1234", "tcp", "extra"); err == nil {
		t.Fatalf("expected 409 conflict when exceeding Plus TCP slot limit")
	}

	yml, err := proxlane.RenderYAML("srv-123", proxlane.FileConfig{
		Tunnels: map[string]proxlane.TunnelEntry{
			"game": {
				Protocol:   "tcp",
				Local:      "172.30.0.11:25565",
				Subdomain:  "mc-lobby",
				RemotePort: 12001,
				ExpiresIn:  "3h",
			},
		},
	})
	if err != nil {
		t.Fatalf("render yaml: %v", err)
	}
	if !strings.Contains(string(yml), "172.30.0.11:25565") || !strings.Contains(string(yml), "remote-port: 12001") || !strings.Contains(string(yml), "expires-in: 3h") {
		t.Fatalf("unexpected rendered yaml:\n%s", string(yml))
	}
}
