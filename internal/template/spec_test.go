package template_test

import (
	"io/fs"
	"slices"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/template"
	"github.com/yuzu-krs/proxpanel/templates"
)

func TestOfficialTemplatesParseAndRender(t *testing.T) {
	entries, err := fs.ReadDir(templates.OfficialFS, "official")
	if err != nil {
		t.Fatalf("read embedded templates: %v", err)
	}
	games := map[string]struct {
		executable string
		port       int
		protocol   string
	}{
		"minecraft-bedrock": {"./bedrock_server", 19132, "udp"},
		"terraria":          {"./TerrariaServer.bin.x86_64", 7777, "tcp"},
		"factorio":          {"./bin/x64/factorio", 34197, "udp"},
	}
	if len(entries) != 5+len(games) {
		t.Fatalf("expected %d official templates, got %d", 5+len(games), len(entries))
	}

	for _, e := range entries {
		raw, err := fs.ReadFile(templates.OfficialFS, "official/"+e.Name())
		if err != nil {
			t.Fatalf("read %s: %v", e.Name(), err)
		}
		spec, err := template.ParseAndValidateYAML(string(raw))
		if err != nil {
			t.Fatalf("validate %s: %v", e.Name(), err)
		}
		var overrides map[string]string
		if spec.Metadata.Slug == "minecraft-bedrock" {
			if _, err := template.ResolveVariables(spec, nil, nil, true); err == nil {
				t.Fatal("Bedrock accepted a create request without EULA consent")
			}
			overrides = map[string]string{"EULA": "true"}
		}
		vars, err := template.ResolveVariables(spec, nil, overrides, true)
		if err != nil {
			t.Fatalf("resolve defaults %s: %v", e.Name(), err)
		}
		img := template.SelectDockerImage(spec, vars)
		if img == "" {
			t.Fatalf("empty image for %s", e.Name())
		}
		cmd := template.RenderCommand(spec, vars, 4096)
		if game, ok := games[spec.Metadata.Slug]; ok {
			if len(cmd) == 0 || cmd[0] != game.executable || !spec.Runtime.DockerOnly || spec.Runtime.Architecture != "amd64" {
				t.Fatalf("unexpected native runtime for %s: %v", spec.Metadata.Slug, spec.Runtime)
			}
			if !slices.ContainsFunc(spec.Ports, func(p template.PortSpec) bool {
				return p.Primary && p.ContainerPort == game.port && p.Protocol == game.protocol
			}) {
				t.Fatalf("unexpected primary port for %s: %v", spec.Metadata.Slug, spec.Ports)
			}
			delete(games, spec.Metadata.Slug)
		} else if len(cmd) < 3 || cmd[0] != "java" {
			t.Fatalf("unexpected rendered command for %s: %v", e.Name(), cmd)
		}
	}
	if len(games) != 0 {
		t.Fatalf("native game templates missing: %v", games)
	}
}
