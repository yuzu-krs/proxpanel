package agent

import (
	"context"
	"errors"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/agent/runtime"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
)

type failingLifecycleRuntime struct {
	runtime.ContainerRuntime
	stopErr   error
	removeErr error
}

func (r *failingLifecycleRuntime) StopServer(context.Context, string, string, string, int) error {
	return r.stopErr
}

func (r *failingLifecycleRuntime) RemoveServer(context.Context, string) error {
	return r.removeErr
}

func TestLifecycleFailuresKeepWorld(t *testing.T) {
	failure := errors.New("runtime unavailable")
	rt := &failingLifecycleRuntime{stopErr: failure}
	var lastStatus string
	agent, err := NewEngine("local", t.TempDir(), rt, "", nil, func(event nodegateway.AgentEvent) {
		lastStatus = event.ServerStatus
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := agent.WriteFile("server", "world.dat", []byte("current"), 0); err != nil {
		t.Fatal(err)
	}
	if err := agent.PowerAction(t.Context(), "server", "stop", nil); !errors.Is(err, failure) ||
		lastStatus == domain.ServerStatusStopped {
		t.Fatalf("stop incorrectly reported success: %v, %s", err, lastStatus)
	}
	if err := agent.DeleteServerData(t.Context(), "server"); !errors.Is(err, failure) {
		t.Fatalf("delete proceeded after a failed stop: %v", err)
	}
	rt.stopErr, rt.removeErr = nil, failure
	if err := agent.DeleteServerData(t.Context(), "server"); !errors.Is(err, failure) {
		t.Fatalf("delete did not report a failed runtime removal: %v", err)
	}
	if data, err := agent.ReadFile("server", "world.dat", 1024); err != nil || string(data) != "current" {
		t.Fatalf("world = %q, error = %v", data, err)
	}
}
