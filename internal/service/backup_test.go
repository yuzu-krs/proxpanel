package service_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

type backupGateway struct {
	nodegateway.NodeGateway
	create func(context.Context) (string, int64, string, error)
}

func (g *backupGateway) CreateLocalBackup(ctx context.Context, _, _, _ string) (string, int64, string, error) {
	return g.create(ctx)
}

func TestBackupCompletesAfterClientDisconnectAndRejectsDuplicates(t *testing.T) {
	ctx := context.Background()
	store, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "panel.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	gateway := &backupGateway{}
	panel := service.NewContainer(service.Config{AllInOne: true}, store, nil, nil, gateway, nil, nil)
	node, err := panel.Bootstrap(ctx)
	if err != nil {
		t.Fatal(err)
	}
	tmpl, err := store.Templates().GetBySlug(ctx, "minecraft-java-paper")
	if err != nil {
		t.Fatal(err)
	}
	user := &domain.User{Username: "owner", Email: "owner@example.com", GlobalRole: domain.GlobalRoleAdmin, IsActive: true}
	if err := store.Users().Create(ctx, user); err != nil {
		t.Fatal(err)
	}
	server := &domain.Server{
		Name: "Test server", OwnerID: user.ID, NodeID: node.ID, TemplateID: tmpl.ID, Status: domain.ServerStatusStopped,
	}
	if err := store.Servers().Create(ctx, server, nil); err != nil {
		t.Fatal(err)
	}

	request, disconnect := context.WithCancel(ctx)
	defer disconnect()
	calls := 0
	gateway.create = func(job context.Context) (string, int64, string, error) {
		calls++
		if calls > 1 {
			t.Fatal("duplicate request reached the agent")
		}
		disconnect()
		if err := job.Err(); err != nil {
			t.Fatalf("client disconnect canceled the backup job: %v", err)
		}
		_, err := panel.CreateBackup(ctx, server.ID, "Duplicate")
		var conflict *domain.AppError
		if !errors.As(err, &conflict) || conflict.Code != "BACKUP_IN_PROGRESS" {
			t.Fatalf("expected a backup-in-progress conflict: %v", err)
		}
		return "snapshot.tar.gz", 1024, "checksum", nil
	}

	backup, err := panel.CreateBackup(request, server.ID, "Snapshot")
	if err != nil {
		t.Fatal(err)
	}
	if backup.Status != "completed" || backup.CompletedAt == nil || backup.SizeBytes != 1024 {
		t.Fatalf("unexpected backup result: %+v", backup)
	}

	interrupted := &domain.Backup{ServerID: server.ID, Name: "Interrupted", StorageDriver: "local", Status: "creating"}
	if err := store.Backups().Create(ctx, interrupted); err != nil {
		t.Fatal(err)
	}
	if _, err := panel.Bootstrap(ctx); err != nil {
		t.Fatal(err)
	}
	list, err := store.Backups().ListByServer(ctx, server.ID)
	if err != nil || len(list) != 2 || list[0].Status != "failed" || list[1].Status != "completed" {
		t.Fatalf("unexpected backup history after startup: %+v, %v", list, err)
	}
}
