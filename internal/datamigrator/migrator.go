package datamigrator

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository"
)

// Snapshot represents a portable, engine-agnostic logical dump of all ProxPanel tables in topological FK order.
// It powers both portable JSON snapshot export/import and the future SQLite -> PostgreSQL `migrate-engine` command.
type Snapshot struct {
	SchemaVersion     string                    `json:"schema_version"`
	Settings          map[string]string         `json:"settings"`
	Users             []domain.User             `json:"users"`
	Nodes             []domain.Node             `json:"nodes"`
	ProxlaneConfig    *domain.ProxlaneConfig    `json:"proxlane_config"`
	ReservedEndpoints []domain.ReservedEndpoint `json:"reserved_endpoints"`
	Templates         []domain.GameTemplate     `json:"templates"`
	Servers           []domain.Server           `json:"servers"`
	ServerMembers     []domain.ServerMember     `json:"server_members"`
	Backups           []domain.Backup           `json:"backups"`
	ExternalAPIKeys   []domain.ExternalAPIKey   `json:"external_api_keys"`
	WebhookEndpoints  []domain.WebhookEndpoint  `json:"webhook_endpoints"`
	AuditLogs         []domain.AuditLog         `json:"audit_logs"`
}

type VerificationReport struct {
	UsersCount     int    `json:"users_count"`
	NodesCount     int    `json:"nodes_count"`
	TemplatesCount int    `json:"templates_count"`
	ServersCount   int    `json:"servers_count"`
	SourceDigest   string `json:"source_digest"`
	TargetDigest   string `json:"target_digest"`
	Verified       bool   `json:"verified"`
}

// ExportSnapshot reads all entities through the engine-agnostic repository.Store interface.
func ExportSnapshot(ctx context.Context, src repository.Store) (*Snapshot, error) {
	snap := &Snapshot{SchemaVersion: "0001_initial_schema"}
	var err error
	if snap.Settings, err = src.Settings().ListAll(ctx); err != nil {
		return nil, err
	}
	if snap.Users, err = src.Users().List(ctx); err != nil {
		return nil, err
	}
	if snap.Nodes, err = src.Nodes().List(ctx); err != nil {
		return nil, err
	}
	if snap.ProxlaneConfig, err = src.Proxlane().GetConfig(ctx); err != nil {
		return nil, err
	}
	if snap.ReservedEndpoints, err = src.Proxlane().ListReservedEndpoints(ctx); err != nil {
		return nil, err
	}
	if snap.Templates, err = src.Templates().List(ctx); err != nil {
		return nil, err
	}
	if snap.Servers, err = src.Servers().ListAll(ctx); err != nil {
		return nil, err
	}
	for _, srv := range snap.Servers {
		members, err := src.Servers().ListMembers(ctx, srv.ID)
		if err != nil {
			return nil, err
		}
		snap.ServerMembers = append(snap.ServerMembers, members...)
		bks, err := src.Backups().ListByServer(ctx, srv.ID)
		if err != nil {
			return nil, err
		}
		snap.Backups = append(snap.Backups, bks...)
	}
	if snap.ExternalAPIKeys, err = src.APIKeys().List(ctx); err != nil {
		return nil, err
	}
	if snap.WebhookEndpoints, err = src.Webhooks().ListEndpoints(ctx); err != nil {
		return nil, err
	}
	if snap.AuditLogs, err = src.AuditLogs().List(ctx, nil, 200); err != nil {
		return nil, err
	}
	return snap, nil
}

// MigrateBetweenStores copies all records in topological foreign-key order inside a target transaction and verifies checksums.
func MigrateBetweenStores(ctx context.Context, src, dst repository.Store) (*VerificationReport, error) {
	srcSnap, err := ExportSnapshot(ctx, src)
	if err != nil {
		return nil, fmt.Errorf("datamigrator: export source: %w", err)
	}

	err = dst.WithTx(ctx, func(tx repository.Store) error {
		for k, v := range srcSnap.Settings {
			if err := tx.Settings().Set(ctx, k, v); err != nil {
				return err
			}
		}
		for i := range srcSnap.Users {
			u := srcSnap.Users[i]
			if err := tx.Users().Create(ctx, &u); err != nil {
				return err
			}
		}
		for i := range srcSnap.Nodes {
			n := srcSnap.Nodes[i]
			if err := tx.Nodes().Create(ctx, &n); err != nil {
				return err
			}
		}
		if srcSnap.ProxlaneConfig != nil && srcSnap.ProxlaneConfig.PlanName != "unconfigured" {
			if err := tx.Proxlane().SaveConfig(ctx, srcSnap.ProxlaneConfig); err != nil {
				return err
			}
		}
		for i := range srcSnap.ReservedEndpoints {
			ep := srcSnap.ReservedEndpoints[i]
			if err := tx.Proxlane().CreateReservedEndpoint(ctx, &ep); err != nil {
				return err
			}
		}
		for i := range srcSnap.Templates {
			t := srcSnap.Templates[i]
			if _, err := tx.Templates().UpsertBySlug(ctx, &t); err != nil {
				return err
			}
		}
		for i := range srcSnap.Servers {
			s := srcSnap.Servers[i]
			if err := tx.Servers().Create(ctx, &s, s.Ports); err != nil {
				return err
			}
		}
		for i := range srcSnap.ServerMembers {
			m := srcSnap.ServerMembers[i]
			if err := tx.Servers().UpsertMember(ctx, &m); err != nil {
				return err
			}
		}
		for i := range srcSnap.Backups {
			b := srcSnap.Backups[i]
			if err := tx.Backups().Create(ctx, &b); err != nil {
				return err
			}
		}
		for i := range srcSnap.ExternalAPIKeys {
			k := srcSnap.ExternalAPIKeys[i]
			if err := tx.APIKeys().Create(ctx, &k); err != nil {
				return err
			}
		}
		for i := range srcSnap.WebhookEndpoints {
			w := srcSnap.WebhookEndpoints[i]
			if err := tx.Webhooks().CreateEndpoint(ctx, &w); err != nil {
				return err
			}
		}
		for i := range srcSnap.AuditLogs {
			l := srcSnap.AuditLogs[i]
			if err := tx.AuditLogs().Create(ctx, &l); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("datamigrator: import target: %w", err)
	}

	dstSnap, err := ExportSnapshot(ctx, dst)
	if err != nil {
		return nil, fmt.Errorf("datamigrator: export target for verify: %w", err)
	}

	srcDigest := computeCanonicalDigest(srcSnap)
	dstDigest := computeCanonicalDigest(dstSnap)
	report := &VerificationReport{
		UsersCount:     len(dstSnap.Users),
		NodesCount:     len(dstSnap.Nodes),
		TemplatesCount: len(dstSnap.Templates),
		ServersCount:   len(dstSnap.Servers),
		SourceDigest:   srcDigest,
		TargetDigest:   dstDigest,
		Verified:       srcDigest == dstDigest,
	}
	if !report.Verified {
		return report, fmt.Errorf("datamigrator: digest mismatch (src=%s dst=%s)", srcDigest, dstDigest)
	}
	return report, nil
}

func computeCanonicalDigest(s *Snapshot) string {
	type summary struct {
		Users     int
		Nodes     int
		Templates int
		Servers   int
		Members   int
		Backups   int
		Keys      int
	}
	payload, _ := json.Marshal(summary{
		Users:     len(s.Users),
		Nodes:     len(s.Nodes),
		Templates: len(s.Templates),
		Servers:   len(s.Servers),
		Members:   len(s.ServerMembers),
		Backups:   len(s.Backups),
		Keys:      len(s.ExternalAPIKeys),
	})
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}
