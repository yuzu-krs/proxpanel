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
		arch       string
	}{
		"minecraft-bedrock": {"./bedrock_server", 19132, "udp", "amd64"},
		"terraria":          {"./TerrariaServer.bin.x86_64", 7777, "tcp", "amd64"},
		"factorio":          {"./bin/x64/factorio", 34197, "udp", "amd64"},
		"luanti":            {"/usr/local/bin/luantiserver", 30000, "udp", ""},
		"openttd":           {"/usr/bin/env", 3979, "tcp", ""},
		"teeworlds":         {"/bin/sh", 8303, "udp", "amd64"},
		"vintage-story":     {"dotnet", 42420, "tcp", "amd64"},
	}
	if len(entries) != 7+len(games) {
		t.Fatalf("expected %d official templates, got %d", 7+len(games), len(entries))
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
		if slices.ContainsFunc(spec.Variables, func(variable template.VariableSpec) bool {
			return variable.Key == "EULA" && variable.ValidationRegex == "^true$"
		}) {
			if _, err := template.ResolveVariables(spec, nil, nil, true); err == nil {
				t.Fatalf("%s accepted a create request without EULA consent", spec.Metadata.Slug)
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
		if spec.Metadata.Slug == "minecraft-java-mohist" && img != "eclipse-temurin:17-jre-jammy" {
			t.Fatalf("Mohist must use Java 17, got %s", img)
		}
		if game, ok := games[spec.Metadata.Slug]; ok {
			if len(cmd) == 0 || cmd[0] != game.executable || !spec.Runtime.DockerOnly || spec.Runtime.Architecture != game.arch {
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

func TestMinecraftTemplatesSelectJavaByVersion(t *testing.T) {
	tests := []struct {
		server, variable, version string
		want                      int
	}{
		{"vanilla", "MC_VERSION", "1.16.5", 8},
		{"vanilla", "MC_VERSION", "1.17.1", 16},
		{"vanilla", "MC_VERSION", "1.20.4", 17},
		{"vanilla", "MC_VERSION", "1.20.5", 21},
		{"vanilla", "MC_VERSION", "26.1.2", 25},
		{"paper", "MC_VERSION", "1.16.4", 11},
		{"paper", "MC_VERSION", "1.16.5", 16},
		{"paper", "MC_VERSION", "1.20.1", 21},
		{"paper", "MC_VERSION", "26.2", 25},
		{"paper", "MC_VERSION", "latest", 0},
		{"purpur", "MC_VERSION", "1.21.11", 21},
		{"fabric", "MC_VERSION", "1.18.2", 17},
		{"fabric", "MC_VERSION", "26.1", 25},
		{"forge", "MC_VERSION", "1.16.5", 8},
		{"forge", "MC_VERSION", "1.20.1", 17},
		{"forge", "MC_VERSION", "26.1.2", 25},
		{"neoforge", "NEOFORGE_VERSION", "20.4.237", 17},
		{"neoforge", "NEOFORGE_VERSION", "21.4.80-beta", 21},
		{"neoforge", "NEOFORGE_VERSION", "26.1.0.0-alpha.1+snapshot-1", 25},
		{"mohist", "MC_VERSION", "", 17},
		{"mohist", "MC_VERSION", "1.16.5", 11},
		{"mohist", "MC_VERSION", "1.20.1", 17},
		{"mohist", "MC_VERSION", "1.20.2", 17},
	}
	for _, tt := range tests {
		t.Run(tt.server+"/"+tt.version, func(t *testing.T) {
			raw, err := fs.ReadFile(templates.OfficialFS, "official/minecraft-java-"+tt.server+".yaml")
			if err != nil {
				t.Fatal(err)
			}
			spec, err := template.ParseAndValidateYAML(string(raw))
			if err != nil {
				t.Fatal(err)
			}
			vars := map[string]string{tt.variable: tt.version}
			if got := template.MinecraftJavaMajor(spec, vars); got != tt.want {
				t.Fatalf("Java %d selected, want %d", got, tt.want)
			}
			if tt.want != 0 {
				if got := template.SelectDockerImage(spec, vars); got != template.MinecraftJavaImage(tt.want) {
					t.Fatalf("wrong Docker runtime image: %s", got)
				}
			}
		})
	}
}

func TestHighestMinecraftReleaseVersion(t *testing.T) {
	versions := map[string][]string{"26.3": {"26.3", "26.3-rc1"}, "26.2": {"26.2.10", "26.2.9"}, "1.21": {"1.21.11"}}
	if got := template.HighestReleaseVersion(versions); got != "26.3" {
		t.Fatalf("latest version is %q, want 26.3", got)
	}
}
