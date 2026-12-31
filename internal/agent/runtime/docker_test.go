package runtime

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

func TestDockerOnlyGameUsesInstallerAndDirectNonRootCommand(t *testing.T) {
	type containerConfig struct {
		User       string
		Entrypoint []string
		Cmd        []string
		HostConfig struct {
			CapAdd []string
		}
	}
	created := make(chan containerConfig, 2)
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/containers/create"):
			var config containerConfig
			if err := json.NewDecoder(r.Body).Decode(&config); err != nil {
				t.Error(err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			created <- config
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"Id":"container"}`))
		case strings.HasSuffix(r.URL.Path, "/wait"):
			_, _ = w.Write([]byte(`{"StatusCode":0}`))
		case strings.HasSuffix(r.URL.Path, "/start"), r.Method == http.MethodDelete:
			w.WriteHeader(http.StatusNoContent)
		case strings.HasSuffix(r.URL.Path, "/json"):
			_, _ = w.Write([]byte(`{"NetworkSettings":{"Networks":{"proxpanel_games":{"IPAddress":"172.19.0.2"}}}}`))
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer engine.Close()

	docker := &DockerRuntime{httpClient: engine.Client(), baseHost: engine.URL, attached: make(map[string]context.CancelFunc)}
	dir := t.TempDir()
	if err := docker.RunInstaller(t.Context(), InstallOptions{
		ServerID: "game", DockerOnly: true, DataDir: dir, Image: "debian:bookworm-slim", Script: "install_game",
	}, nil); err != nil {
		t.Fatal(err)
	}
	installer := <-created
	if installer.User != "0:0" || !slices.Equal(installer.Entrypoint, []string{"/bin/sh", "-c"}) ||
		!slices.Contains(installer.Cmd, "install_game") || !slices.Contains(installer.HostConfig.CapAdd, "CHOWN") {
		t.Fatalf("unexpected installer config: %+v", installer)
	}

	if _, err := docker.StartServer(t.Context(), StartOptions{
		ServerID: "game", DockerOnly: true, DataDir: dir, Image: "game-image", Workdir: "/data",
		Command: []string{"./game", "--name", "Game server"},
	}, ContainerCallbacks{}); err != nil {
		t.Fatal(err)
	}
	defer docker.RemoveServer(context.Background(), "game")
	game := <-created
	if game.User == "" || strings.HasPrefix(game.User, "0:") || len(game.HostConfig.CapAdd) != 0 ||
		!slices.Equal(game.Entrypoint, []string{"./game"}) || !slices.Equal(game.Cmd, []string{"--name", "Game server"}) {
		t.Fatalf("unexpected game config: %+v", game)
	}
}
