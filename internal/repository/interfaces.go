package repository

import (
	"context"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

// Store abstracts all persistence operations so business logic remains independent of SQLite or PostgreSQL.
type Store interface {
	WithTx(ctx context.Context, fn func(tx Store) error) error
	BackupToFile(ctx context.Context, destPath string) error
	Close() error

	Settings() SettingsRepository
	Users() UserRepository
	Sessions() SessionRepository
	Nodes() NodeRepository
	Proxlane() ProxlaneRepository
	Templates() TemplateRepository
	Servers() ServerRepository
	Backups() BackupRepository
	Schedules() ScheduleRepository
	APIKeys() APIKeyRepository
	Webhooks() WebhookRepository
	AuditLogs() AuditLogRepository
}

type SettingsRepository interface {
	Get(ctx context.Context, key string) (string, error)
	Set(ctx context.Context, key, valueJSON string) error
	ListAll(ctx context.Context) (map[string]string, error)
}

type UserRepository interface {
	Count(ctx context.Context) (int, error)
	Create(ctx context.Context, u *domain.User) error
	GetByID(ctx context.Context, id string) (*domain.User, error)
	GetByEmailOrUsername(ctx context.Context, identifier string) (*domain.User, error)
	GetByExternalID(ctx context.Context, extID string) (*domain.User, error)
	List(ctx context.Context) ([]domain.User, error)
	Update(ctx context.Context, u *domain.User) error
	Delete(ctx context.Context, id string) error
}

type SessionRepository interface {
	Create(ctx context.Context, s *domain.Session) error
	GetByTokenHash(ctx context.Context, hash string) (*domain.Session, *domain.User, error)
	DeleteByTokenHash(ctx context.Context, hash string) error
	DeleteByUserID(ctx context.Context, userID string) error
	PurgeExpired(ctx context.Context, now time.Time) error

	CreatePAT(ctx context.Context, pat *domain.PersonalAccessToken) error
	GetUserByPATHash(ctx context.Context, hash string) (*domain.PersonalAccessToken, *domain.User, error)
	ListPATsByUser(ctx context.Context, userID string) ([]domain.PersonalAccessToken, error)
	DeletePAT(ctx context.Context, id, userID string) error
}

type NodeRepository interface {
	UpsertLocal(ctx context.Context, n *domain.Node) (*domain.Node, error)
	Create(ctx context.Context, n *domain.Node) error
	GetByID(ctx context.Context, id string) (*domain.Node, error)
	GetLocal(ctx context.Context) (*domain.Node, error)
	List(ctx context.Context) ([]domain.Node, error)
	UpdateStatus(ctx context.Context, id, status, cliVersion string, lastSeen time.Time) error
	CompleteEnrollment(ctx context.Context, tokenHash, certFingerprint, address string) (*domain.Node, error)
	Delete(ctx context.Context, id string) error
}

type ProxlaneRepository interface {
	GetConfig(ctx context.Context) (*domain.ProxlaneConfig, error)
	SaveConfig(ctx context.Context, cfg *domain.ProxlaneConfig) error
	UpsertReservedEndpoints(ctx context.Context, endpoints []domain.ReservedEndpoint) error
	CreateReservedEndpoint(ctx context.Context, ep *domain.ReservedEndpoint) error
	DeleteReservedEndpoint(ctx context.Context, id string) error
	GetReservedEndpointByID(ctx context.Context, id string) (*domain.ReservedEndpoint, error)
	ListReservedEndpoints(ctx context.Context) ([]domain.ReservedEndpoint, error)
	FindFirstFreeReservedEndpoint(ctx context.Context, protocol string) (*domain.ReservedEndpoint, error)
	CountActiveTunnelsInPanel(ctx context.Context, excludeTargetID string) (int, error)
	CountActiveTunnelsByProtocolInPanel(ctx context.Context, excludeTargetID string) (map[string]int, error)
	CountAssignedReservedByProtocol(ctx context.Context, protocol string) (int, error)

	GetExternalAPITunnel(ctx context.Context) (*domain.ExternalAPITunnel, error)
	SaveExternalAPITunnel(ctx context.Context, t *domain.ExternalAPITunnel) error
	UpdateExternalAPITunnelRuntime(ctx context.Context, status, publicURL, errCode, errMsg string) error
}

type TemplateRepository interface {
	UpsertBySlug(ctx context.Context, t *domain.GameTemplate) (*domain.GameTemplate, error)
	GetByID(ctx context.Context, id string) (*domain.GameTemplate, error)
	GetBySlug(ctx context.Context, slug string) (*domain.GameTemplate, error)
	List(ctx context.Context) ([]domain.GameTemplate, error)
	Delete(ctx context.Context, id string) error
}

type ServerRepository interface {
	Create(ctx context.Context, s *domain.Server, ports []domain.ServerPort) error
	GetByID(ctx context.Context, id string) (*domain.Server, error)
	GetByExternalID(ctx context.Context, extID string) (*domain.Server, error)
	ListAll(ctx context.Context) ([]domain.Server, error)
	ListAccessibleByUser(ctx context.Context, userID string) ([]domain.Server, error)
	ListByNode(ctx context.Context, nodeID string) ([]domain.Server, error)
	Update(ctx context.Context, s *domain.Server) error
	UpdateStatus(ctx context.Context, id, status, containerID string) error
	UpdateSuspension(ctx context.Context, id string, suspended bool, reason string) error
	Delete(ctx context.Context, id string) error

	GetPortByID(ctx context.Context, portID string) (*domain.ServerPort, error)
	ListPortsByServer(ctx context.Context, serverID string) ([]domain.ServerPort, error)
	UpdatePortTunnelConfig(ctx context.Context, p *domain.ServerPort) error
	UpdatePortTunnelRuntime(ctx context.Context, serverID, portKey, status, publicAddr, errCode, errMsg string) error
	ResetServerPortsRuntime(ctx context.Context, serverID, status string) error

	UpsertMember(ctx context.Context, m *domain.ServerMember) error
	GetMember(ctx context.Context, serverID, userID string) (*domain.ServerMember, error)
	ListMembers(ctx context.Context, serverID string) ([]domain.ServerMember, error)
	DeleteMember(ctx context.Context, serverID, userID string) error
}

type BackupRepository interface {
	Create(ctx context.Context, b *domain.Backup) error
	GetByID(ctx context.Context, id string) (*domain.Backup, error)
	ListByServer(ctx context.Context, serverID string) ([]domain.Backup, error)
	Update(ctx context.Context, b *domain.Backup) error
	FailInterrupted(ctx context.Context) error
	Delete(ctx context.Context, id string) error
}

type ScheduleRepository interface {
	Create(ctx context.Context, sc *domain.Schedule, tasks []domain.ScheduleTask) error
	GetByID(ctx context.Context, id string) (*domain.Schedule, error)
	ListByServer(ctx context.Context, serverID string) ([]domain.Schedule, error)
	ListDue(ctx context.Context, now time.Time) ([]domain.Schedule, error)
	Update(ctx context.Context, sc *domain.Schedule, tasks []domain.ScheduleTask) error
	UpdateRunTimestamps(ctx context.Context, id string, lastRun time.Time, nextRun *time.Time) error
	Delete(ctx context.Context, id string) error
}

type APIKeyRepository interface {
	Create(ctx context.Context, k *domain.ExternalAPIKey) error
	GetByHash(ctx context.Context, hash string) (*domain.ExternalAPIKey, error)
	List(ctx context.Context) ([]domain.ExternalAPIKey, error)
	TouchLastUsed(ctx context.Context, id string, at time.Time) error
	Revoke(ctx context.Context, id string) error
	Delete(ctx context.Context, id string) error

	GetIdempotency(ctx context.Context, keyHash string, now time.Time) (*domain.IdempotencyRecord, error)
	ReserveIdempotency(ctx context.Context, rec *domain.IdempotencyRecord) (bool, error)
	CompleteIdempotency(ctx context.Context, rec *domain.IdempotencyRecord) error
	PurgeExpiredIdempotency(ctx context.Context, now time.Time) error
}

type WebhookRepository interface {
	CreateEndpoint(ctx context.Context, ep *domain.WebhookEndpoint) error
	GetEndpointByID(ctx context.Context, id string) (*domain.WebhookEndpoint, error)
	ListEndpoints(ctx context.Context) ([]domain.WebhookEndpoint, error)
	DeleteEndpoint(ctx context.Context, id string) error

	CreateDelivery(ctx context.Context, d *domain.WebhookDelivery) error
	UpdateDelivery(ctx context.Context, d *domain.WebhookDelivery) error
	ListDeliveries(ctx context.Context, limit int) ([]domain.WebhookDelivery, error)
}

type AuditLogRepository interface {
	Create(ctx context.Context, l *domain.AuditLog) error
	List(ctx context.Context, serverID *string, limit int) ([]domain.AuditLog, error)
}
