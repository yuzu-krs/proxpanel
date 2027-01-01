package api_test

import (
	"context"
	"errors"
	"path/filepath"
	"runtime"
	"testing"

	agentruntime "github.com/yuzu-krs/proxpanel/internal/agent/runtime"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

type catalogGateway struct {
	nodegateway.NodeGateway
	deployed []nodegateway.DeployRequest
}

func (g *catalogGateway) DeployServer(_ context.Context, _ string, request nodegateway.DeployRequest) error {
	g.deployed = append(g.deployed, request)
	return nil
}

func TestGameTemplatesCanProvision(t *testing.T) {
	ctx := t.Context()
	store, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "games.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	gateway := &catalogGateway{}
	panel := service.NewContainer(service.Config{AllInOne: true, RuntimeName: agentruntime.NewMockRuntime().Name()}, store, nil, nil, gateway, nil, nil)
	if _, err := panel.Bootstrap(ctx); err != nil {
		t.Fatal(err)
	}
	owner, _, _, err := panel.InitializeSetup(ctx, service.SetupInitInput{Username: "owner", Password: "GameTest123!"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	games := []struct {
		slug         string
		dockerOnly   bool
		explicitEULA bool
	}{
		{"minecraft-bedrock", true, true},
		{"terraria", true, false},
		{"factorio", true, false},
		{"luanti", true, false},
		{"openttd", true, false},
		{"teeworlds", true, false},
		{"vintage-story", true, false},
		{"minecraft-java-purpur", false, true},
		{"minecraft-java-mohist", false, true},
	}
	for _, game := range games {
		slug := game.slug
		input := service.CreateServerInput{
			Name: slug, TemplateSlug: slug, OwnerUserID: owner.ID, TunnelEnabled: new(false),
		}
		if game.explicitEULA {
			if _, err := panel.CreateServer(ctx, input); err == nil {
				t.Fatalf("provisioned %s without EULA consent", slug)
			}
			input.Variables = map[string]string{"EULA": "true"}
		}
		server, err := panel.CreateServer(ctx, input)
		if err != nil {
			t.Fatalf("create %s: %v", slug, err)
		}
		request := gateway.deployed[len(gateway.deployed)-1]
		if request.ServerID != server.ID || request.TemplateSpec.Metadata.Slug != slug ||
			!request.RunInstaller || !request.StartAfterDeploy || request.TemplateSpec.Runtime.DockerOnly != game.dockerOnly {
			t.Fatalf("incorrect deployment for %s: %+v", slug, request)
		}
	}
	panel.Cfg.RuntimeName = "host-java-process"
	_, err = panel.CreateServer(ctx, service.CreateServerInput{Name: "unsupported", TemplateSlug: "luanti", OwnerUserID: owner.ID})
	var appErr *domain.AppError
	if !errors.As(err, &appErr) || appErr.Code != "TEMPLATE_RUNTIME_REQUIRED" || len(gateway.deployed) != len(games) {
		t.Fatalf("incompatible runtime was not blocked before deployment: %v", err)
	}
	if runtime.GOOS == "linux" && runtime.GOARCH == "amd64" {
		panel.Cfg.RuntimeName = (&agentruntime.DockerRuntime{}).Name()
		_, err := panel.CreateServer(ctx, service.CreateServerInput{
			Name: "Docker game", TemplateSlug: "terraria", OwnerUserID: owner.ID, TunnelEnabled: new(false),
		})
		if err != nil || len(gateway.deployed) != len(games)+1 {
			t.Fatalf("compatible Docker runtime was blocked: %v", err)
		}
	}
}
