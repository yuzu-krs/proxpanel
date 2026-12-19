package sqlite_test

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/datamigrator"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/security"
)

func TestSQLiteStore_WALAndContractAndMigration(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()

	store, err := sqlite.Open(ctx, filepath.Join(dir, "source.db"))
	if err != nil {
		t.Fatalf("open source db: %v", err)
	}
	defer store.Close()

	mode, err := store.JournalMode(ctx)
	if err != nil {
		t.Fatalf("journal_mode: %v", err)
	}
	if mode != "wal" {
		t.Fatalf("expected WAL journal_mode, got %q", mode)
	}

	pwHash, err := security.HashPassword("StrongPass123!")
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	if !security.VerifyPassword("StrongPass123!", pwHash) {
		t.Fatalf("password verification failed")
	}

	extUser := "cus_1001"
	admin := &domain.User{
		Email:        "Admin@Example.com",
		Username:     "AdminUser",
		DisplayName:  "Admin",
		PasswordHash: pwHash,
		GlobalRole:   domain.GlobalRoleAdmin,
		ExternalID:   &extUser,
		IsActive:     true,
	}
	if err := store.Users().Create(ctx, admin); err != nil {
		t.Fatalf("create user: %v", err)
	}

	node, err := store.Nodes().UpsertLocal(ctx, &domain.Node{
		Name:               "local-node",
		Address:            "in-process",
		MemoryTotalMB:      16384,
		DiskTotalMB:        204800,
		ProxlaneCLIVersion: "v0.1.76",
	})
	if err != nil {
		t.Fatalf("upsert local node: %v", err)
	}

	tmpl, err := store.Templates().UpsertBySlug(ctx, &domain.GameTemplate{
		Slug:           "minecraft-java-paper",
		Name:           "Minecraft Java - Paper",
		GameCategory:   "minecraft-java",
		SourceType:     "official",
		Version:        "1.0.0",
		RawYAML:        "apiVersion: proxpanel.io/v1",
		ParsedSpecJSON: "{}",
		ChecksumSHA256: "abc123",
	})
	if err != nil {
		t.Fatalf("upsert template: %v", err)
	}

	ep := &domain.ReservedEndpoint{
		RemoteEndpointID: "ep_tcp_1",
		Protocol:         "tcp",
		Subdomain:        "mc-test",
		RemotePort:       12001,
		PublicHost:       "mc-test.proxlane.com",
	}
	if err := store.Proxlane().CreateReservedEndpoint(ctx, ep); err != nil {
		t.Fatalf("create reserved endpoint: %v", err)
	}

	srv := &domain.Server{
		Name:               "Survival 1.21.4",
		OwnerID:            admin.ID,
		NodeID:             node.ID,
		TemplateID:         tmpl.ID,
		Status:             domain.ServerStatusRunning,
		CPULimitPercent:    200,
		MemoryLimitMB:      4096,
		DiskLimitMB:        20480,
		AutoRestartOnCrash: true,
		MaxBackups:         3,
		DockerImage:        "eclipse-temurin:21-jre-jammy",
		EnvVars:            map[string]string{"MC_VERSION": "1.21.4", "EULA": "true"},
	}
	ports := []domain.ServerPort{
		{
			PortKey:            "game",
			Name:               "Minecraft Game Port",
			Protocol:           "tcp",
			ContainerPort:      25565,
			IsPrimary:          true,
			TunnelEnabled:      true,
			AssignmentMode:     "reserved",
			ReservedEndpointID: &ep.ID,
		},
	}
	if err := store.Servers().Create(ctx, srv, ports); err != nil {
		t.Fatalf("create server: %v", err)
	}

	// Verify unique reserved endpoint constraint blocks double assignment!
	srv2 := *srv
	srv2.ID = ""
	srv2.Name = "Duplicate Endpoint Attempt"
	if err := store.Servers().Create(ctx, &srv2, ports); err == nil {
		t.Fatalf("expected conflict error when assigning same reserved_endpoint_id twice")
	}

	activeCount, err := store.Proxlane().CountActiveTunnelsInPanel(ctx, "")
	if err != nil || activeCount != 1 {
		t.Fatalf("expected 1 active tunnel, got %d (err=%v)", activeCount, err)
	}

	// Verify Store-to-Store Data Migration engine!
	dstStore, err := sqlite.Open(ctx, filepath.Join(dir, "migrated_target.db"))
	if err != nil {
		t.Fatalf("open target db: %v", err)
	}
	defer dstStore.Close()

	report, err := datamigrator.MigrateBetweenStores(ctx, store, dstStore)
	if err != nil || !report.Verified {
		t.Fatalf("datamigrator failed: report=%+v err=%v", report, err)
	}
	if report.ServersCount != 1 || report.UsersCount != 1 {
		t.Fatalf("unexpected migrated counts: %+v", report)
	}
}
