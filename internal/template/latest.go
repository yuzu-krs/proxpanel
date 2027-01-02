package template

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

// ResolveMinecraftVersion resolves the install request once so Java and the downloaded server use the same release.
func ResolveMinecraftVersion(ctx context.Context, spec *Spec, vars map[string]string) error {
	if !spec.Runtime.ManageJava || vars["MC_VERSION"] != "latest" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var version string
	switch spec.Metadata.Slug {
	case "minecraft-java-paper":
		var project struct {
			Versions map[string][]string `json:"versions"`
		}
		if err := fetchVersionJSON(ctx, "https://fill.papermc.io/v3/projects/paper", &project); err != nil {
			return err
		}
		version = HighestReleaseVersion(project.Versions)
	case "minecraft-java-fabric":
		var games []struct {
			Version string `json:"version"`
			Stable  bool   `json:"stable"`
		}
		if err := fetchVersionJSON(ctx, "https://meta.fabricmc.net/v2/versions/game", &games); err != nil {
			return err
		}
		for _, game := range games {
			if game.Stable {
				version = game.Version
				break
			}
		}
	case "minecraft-java-vanilla":
		var manifest struct {
			Latest struct {
				Release string `json:"release"`
			} `json:"latest"`
		}
		if err := fetchVersionJSON(ctx, "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json", &manifest); err != nil {
			return err
		}
		version = manifest.Latest.Release
	}
	validated, err := ResolveVariables(spec, vars, map[string]string{"MC_VERSION": version}, true)
	if err != nil || MinecraftJavaMajor(spec, validated) == 0 {
		return fmt.Errorf("no supported Minecraft release reported for %s", spec.Metadata.Slug)
	}
	vars["MC_VERSION"] = version
	return nil
}

func fetchVersionJSON(ctx context.Context, endpoint string, output any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Proxpanel/0.1 (https://github.com/yuzu-krs/proxpanel)")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Minecraft version endpoint: HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(output)
}

func HighestReleaseVersion(groups map[string][]string) string {
	var best string
	bestParts := []int{0, 0, 0}
	for _, versions := range groups {
		for _, version := range versions {
			fields := strings.Split(version, ".")
			if len(fields) < 2 || len(fields) > 3 {
				continue
			}
			numbers := []int{0, 0, 0}
			for i, field := range fields {
				value, err := strconv.Atoi(field)
				if err != nil || value < 0 || strings.HasPrefix(field, "+") {
					numbers = nil
					break
				}
				numbers[i] = value
			}
			if numbers != nil && slices.Compare(numbers, bestParts) > 0 {
				best, bestParts = version, numbers
			}
		}
	}
	return best
}
