package template_test

import (
	"io/fs"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/template"
	"github.com/yuzu-krs/proxpanel/templates"
)

func TestOfficialTemplatesParseAndRender(t *testing.T) {
	entries, err := fs.ReadDir(templates.OfficialFS, "official")
	if err != nil {
		t.Fatalf("read embedded templates: %v", err)
	}
	if len(entries) != 5 {
		t.Fatalf("expected 5 official templates, got %d", len(entries))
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
		vars, err := template.ResolveVariables(spec, nil, nil, true)
		if err != nil {
			t.Fatalf("resolve defaults %s: %v", e.Name(), err)
		}
		img := template.SelectDockerImage(spec, vars)
		if img == "" {
			t.Fatalf("empty image for %s", e.Name())
		}
		cmd := template.RenderCommand(spec, vars, 4096)
		if len(cmd) < 3 || cmd[0] != "java" {
			t.Fatalf("unexpected rendered command for %s: %v", e.Name(), cmd)
		}
	}
}
