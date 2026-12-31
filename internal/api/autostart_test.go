package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/api"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

type bootGateway struct {
	nodegateway.NodeGateway
	starts map[string]int
}

func (g *bootGateway) DeployServer(_ context.Context, _ string, req nodegateway.DeployRequest) error {
	if req.StartAfterDeploy {
		return fmt.Errorf("start_on_completion=false was ignored")
	}
	return nil
}

func (g *bootGateway) PowerAction(_ context.Context, _, serverID, action string, spec *nodegateway.DeployRequest) error {
	if action != "start" || spec == nil || spec.RunInstaller || !spec.StartAfterDeploy {
		return fmt.Errorf("unexpected boot action %q", action)
	}
	g.starts[serverID]++
	return nil
}

func TestServerBootAutoStart(t *testing.T) {
	ctx := t.Context()
	store, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "boot.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	gateway := &bootGateway{starts: map[string]int{}}
	panel := service.NewContainer(service.Config{AllInOne: true}, store, nil, nil, gateway, nil, nil)
	local, err := panel.Bootstrap(ctx)
	if err != nil {
		t.Fatal(err)
	}
	owner, _, _, err := panel.InitializeSetup(ctx, service.SetupInitInput{Username: "owner", Password: "TestPass123!"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	_, key, err := panel.CreateExternalAPIKey(ctx, "provision", []string{domain.ScopeServersWrite}, nil, &owner.ID)
	if err != nil {
		t.Fatal(err)
	}
	router := api.NewRouter(panel)
	create := func(name, status string, autoStart *bool) string {
		t.Helper()
		input := map[string]any{
			"name":                name,
			"owner_user_id":       owner.ID,
			"template_slug":       "minecraft-java-paper",
			"variables":           map[string]string{"EULA": "true"},
			"tunnel":              map[string]bool{"enabled": false},
			"start_on_completion": false,
		}
		if autoStart != nil {
			input["auto_start"] = *autoStart
		}
		body, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/external/v1/servers", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+key)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != http.StatusAccepted {
			t.Fatalf("%s: %d %s", name, w.Code, w.Body.String())
		}
		var srv domain.Server
		if err := json.Unmarshal(w.Body.Bytes(), &srv); err != nil {
			t.Fatal(err)
		}
		if srv.AutoStart != (autoStart == nil || *autoStart) {
			t.Fatalf("%s: auto_start=%v", name, srv.AutoStart)
		}
		if err := store.Servers().UpdateStatus(ctx, srv.ID, status, ""); err != nil {
			t.Fatal(err)
		}
		return srv.ID
	}

	var enabled []string
	for _, status := range []string{domain.ServerStatusRunning, domain.ServerStatusStopped, domain.ServerStatusStarting, domain.ServerStatusStopping, domain.ServerStatusCrashed} {
		enabled = append(enabled, create(status, status, nil))
	}
	disabled := create("disabled", domain.ServerStatusStarting, new(false))
	suspended := create("suspended", domain.ServerStatusStopped, new(true))
	if err := store.Servers().UpdateSuspension(ctx, suspended, true, "billing"); err != nil {
		t.Fatal(err)
	}
	create("installing", domain.ServerStatusInstalling, nil)
	create("failed", domain.ServerStatusInstallFailed, nil)

	panel.ReconcileAutoStartServers(ctx)
	panel.ReconcileAutoStartServers(ctx)
	if len(gateway.starts) != len(enabled) {
		t.Fatalf("unexpected boot requests: %v", gateway.starts)
	}
	for _, id := range enabled {
		if gateway.starts[id] != 1 {
			t.Fatalf("expected one boot request for %s, got %d", id, gateway.starts[id])
		}
	}
	if srv, err := store.Servers().GetByID(ctx, disabled); err != nil || srv.AutoStart || srv.Status != domain.ServerStatusStopped {
		t.Fatalf("opted-out transition was not cleared: %v", err)
	}

	if err := store.Nodes().UpdateStatus(ctx, local.ID, "offline", "", domain.NowUTC()); err != nil {
		t.Fatal(err)
	}
	// A new panel process must leave a disconnected agent alone.
	reboot := &service.Container{Store: store, Gateway: gateway}
	reboot.ReconcileAutoStartServers(ctx)
	for _, id := range enabled {
		if gateway.starts[id] != 1 {
			t.Fatalf("unexpected power request for offline node: %s", id)
		}
	}
}
