package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"

	"github.com/yuzu-krs/proxpanel/internal/agent/files"
	"github.com/yuzu-krs/proxpanel/internal/agent/runtime"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/template"
)

const installedMinecraftVersion = ".proxpanel-minecraft-version.json"

func minecraftBuild(req nodegateway.DeployRequest) map[string]string {
	build := make(map[string]string)
	for _, key := range []string{"MC_VERSION", "PAPER_BUILD", "PURPUR_BUILD", "FABRIC_LOADER", "FORGE_VERSION", "NEOFORGE_VERSION"} {
		if value := req.EnvVars[key]; value != "" {
			build[key] = value
		}
	}
	if req.TemplateSpec.Metadata.Slug == "minecraft-java-mohist" && build["MC_VERSION"] == "" {
		build["MC_VERSION"] = "1.20.1"
	}
	return build
}

func (e *Engine) installServer(ctx context.Context, fs *files.SafeFS, req nodegateway.DeployRequest) (nodegateway.DeployRequest, error) {
	spec := &req.TemplateSpec
	if spec.Runtime.ManageJava && req.EnvVars["MC_VERSION"] == "latest" {
		req.EnvVars = maps.Clone(req.EnvVars)
		if err := template.ResolveMinecraftVersion(ctx, spec, req.EnvVars); err != nil {
			return req, err
		}
		req.Command = template.RenderCommand(spec, req.EnvVars, req.MemoryLimitMB)
	}
	java := template.MinecraftJavaMajor(spec, req.EnvVars)
	image := spec.Install.Image
	if java != 0 {
		req.DockerImage = template.SelectDockerImage(spec, req.EnvVars)
		if spec.Install.UseRuntimeImage {
			image = req.DockerImage
		}
		e.appendConsoleLine(req.ServerID, fmt.Sprintf("[Agent] Java %d", java))
	}
	err := e.rt.RunInstaller(ctx, runtime.InstallOptions{
		DockerOnly:     spec.Runtime.DockerOnly,
		ServerID:       req.ServerID,
		TemplateSlug:   spec.Metadata.Slug,
		JavaMajor:      java,
		DataDir:        fs.BaseDir(),
		Image:          image,
		Script:         spec.Install.Script,
		EnvVars:        req.EnvVars,
		TimeoutSeconds: spec.Install.TimeoutSeconds,
	}, func(line string) {
		e.appendConsoleLine(req.ServerID, line)
	})
	if err != nil || java == 0 {
		return req, err
	}
	raw, err := json.Marshal(minecraftBuild(req))
	if err != nil {
		return req, err
	}
	staged, err := os.CreateTemp(fs.BaseDir(), ".proxpanel-minecraft-version-*.tmp")
	if err != nil {
		return req, err
	}
	defer os.Remove(staged.Name())
	_, writeErr := staged.Write(raw)
	if err := errors.Join(writeErr, staged.Close()); err != nil {
		return req, err
	}
	return req, os.Rename(staged.Name(), filepath.Join(fs.BaseDir(), installedMinecraftVersion))
}

func resolveInstalledJava(fs *files.SafeFS, req nodegateway.DeployRequest) (nodegateway.DeployRequest, error) {
	spec := &req.TemplateSpec
	if !spec.Runtime.ManageJava {
		return req, nil
	}
	raw, err := fs.ReadBytes(installedMinecraftVersion, 4096)
	if err != nil {
		var app *domain.AppError
		if !errors.As(err, &app) || app.HTTPStatus != 404 {
			return req, err
		}
	}
	if err == nil {
		var installed map[string]string
		if err := json.Unmarshal(raw, &installed); err != nil {
			return req, fmt.Errorf("インストール済みのバージョンを確認できません: %w", err)
		}
		if req.EnvVars["MC_VERSION"] == "latest" && installed["MC_VERSION"] != "" {
			req.EnvVars = maps.Clone(req.EnvVars)
			req.EnvVars["MC_VERSION"] = installed["MC_VERSION"]
		}
		if !maps.Equal(installed, minecraftBuild(req)) {
			return req, domain.ErrConflict("MINECRAFT_REINSTALL_REQUIRED", "Minecraft またはローダーのバージョンが変更されました。「再インストール」を実行してください。", nil)
		}
	}
	if template.MinecraftJavaMajor(spec, req.EnvVars) != 0 {
		req.DockerImage = template.SelectDockerImage(spec, req.EnvVars)
	}
	if spec.Metadata.Slug == "minecraft-java-forge" {
		req.Command = installedForgeCommand(fs.BaseDir(), req)
	}
	return req, nil
}

func installedForgeCommand(dataDir string, req nodegateway.DeployRequest) []string {
	build := req.EnvVars["MC_VERSION"] + "-" + req.EnvVars["FORGE_VERSION"]
	argfile := "@libraries/net/minecraftforge/forge/" + build + "/unix_args.txt"
	index := slices.Index(req.Command, argfile)
	if index < 0 {
		return req.Command // An explicit startup command remains in effect.
	}
	root, err := os.OpenRoot(dataDir)
	if err != nil {
		return req.Command
	}
	defer root.Close()
	if _, err := root.Stat(argfile[1:]); err == nil {
		return req.Command
	}
	// Older Forge installers emit a runnable JAR instead of a JVM argument file.
	for _, suffix := range []string{".jar", "-universal.jar"} {
		jar := "forge-" + build + suffix
		if info, err := root.Stat(jar); err == nil && info.Mode().IsRegular() {
			return slices.Replace(slices.Clone(req.Command), index, index+1, "-jar", jar)
		}
	}
	return req.Command
}
