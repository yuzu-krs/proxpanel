package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository"
	"github.com/yuzu-krs/proxpanel/migrations"
)

const timeLayout = time.RFC3339Nano

type dbQuerier interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// Store implements repository.Store backed by Pure-Go SQLite with WAL mode and split Writer(1)/Reader(N) pools.
type Store struct {
	writeDB *sql.DB
	readDB  *sql.DB
	tx      *sql.Tx
}

// Open opens (or creates) the SQLite database at dbPath, enables WAL & foreign keys, and runs embedded migrations.
func Open(ctx context.Context, dbPath string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o750); err != nil {
		return nil, fmt.Errorf("sqlite: mkdir db dir: %w", err)
	}

	dsn := buildDSN(dbPath)
	writeDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("sqlite: open writer: %w", err)
	}
	// Serialize writes in Go to eliminate SQLITE_BUSY under concurrency.
	writeDB.SetMaxOpenConns(1)
	writeDB.SetMaxIdleConns(1)
	writeDB.SetConnMaxLifetime(0)

	if err := applyPragmas(ctx, writeDB); err != nil {
		_ = writeDB.Close()
		return nil, err
	}

	readConns := runtime.NumCPU()
	if readConns < 4 {
		readConns = 4
	}
	readDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		_ = writeDB.Close()
		return nil, fmt.Errorf("sqlite: open reader: %w", err)
	}
	readDB.SetMaxOpenConns(readConns)
	readDB.SetMaxIdleConns(readConns)
	readDB.SetConnMaxLifetime(0)

	if err := applyPragmas(ctx, readDB); err != nil {
		_ = readDB.Close()
		_ = writeDB.Close()
		return nil, err
	}

	s := &Store{writeDB: writeDB, readDB: readDB}
	if err := s.Migrate(ctx); err != nil {
		_ = s.Close()
		return nil, err
	}
	return s, nil
}

func buildDSN(dbPath string) string {
	pragmas := []string{
		"_pragma=journal_mode(WAL)",
		"_pragma=synchronous(NORMAL)",
		"_pragma=busy_timeout(5000)",
		"_pragma=foreign_keys(ON)",
		"_pragma=temp_store(MEMORY)",
		"_pragma=cache_size(-32000)",
	}
	return dbPath + "?" + strings.Join(pragmas, "&")
}

func applyPragmas(ctx context.Context, db *sql.DB) error {
	stmts := []string{
		"PRAGMA journal_mode = WAL;",
		"PRAGMA synchronous = NORMAL;",
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA foreign_keys = ON;",
		"PRAGMA temp_store = MEMORY;",
		"PRAGMA cache_size = -32000;",
	}
	for _, st := range stmts {
		if _, err := db.ExecContext(ctx, st); err != nil {
			return fmt.Errorf("sqlite: pragma %q: %w", st, err)
		}
	}
	return nil
}

// JournalMode returns the active SQLite journal_mode (used by diagnostics and tests).
func (s *Store) JournalMode(ctx context.Context) (string, error) {
	var mode string
	err := s.reader().QueryRowContext(ctx, "PRAGMA journal_mode;").Scan(&mode)
	return strings.ToLower(mode), err
}

// Migrate applies all unapplied embedded SQLite migrations atomically.
func (s *Store) Migrate(ctx context.Context) error {
	_, err := s.writeDB.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version    TEXT PRIMARY KEY,
			applied_at TEXT NOT NULL
		);
	`)
	if err != nil {
		return fmt.Errorf("sqlite: create schema_migrations: %w", err)
	}

	entries, err := fs.ReadDir(migrations.SQLiteFS, "sqlite")
	if err != nil {
		return fmt.Errorf("sqlite: read embedded migrations: %w", err)
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".sql") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	for _, name := range names {
		var exists int
		if err := s.writeDB.QueryRowContext(ctx, `SELECT COUNT(1) FROM schema_migrations WHERE version = ?`, name).Scan(&exists); err != nil {
			return err
		}
		if exists > 0 {
			continue
		}
		content, err := fs.ReadFile(migrations.SQLiteFS, "sqlite/"+name)
		if err != nil {
			return err
		}
		tx, err := s.writeDB.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, string(content)); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("sqlite: apply %s: %w", name, err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`, name, formatTime(domain.NowUTC())); err != nil {
			_ = tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) writer() dbQuerier {
	if s.tx != nil {
		return s.tx
	}
	return s.writeDB
}

func (s *Store) reader() dbQuerier {
	if s.tx != nil {
		return s.tx
	}
	return s.readDB
}

func (s *Store) WithTx(ctx context.Context, fn func(tx repository.Store) error) error {
	if s.tx != nil {
		return fn(s)
	}
	sqlTx, err := s.writeDB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	txStore := &Store{
		writeDB: s.writeDB,
		readDB:  s.readDB,
		tx:      sqlTx,
	}
	if err := fn(txStore); err != nil {
		_ = sqlTx.Rollback()
		return err
	}
	return sqlTx.Commit()
}

// BackupToFile creates a consistent hot snapshot of the SQLite database using VACUUM INTO.
func (s *Store) BackupToFile(ctx context.Context, destPath string) error {
	if err := os.MkdirAll(filepath.Dir(destPath), 0o750); err != nil {
		return err
	}
	_ = os.Remove(destPath)
	escaped := strings.ReplaceAll(filepath.ToSlash(destPath), "'", "''")
	_, err := s.writeDB.ExecContext(ctx, fmt.Sprintf("VACUUM INTO '%s';", escaped))
	return err
}

func (s *Store) Close() error {
	var firstErr error
	if s.readDB != nil {
		if err := s.readDB.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	if s.writeDB != nil {
		if err := s.writeDB.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func (s *Store) Settings() repository.SettingsRepository   { return &settingsRepo{s} }
func (s *Store) Users() repository.UserRepository         { return &userRepo{s} }
func (s *Store) Sessions() repository.SessionRepository   { return &sessionRepo{s} }
func (s *Store) Nodes() repository.NodeRepository         { return &nodeRepo{s} }
func (s *Store) Proxlane() repository.ProxlaneRepository   { return &proxlaneRepo{s} }
func (s *Store) Templates() repository.TemplateRepository { return &templateRepo{s} }
func (s *Store) Servers() repository.ServerRepository     { return &serverRepo{s} }
func (s *Store) Backups() repository.BackupRepository     { return &backupRepo{s} }
func (s *Store) Schedules() repository.ScheduleRepository { return &scheduleRepo{s} }
func (s *Store) APIKeys() repository.APIKeyRepository     { return &apiKeyRepo{s} }
func (s *Store) Webhooks() repository.WebhookRepository   { return &webhookRepo{s} }
func (s *Store) AuditLogs() repository.AuditLogRepository { return &auditLogRepo{s} }

// Helper mappers for portable column encoding/decoding.
func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func intToBool(v int) bool {
	return v != 0
}

func formatTime(t time.Time) string {
	return t.UTC().Format(timeLayout)
}

func formatTimePtr(t *time.Time) sql.NullString {
	if t == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: t.UTC().Format(timeLayout), Valid: true}
}

func parseTime(raw string) time.Time {
	if raw == "" {
		return time.Time{}
	}
	if t, err := time.Parse(timeLayout, raw); err == nil {
		return t.UTC()
	}
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t.UTC()
	}
	return time.Time{}
}

func parseTimePtr(ns sql.NullString) *time.Time {
	if !ns.Valid || ns.String == "" {
		return nil
	}
	t := parseTime(ns.String)
	return &t
}

func strPtrToNull(p *string) sql.NullString {
	if p == nil || strings.TrimSpace(*p) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: strings.TrimSpace(*p), Valid: true}
}

func nullToStrPtr(ns sql.NullString) *string {
	if !ns.Valid {
		return nil
	}
	v := ns.String
	return &v
}

func isUniqueConstraintErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unique constraint failed") || strings.Contains(msg, "constraint failed: unique")
}
