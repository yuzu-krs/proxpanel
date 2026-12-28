package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository"
)

// --- SettingsRepository ---

type settingsRepo struct{ s *Store }

func (r *settingsRepo) Get(ctx context.Context, key string) (string, error) {
	var val string
	err := r.s.reader().QueryRowContext(ctx, `SELECT value_json FROM system_settings WHERE key = ?`, key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", domain.ErrNoRows
	}
	return val, err
}

func (r *settingsRepo) Set(ctx context.Context, key, valueJSON string) error {
	now := formatTime(domain.NowUTC())
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO system_settings (key, value_json, updated_at)
		VALUES (?, ?, ?)
		ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
	`, key, valueJSON, now)
	return err
}

func (r *settingsRepo) ListAll(ctx context.Context) (map[string]string, error) {
	rows, err := r.s.reader().QueryContext(ctx, `SELECT key, value_json FROM system_settings ORDER BY key`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]string)
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

// --- UserRepository ---

type userRepo struct{ s *Store }

func (r *userRepo) Count(ctx context.Context) (int, error) {
	var n int
	err := r.s.reader().QueryRowContext(ctx, `SELECT COUNT(1) FROM users`).Scan(&n)
	return n, err
}

func (r *userRepo) Create(ctx context.Context, u *domain.User) error {
	u.Email = strings.ToLower(strings.TrimSpace(u.Email))
	u.Username = strings.ToLower(strings.TrimSpace(u.Username))
	if u.ID == "" {
		u.ID = domain.NewID()
	}
	now := domain.NowUTC()
	if u.CreatedAt.IsZero() {
		u.CreatedAt = now
	}
	u.UpdatedAt = now

	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO users (id, email, username, display_name, password_hash, global_role, totp_enabled, totp_secret_enc, external_id, is_active, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, u.ID, u.Email, u.Username, u.DisplayName, u.PasswordHash, u.GlobalRole,
		boolToInt(u.TOTPEnabled), u.TOTPSecretEnc, strPtrToNull(u.ExternalID), boolToInt(u.IsActive),
		formatTime(u.CreatedAt), formatTime(u.UpdatedAt))
	if isUniqueConstraintErr(err) {
		return domain.ErrConflict("USER_ALREADY_EXISTS", "同じメールアドレス・ユーザー名・または外部IDのユーザーが既に存在します。", nil)
	}
	return err
}

func scanUser(scanner interface{ Scan(dest ...any) error }) (*domain.User, error) {
	var u domain.User
	var totpInt, activeInt int
	var extID sql.NullString
	var createdStr, updatedStr string
	err := scanner.Scan(
		&u.ID, &u.Email, &u.Username, &u.DisplayName, &u.PasswordHash,
		&u.GlobalRole, &totpInt, &u.TOTPSecretEnc, &extID, &activeInt,
		&createdStr, &updatedStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	u.TOTPEnabled = intToBool(totpInt)
	u.IsActive = intToBool(activeInt)
	u.ExternalID = nullToStrPtr(extID)
	u.CreatedAt = parseTime(createdStr)
	u.UpdatedAt = parseTime(updatedStr)
	return &u, nil
}

const userSelectCols = `id, email, username, display_name, password_hash, global_role, totp_enabled, totp_secret_enc, external_id, is_active, created_at, updated_at`

func (r *userRepo) GetByID(ctx context.Context, id string) (*domain.User, error) {
	row := r.s.reader().QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE id = ?`, id)
	return scanUser(row)
}

func (r *userRepo) GetByEmailOrUsername(ctx context.Context, identifier string) (*domain.User, error) {
	norm := strings.ToLower(strings.TrimSpace(identifier))
	row := r.s.reader().QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE email = ? OR username = ?`, norm, norm)
	return scanUser(row)
}

func (r *userRepo) GetByExternalID(ctx context.Context, extID string) (*domain.User, error) {
	row := r.s.reader().QueryRowContext(ctx, `SELECT `+userSelectCols+` FROM users WHERE external_id = ?`, strings.TrimSpace(extID))
	return scanUser(row)
}

func (r *userRepo) List(ctx context.Context) ([]domain.User, error) {
	rows, err := r.s.reader().QueryContext(ctx, `SELECT `+userSelectCols+` FROM users ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.User, 0)
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *u)
	}
	return out, rows.Err()
}

func (r *userRepo) Update(ctx context.Context, u *domain.User) error {
	u.Email = strings.ToLower(strings.TrimSpace(u.Email))
	u.Username = strings.ToLower(strings.TrimSpace(u.Username))
	updatedAt := domain.NowUTC()
	err := r.s.WithTx(ctx, func(tx repository.Store) error {
		current, err := tx.Users().GetByID(ctx, u.ID)
		if err != nil {
			return err
		}
		// A concurrent profile or TOTP edit must never restore stale credentials.
		if !current.UpdatedAt.Equal(u.UpdatedAt) {
			return domain.ErrConflict("USER_CHANGED", "ユーザー情報が更新されました。再読み込みしてください。", nil)
		}
		if !updatedAt.After(current.UpdatedAt) {
			updatedAt = current.UpdatedAt.Add(time.Microsecond)
		}
		db := tx.(*Store).writer()
		_, err = db.ExecContext(ctx, `
			UPDATE users
			SET email = ?, username = ?, display_name = ?, password_hash = ?, global_role = ?,
			    totp_enabled = ?, totp_secret_enc = ?, external_id = ?, is_active = ?, updated_at = ?
			WHERE id = ?
		`, u.Email, u.Username, u.DisplayName, u.PasswordHash, u.GlobalRole,
			boolToInt(u.TOTPEnabled), u.TOTPSecretEnc, strPtrToNull(u.ExternalID), boolToInt(u.IsActive),
			formatTime(updatedAt), u.ID)
		if isUniqueConstraintErr(err) {
			return domain.ErrConflict("USER_ALREADY_EXISTS", "同じメールアドレス・ユーザー名・または外部IDが既に使用されています。", nil)
		}
		if err != nil {
			return err
		}
		// This also covers password resets made by the local admin CLI.
		if u.PasswordHash != current.PasswordHash || !u.IsActive {
			if err := tx.Sessions().DeleteByUserID(ctx, u.ID); err != nil {
				return err
			}
			_, err = db.ExecContext(ctx, `DELETE FROM personal_access_tokens WHERE user_id = ?`, u.ID)
		}
		return err
	})
	if err == nil {
		u.UpdatedAt = updatedAt
	}
	return err
}

func (r *userRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM users WHERE id = ?`, id)
	return err
}

// --- SessionRepository ---

type sessionRepo struct{ s *Store }

func (r *sessionRepo) Create(ctx context.Context, sess *domain.Session) error {
	if sess.ID == "" {
		sess.ID = domain.NewID()
	}
	if sess.CreatedAt.IsZero() {
		sess.CreatedAt = domain.NowUTC()
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO sessions (id, user_id, token_hash, csrf_token, ip_address, user_agent, expires_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, sess.ID, sess.UserID, sess.TokenHash, sess.CSRFToken, sess.IPAddress, sess.UserAgent, formatTime(sess.ExpiresAt), formatTime(sess.CreatedAt))
	return err
}

func (r *sessionRepo) GetByTokenHash(ctx context.Context, hash string) (*domain.Session, *domain.User, error) {
	var sess domain.Session
	var expStr, createdStr string
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT id, user_id, token_hash, csrf_token, ip_address, user_agent, expires_at, created_at
		FROM sessions WHERE token_hash = ?
	`, hash).Scan(&sess.ID, &sess.UserID, &sess.TokenHash, &sess.CSRFToken, &sess.IPAddress, &sess.UserAgent, &expStr, &createdStr)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, nil, err
	}
	sess.ExpiresAt = parseTime(expStr)
	sess.CreatedAt = parseTime(createdStr)
	if sess.ExpiresAt.Before(domain.NowUTC()) {
		_ = r.DeleteByTokenHash(ctx, hash)
		return nil, nil, domain.ErrNoRows
	}
	u, err := r.s.Users().GetByID(ctx, sess.UserID)
	if err != nil {
		return nil, nil, err
	}
	return &sess, u, nil
}

func (r *sessionRepo) DeleteByTokenHash(ctx context.Context, hash string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, hash)
	return err
}

func (r *sessionRepo) DeleteByUserID(ctx context.Context, userID string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ?`, userID)
	return err
}

func (r *sessionRepo) PurgeExpired(ctx context.Context, now time.Time) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM sessions WHERE expires_at < ?`, formatTime(now))
	return err
}

func (r *sessionRepo) CreatePAT(ctx context.Context, pat *domain.PersonalAccessToken) error {
	if pat.ID == "" {
		pat.ID = domain.NewID()
	}
	if pat.CreatedAt.IsZero() {
		pat.CreatedAt = domain.NowUTC()
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO personal_access_tokens (id, user_id, name, token_prefix, token_hash, last_used_at, expires_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, pat.ID, pat.UserID, pat.Name, pat.TokenPrefix, pat.TokenHash, formatTimePtr(pat.LastUsedAt), formatTimePtr(pat.ExpiresAt), formatTime(pat.CreatedAt))
	return err
}

func (r *sessionRepo) GetUserByPATHash(ctx context.Context, hash string) (*domain.PersonalAccessToken, *domain.User, error) {
	var pat domain.PersonalAccessToken
	var lastUsed, exp sql.NullString
	var created string
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT id, user_id, name, token_prefix, token_hash, last_used_at, expires_at, created_at
		FROM personal_access_tokens WHERE token_hash = ?
	`, hash).Scan(&pat.ID, &pat.UserID, &pat.Name, &pat.TokenPrefix, &pat.TokenHash, &lastUsed, &exp, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, nil, err
	}
	pat.LastUsedAt = parseTimePtr(lastUsed)
	pat.ExpiresAt = parseTimePtr(exp)
	pat.CreatedAt = parseTime(created)
	if pat.ExpiresAt != nil && pat.ExpiresAt.Before(domain.NowUTC()) {
		return nil, nil, domain.ErrNoRows
	}
	u, err := r.s.Users().GetByID(ctx, pat.UserID)
	if err != nil {
		return nil, nil, err
	}
	now := domain.NowUTC()
	_, _ = r.s.writer().ExecContext(ctx, `UPDATE personal_access_tokens SET last_used_at = ? WHERE id = ?`, formatTime(now), pat.ID)
	return &pat, u, nil
}

func (r *sessionRepo) ListPATsByUser(ctx context.Context, userID string) ([]domain.PersonalAccessToken, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT id, user_id, name, token_prefix, token_hash, last_used_at, expires_at, created_at
		FROM personal_access_tokens WHERE user_id = ? ORDER BY created_at DESC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.PersonalAccessToken, 0)
	for rows.Next() {
		var pat domain.PersonalAccessToken
		var lastUsed, exp sql.NullString
		var created string
		if err := rows.Scan(&pat.ID, &pat.UserID, &pat.Name, &pat.TokenPrefix, &pat.TokenHash, &lastUsed, &exp, &created); err != nil {
			return nil, err
		}
		pat.LastUsedAt = parseTimePtr(lastUsed)
		pat.ExpiresAt = parseTimePtr(exp)
		pat.CreatedAt = parseTime(created)
		out = append(out, pat)
	}
	return out, rows.Err()
}

func (r *sessionRepo) DeletePAT(ctx context.Context, id, userID string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM personal_access_tokens WHERE id = ? AND user_id = ?`, id, userID)
	return err
}

// --- NodeRepository ---

type nodeRepo struct{ s *Store }

func scanNode(scanner interface{ Scan(dest ...any) error }) (*domain.Node, error) {
	var n domain.Node
	var isLocalInt int
	var enrollExp, lastSeen sql.NullString
	var createdStr string
	err := scanner.Scan(
		&n.ID, &n.Name, &isLocalInt, &n.Address, &n.CertFingerprint,
		&n.EnrollmentTokenHash, &enrollExp, &n.Status,
		&n.MemoryTotalMB, &n.DiskTotalMB, &n.ProxlaneCLIVersion,
		&lastSeen, &createdStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	n.IsLocal = intToBool(isLocalInt)
	n.EnrollmentExpiresAt = parseTimePtr(enrollExp)
	n.LastSeenAt = parseTimePtr(lastSeen)
	n.CreatedAt = parseTime(createdStr)
	return &n, nil
}

const nodeSelectCols = `id, name, is_local, address, cert_fingerprint, enrollment_token_hash, enrollment_expires_at, status, memory_total_mb, disk_total_mb, proxlane_cli_version, last_seen_at, created_at`

func (r *nodeRepo) UpsertLocal(ctx context.Context, n *domain.Node) (*domain.Node, error) {
	existing, err := r.GetLocal(ctx)
	now := domain.NowUTC()
	if err == nil && existing != nil {
		_, updErr := r.s.writer().ExecContext(ctx, `
			UPDATE nodes SET status = 'online', memory_total_mb = ?, disk_total_mb = ?, proxlane_cli_version = ?, last_seen_at = ?
			WHERE id = ?
		`, n.MemoryTotalMB, n.DiskTotalMB, n.ProxlaneCLIVersion, formatTime(now), existing.ID)
		if updErr != nil {
			return nil, updErr
		}
		return r.GetByID(ctx, existing.ID)
	}

	if n.ID == "" {
		n.ID = domain.NewID()
	}
	n.IsLocal = true
	n.Status = "online"
	n.LastSeenAt = &now
	n.CreatedAt = now
	if err := r.Create(ctx, n); err != nil {
		return nil, err
	}
	return n, nil
}

func (r *nodeRepo) Create(ctx context.Context, n *domain.Node) error {
	if n.ID == "" {
		n.ID = domain.NewID()
	}
	if n.CreatedAt.IsZero() {
		n.CreatedAt = domain.NowUTC()
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO nodes (id, name, is_local, address, cert_fingerprint, enrollment_token_hash, enrollment_expires_at, status, memory_total_mb, disk_total_mb, proxlane_cli_version, last_seen_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, n.ID, n.Name, boolToInt(n.IsLocal), n.Address, n.CertFingerprint,
		n.EnrollmentTokenHash, formatTimePtr(n.EnrollmentExpiresAt), n.Status,
		n.MemoryTotalMB, n.DiskTotalMB, n.ProxlaneCLIVersion,
		formatTimePtr(n.LastSeenAt), formatTime(n.CreatedAt))
	if isUniqueConstraintErr(err) {
		return domain.ErrConflict("NODE_NAME_TAKEN", "同じ名前のノードが既に存在します。", nil)
	}
	return err
}

func (r *nodeRepo) GetByID(ctx context.Context, id string) (*domain.Node, error) {
	return scanNode(r.s.reader().QueryRowContext(ctx, `SELECT `+nodeSelectCols+` FROM nodes WHERE id = ?`, id))
}

func (r *nodeRepo) GetLocal(ctx context.Context) (*domain.Node, error) {
	return scanNode(r.s.reader().QueryRowContext(ctx, `SELECT `+nodeSelectCols+` FROM nodes WHERE is_local = 1 LIMIT 1`))
}

func (r *nodeRepo) List(ctx context.Context) ([]domain.Node, error) {
	rows, err := r.s.reader().QueryContext(ctx, `SELECT `+nodeSelectCols+` FROM nodes ORDER BY is_local DESC, created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Node, 0)
	for rows.Next() {
		n, err := scanNode(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *n)
	}
	return out, rows.Err()
}

func (r *nodeRepo) UpdateStatus(ctx context.Context, id, status, cliVersion string, lastSeen time.Time) error {
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE nodes SET status = ?, proxlane_cli_version = CASE WHEN ? != '' THEN ? ELSE proxlane_cli_version END, last_seen_at = ?
		WHERE id = ?
	`, status, cliVersion, cliVersion, formatTime(lastSeen), id)
	return err
}

func (r *nodeRepo) CompleteEnrollment(ctx context.Context, tokenHash, certFingerprint, address string) (*domain.Node, error) {
	row := r.s.reader().QueryRowContext(ctx, `SELECT `+nodeSelectCols+` FROM nodes WHERE enrollment_token_hash = ? AND enrollment_token_hash != ''`, tokenHash)
	n, err := scanNode(row)
	if err != nil {
		return nil, err
	}
	now := domain.NowUTC()
	if n.IsLocal || n.EnrollmentExpiresAt == nil || !n.EnrollmentExpiresAt.After(now) {
		return nil, domain.ErrUnauthorized("Enrollment token expired")
	}
	res, err := r.s.writer().ExecContext(ctx, `
		UPDATE nodes
		SET cert_fingerprint = ?, address = CASE WHEN ? != '' THEN ? ELSE address END,
		    enrollment_token_hash = '', enrollment_expires_at = NULL, status = 'online', last_seen_at = ?
		WHERE id = ? AND enrollment_token_hash = ? AND is_local = 0
	`, certFingerprint, address, address, formatTime(now), n.ID, tokenHash)
	if err != nil {
		return nil, err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return nil, err
	}
	if changed != 1 {
		return nil, domain.ErrUnauthorized("Enrollment token already consumed")
	}
	return r.GetByID(ctx, n.ID)
}

func (r *nodeRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM nodes WHERE id = ?`, id)
	if err != nil && strings.Contains(strings.ToLower(err.Error()), "foreign key") {
		return domain.ErrConflict("NODE_HAS_SERVERS", "このノード上にサーバーが存在するため削除できません。", nil)
	}
	return err
}

// --- ProxlaneRepository ---

type proxlaneRepo struct{ s *Store }

func (r *proxlaneRepo) GetConfig(ctx context.Context) (*domain.ProxlaneConfig, error) {
	var cfg domain.ProxlaneConfig
	var udpInt int
	var protoLimitsJSON, extByProtoJSON, relayTunnelsJSON string
	var lastSync sql.NullString
	var updatedStr string
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT id, agent_token_enc, token_masked, plan_name, account_status, max_concurrent_tunnels, protocol_limits_json,
		       max_reserved_http, max_reserved_tcp, max_reserved_udp, udp_allowed,
		       external_active_tunnels, external_by_protocol_json, relay_tunnels_json,
		       bandwidth_used_bytes, bandwidth_limit_bytes, period_resets_at, sync_status, last_synced_at, updated_at
		FROM proxlane_config WHERE id = 'default'
	`).Scan(
		&cfg.ID, &cfg.AgentTokenEnc, &cfg.TokenMasked, &cfg.PlanName, &cfg.AccountStatus,
		&cfg.MaxConcurrentTunnels, &protoLimitsJSON,
		&cfg.MaxReservedHTTP, &cfg.MaxReservedTCP, &cfg.MaxReservedUDP, &udpInt,
		&cfg.ExternalActiveTunnels, &extByProtoJSON, &relayTunnelsJSON,
		&cfg.BandwidthUsedBytes, &cfg.BandwidthLimitBytes, &cfg.PeriodResetsAt,
		&cfg.SyncStatus, &lastSync, &updatedStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return &domain.ProxlaneConfig{
			ID:            "default",
			PlanName:      "unconfigured",
			AccountStatus: "active",
			SyncStatus:    "unconfigured",
			UpdatedAt:     domain.NowUTC(),
		}, nil
	}
	if err != nil {
		return nil, err
	}
	cfg.UDPAllowed = intToBool(udpInt)
	if protoLimitsJSON != "" {
		_ = json.Unmarshal([]byte(protoLimitsJSON), &cfg.ProtocolLimits)
	}
	if extByProtoJSON != "" {
		_ = json.Unmarshal([]byte(extByProtoJSON), &cfg.ExternalByProtocol)
	}
	if relayTunnelsJSON != "" {
		_ = json.Unmarshal([]byte(relayTunnelsJSON), &cfg.RelayTunnels)
	}
	cfg.LastSyncedAt = parseTimePtr(lastSync)
	cfg.UpdatedAt = parseTime(updatedStr)
	return &cfg, nil
}

func (r *proxlaneRepo) SaveConfig(ctx context.Context, cfg *domain.ProxlaneConfig) error {
	cfg.ID = "default"
	cfg.UpdatedAt = domain.NowUTC()
	if cfg.AccountStatus == "" {
		cfg.AccountStatus = "active"
	}
	protoLimitsBytes, _ := json.Marshal(cfg.ProtocolLimits)
	if len(cfg.ProtocolLimits) == 0 {
		protoLimitsBytes = []byte("{}")
	}
	extByProtoBytes, _ := json.Marshal(cfg.ExternalByProtocol)
	if len(cfg.ExternalByProtocol) == 0 {
		extByProtoBytes = []byte("{}")
	}
	relayBytes, _ := json.Marshal(cfg.RelayTunnels)
	if len(cfg.RelayTunnels) == 0 {
		relayBytes = []byte("[]")
	}

	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO proxlane_config (
			id, agent_token_enc, token_masked, plan_name, account_status, max_concurrent_tunnels, protocol_limits_json,
			max_reserved_http, max_reserved_tcp, max_reserved_udp, udp_allowed,
			external_active_tunnels, external_by_protocol_json, relay_tunnels_json,
			bandwidth_used_bytes, bandwidth_limit_bytes, period_resets_at, sync_status, last_synced_at, updated_at
		) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			agent_token_enc = excluded.agent_token_enc,
			token_masked = excluded.token_masked,
			plan_name = excluded.plan_name,
			account_status = excluded.account_status,
			max_concurrent_tunnels = excluded.max_concurrent_tunnels,
			protocol_limits_json = excluded.protocol_limits_json,
			max_reserved_http = excluded.max_reserved_http,
			max_reserved_tcp = excluded.max_reserved_tcp,
			max_reserved_udp = excluded.max_reserved_udp,
			udp_allowed = excluded.udp_allowed,
			external_active_tunnels = excluded.external_active_tunnels,
			external_by_protocol_json = excluded.external_by_protocol_json,
			relay_tunnels_json = excluded.relay_tunnels_json,
			bandwidth_used_bytes = excluded.bandwidth_used_bytes,
			bandwidth_limit_bytes = excluded.bandwidth_limit_bytes,
			period_resets_at = excluded.period_resets_at,
			sync_status = excluded.sync_status,
			last_synced_at = excluded.last_synced_at,
			updated_at = excluded.updated_at
	`, cfg.AgentTokenEnc, cfg.TokenMasked, cfg.PlanName, cfg.AccountStatus, cfg.MaxConcurrentTunnels, string(protoLimitsBytes),
		cfg.MaxReservedHTTP, cfg.MaxReservedTCP, cfg.MaxReservedUDP, boolToInt(cfg.UDPAllowed),
		cfg.ExternalActiveTunnels, string(extByProtoBytes), string(relayBytes),
		cfg.BandwidthUsedBytes, cfg.BandwidthLimitBytes, cfg.PeriodResetsAt,
		cfg.SyncStatus, formatTimePtr(cfg.LastSyncedAt), formatTime(cfg.UpdatedAt))
	return err
}

func (r *proxlaneRepo) UpsertReservedEndpoints(ctx context.Context, endpoints []domain.ReservedEndpoint) error {
	now := formatTime(domain.NowUTC())
	keepRemoteIDs := make(map[string]struct{}, len(endpoints))
	for _, ep := range endpoints {
		keepRemoteIDs[ep.RemoteEndpointID] = struct{}{}
		id := ep.ID
		if id == "" {
			id = domain.NewID()
		}
		_, err := r.s.writer().ExecContext(ctx, `
			INSERT INTO proxlane_reserved_endpoints (id, remote_endpoint_id, protocol, subdomain, hostname, remote_port, public_host, custom_domain, verified, notes, synced_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(remote_endpoint_id) DO UPDATE SET
				protocol = excluded.protocol,
				subdomain = excluded.subdomain,
				hostname = excluded.hostname,
				remote_port = excluded.remote_port,
				public_host = excluded.public_host,
				custom_domain = excluded.custom_domain,
				verified = excluded.verified,
				synced_at = excluded.synced_at
		`, id, ep.RemoteEndpointID, ep.Protocol, ep.Subdomain, ep.Hostname, ep.RemotePort, ep.PublicHost, boolToInt(ep.CustomDomain), boolToInt(ep.Verified), ep.Notes, now)
		if err != nil {
			return err
		}
	}

	existing, err := r.ListReservedEndpoints(ctx)
	if err != nil {
		return err
	}
	for _, cur := range existing {
		if _, ok := keepRemoteIDs[cur.RemoteEndpointID]; !ok {
			if _, err := r.s.writer().ExecContext(ctx, `DELETE FROM proxlane_reserved_endpoints WHERE id = ?`, cur.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

func (r *proxlaneRepo) CreateReservedEndpoint(ctx context.Context, ep *domain.ReservedEndpoint) error {
	if ep.ID == "" {
		ep.ID = domain.NewID()
	}
	if ep.SyncedAt.IsZero() {
		ep.SyncedAt = domain.NowUTC()
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO proxlane_reserved_endpoints (id, remote_endpoint_id, protocol, subdomain, hostname, remote_port, public_host, custom_domain, verified, notes, synced_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, ep.ID, ep.RemoteEndpointID, ep.Protocol, ep.Subdomain, ep.Hostname, ep.RemotePort, ep.PublicHost, boolToInt(ep.CustomDomain), boolToInt(ep.Verified), ep.Notes, formatTime(ep.SyncedAt))
	return err
}

func (r *proxlaneRepo) DeleteReservedEndpoint(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM proxlane_reserved_endpoints WHERE id = ?`, id)
	return err
}

func (r *proxlaneRepo) GetReservedEndpointByID(ctx context.Context, id string) (*domain.ReservedEndpoint, error) {
	list, err := r.ListReservedEndpoints(ctx)
	if err != nil {
		return nil, err
	}
	for _, ep := range list {
		if ep.ID == id {
			cp := ep
			return &cp, nil
		}
	}
	return nil, domain.ErrNoRows
}

func (r *proxlaneRepo) ListReservedEndpoints(ctx context.Context) ([]domain.ReservedEndpoint, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT e.id, e.remote_endpoint_id, e.protocol, e.subdomain, e.hostname, e.remote_port, e.public_host,
		       e.custom_domain, e.verified, e.notes, e.synced_at,
		       COALESCE(sp.server_id, CASE WHEN eat.id IS NOT NULL THEN '__external_api__' ELSE NULL END),
		       COALESCE(srv.name, CASE
		           WHEN eat.id IS NOT NULL AND eat.target_surface = 'full_panel' THEN 'Proxpanel Web Panel'
		           WHEN eat.id IS NOT NULL THEN 'External Provisioning API'
		           ELSE NULL END)
		FROM proxlane_reserved_endpoints e
		LEFT JOIN server_ports sp ON sp.reserved_endpoint_id = e.id
		LEFT JOIN servers srv ON srv.id = sp.server_id
		LEFT JOIN external_api_tunnel eat ON eat.reserved_endpoint_id = e.id
		ORDER BY e.protocol ASC, e.remote_port ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.ReservedEndpoint, 0)
	for rows.Next() {
		var ep domain.ReservedEndpoint
		var customInt, verifiedInt int
		var syncedStr string
		var srvID, srvName sql.NullString
		if err := rows.Scan(
			&ep.ID, &ep.RemoteEndpointID, &ep.Protocol, &ep.Subdomain, &ep.Hostname, &ep.RemotePort, &ep.PublicHost,
			&customInt, &verifiedInt, &ep.Notes, &syncedStr, &srvID, &srvName,
		); err != nil {
			return nil, err
		}
		ep.CustomDomain = intToBool(customInt)
		ep.Verified = intToBool(verifiedInt)
		ep.SyncedAt = parseTime(syncedStr)
		ep.AssignedServerID = nullToStrPtr(srvID)
		ep.AssignedServer = nullToStrPtr(srvName)
		out = append(out, ep)
	}
	return out, rows.Err()
}

func (r *proxlaneRepo) FindFirstFreeReservedEndpoint(ctx context.Context, protocol string) (*domain.ReservedEndpoint, error) {
	list, err := r.ListReservedEndpoints(ctx)
	if err != nil {
		return nil, err
	}
	for _, ep := range list {
		if ep.Protocol == protocol && ep.AssignedServerID == nil && ep.Verified {
			cp := ep
			return &cp, nil
		}
	}
	return nil, domain.ErrNoRows
}

// CountActiveTunnelsInPanel counts enabled tunnel ports on active servers PLUS the dedicated External API HTTP tunnel if enabled.
func (r *proxlaneRepo) CountActiveTunnelsInPanel(ctx context.Context, excludeTargetID string) (int, error) {
	var srvCount int
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT COUNT(1)
		FROM server_ports sp
		INNER JOIN servers s ON s.id = sp.server_id
		WHERE sp.tunnel_enabled = 1
		  AND s.is_suspended = 0
		  AND s.status IN ('installing', 'starting', 'running')
		  AND s.id != ?
	`, excludeTargetID).Scan(&srvCount)
	if err != nil {
		return 0, err
	}
	if excludeTargetID != "__external_api__" {
		var extCount int
		_ = r.s.reader().QueryRowContext(ctx, `SELECT COUNT(1) FROM external_api_tunnel WHERE id = 'default' AND enabled = 1`).Scan(&extCount)
		srvCount += extCount
	}
	return srvCount, nil
}

func (r *proxlaneRepo) CountActiveTunnelsByProtocolInPanel(ctx context.Context, excludeTargetID string) (map[string]int, error) {
	out := map[string]int{"http": 0, "tcp": 0, "udp": 0}
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT sp.protocol, COUNT(1)
		FROM server_ports sp
		INNER JOIN servers s ON s.id = sp.server_id
		WHERE sp.tunnel_enabled = 1
		  AND s.is_suspended = 0
		  AND s.status IN ('installing', 'starting', 'running')
		  AND s.id != ?
		GROUP BY sp.protocol
	`, excludeTargetID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var proto string
		var cnt int
		if err := rows.Scan(&proto, &cnt); err == nil {
			out[strings.ToLower(proto)] += cnt
		}
	}
	if excludeTargetID != "__external_api__" {
		var extCount int
		_ = r.s.reader().QueryRowContext(ctx, `SELECT COUNT(1) FROM external_api_tunnel WHERE id = 'default' AND enabled = 1`).Scan(&extCount)
		out["http"] += extCount
	}
	return out, rows.Err()
}

func (r *proxlaneRepo) CountAssignedReservedByProtocol(ctx context.Context, protocol string) (int, error) {
	var n1, n2 int
	_ = r.s.reader().QueryRowContext(ctx, `
		SELECT COUNT(1)
		FROM server_ports sp
		INNER JOIN proxlane_reserved_endpoints e ON e.id = sp.reserved_endpoint_id
		WHERE e.protocol = ?
	`, protocol).Scan(&n1)
	_ = r.s.reader().QueryRowContext(ctx, `
		SELECT COUNT(1)
		FROM external_api_tunnel eat
		INNER JOIN proxlane_reserved_endpoints e ON e.id = eat.reserved_endpoint_id
		WHERE e.protocol = ?
	`, protocol).Scan(&n2)
	return n1 + n2, nil
}

func (r *proxlaneRepo) GetExternalAPITunnel(ctx context.Context) (*domain.ExternalAPITunnel, error) {
	var t domain.ExternalAPITunnel
	var enabledInt int
	var resID sql.NullString
	var updatedStr string
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT id, enabled, target_surface, assignment_mode, reserved_endpoint_id, expires_in,
		       tunnel_status, public_url, local_listen_addr, last_error_code, last_error_message, updated_at
		FROM external_api_tunnel WHERE id = 'default'
	`).Scan(&t.ID, &enabledInt, &t.TargetSurface, &t.AssignmentMode, &resID, &t.ExpiresIn,
		&t.TunnelStatus, &t.PublicURL, &t.LocalListenAddr, &t.LastErrorCode, &t.LastErrorMessage, &updatedStr)
	if errors.Is(err, sql.ErrNoRows) {
		return &domain.ExternalAPITunnel{
			ID:              "default",
			Enabled:         false,
			TargetSurface:   "external_api",
			AssignmentMode:  "reserved",
			TunnelStatus:    domain.TunnelStatusStopped,
			LocalListenAddr: "127.0.0.1:8081",
			UpdatedAt:       domain.NowUTC(),
		}, nil
	}
	if err != nil {
		return nil, err
	}
	t.Enabled = intToBool(enabledInt)
	if t.TargetSurface == "" {
		t.TargetSurface = "external_api"
	}
	t.ReservedEndpointID = nullToStrPtr(resID)
	t.UpdatedAt = parseTime(updatedStr)
	return &t, nil
}

func (r *proxlaneRepo) SaveExternalAPITunnel(ctx context.Context, t *domain.ExternalAPITunnel) error {
	t.ID = "default"
	t.UpdatedAt = domain.NowUTC()
	if t.TargetSurface != "full_panel" {
		t.TargetSurface = "external_api"
	}
	if t.AssignmentMode == "" {
		t.AssignmentMode = "dynamic"
	}
	if t.TunnelStatus == "" {
		t.TunnelStatus = domain.TunnelStatusStopped
	}
	if t.LocalListenAddr == "" {
		t.LocalListenAddr = "127.0.0.1:8081"
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO external_api_tunnel (
			id, enabled, target_surface, assignment_mode, reserved_endpoint_id, expires_in, tunnel_status,
			public_url, local_listen_addr, last_error_code, last_error_message, updated_at
		) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			enabled = excluded.enabled,
			target_surface = excluded.target_surface,
			assignment_mode = excluded.assignment_mode,
			reserved_endpoint_id = excluded.reserved_endpoint_id,
			expires_in = excluded.expires_in,
			tunnel_status = excluded.tunnel_status,
			public_url = CASE WHEN excluded.enabled = 0 THEN '' ELSE external_api_tunnel.public_url END,
			local_listen_addr = excluded.local_listen_addr,
			updated_at = excluded.updated_at
	`, boolToInt(t.Enabled), t.TargetSurface, t.AssignmentMode, strPtrToNull(t.ReservedEndpointID), t.ExpiresIn, t.TunnelStatus,
		t.PublicURL, t.LocalListenAddr, t.LastErrorCode, t.LastErrorMessage, formatTime(t.UpdatedAt))
	if isUniqueConstraintErr(err) {
		return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "指定された予約HTTPエンドポイントは既に使用中です。", nil)
	}
	return err
}

func (r *proxlaneRepo) UpdateExternalAPITunnelRuntime(ctx context.Context, status, publicURL, errCode, errMsg string) error {
	now := formatTime(domain.NowUTC())
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE external_api_tunnel
		SET tunnel_status = ?,
		    public_url = CASE WHEN ? != '' THEN ? WHEN ? = 'stopped' THEN '' ELSE public_url END,
		    last_error_code = ?,
		    last_error_message = ?,
		    updated_at = ?
		WHERE id = 'default'
	`, status, publicURL, publicURL, status, errCode, errMsg, now)
	return err
}

// --- TemplateRepository ---

type templateRepo struct{ s *Store }

func scanTemplate(scanner interface{ Scan(dest ...any) error }) (*domain.GameTemplate, error) {
	var t domain.GameTemplate
	var createdStr, updatedStr string
	err := scanner.Scan(
		&t.ID, &t.Slug, &t.Name, &t.GameCategory, &t.SourceType,
		&t.Version, &t.Description, &t.RawYAML, &t.ParsedSpecJSON,
		&t.ChecksumSHA256, &createdStr, &updatedStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	t.CreatedAt = parseTime(createdStr)
	t.UpdatedAt = parseTime(updatedStr)
	return &t, nil
}

const templateSelectCols = `id, slug, name, game_category, source_type, version, description, raw_yaml, parsed_spec_json, checksum_sha256, created_at, updated_at`

func (r *templateRepo) UpsertBySlug(ctx context.Context, t *domain.GameTemplate) (*domain.GameTemplate, error) {
	now := domain.NowUTC()
	if t.ID == "" {
		t.ID = domain.NewID()
	}
	if t.CreatedAt.IsZero() {
		t.CreatedAt = now
	}
	t.UpdatedAt = now
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO game_templates (id, slug, name, game_category, source_type, version, description, raw_yaml, parsed_spec_json, checksum_sha256, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(slug) DO UPDATE SET
			name = excluded.name,
			game_category = excluded.game_category,
			source_type = excluded.source_type,
			version = excluded.version,
			description = excluded.description,
			raw_yaml = excluded.raw_yaml,
			parsed_spec_json = excluded.parsed_spec_json,
			checksum_sha256 = excluded.checksum_sha256,
			updated_at = excluded.updated_at
	`, t.ID, t.Slug, t.Name, t.GameCategory, t.SourceType, t.Version, t.Description, t.RawYAML, t.ParsedSpecJSON, t.ChecksumSHA256, formatTime(t.CreatedAt), formatTime(t.UpdatedAt))
	if err != nil {
		return nil, err
	}
	return r.GetBySlug(ctx, t.Slug)
}

func (r *templateRepo) GetByID(ctx context.Context, id string) (*domain.GameTemplate, error) {
	return scanTemplate(r.s.reader().QueryRowContext(ctx, `SELECT `+templateSelectCols+` FROM game_templates WHERE id = ?`, id))
}

func (r *templateRepo) GetBySlug(ctx context.Context, slug string) (*domain.GameTemplate, error) {
	return scanTemplate(r.s.reader().QueryRowContext(ctx, `SELECT `+templateSelectCols+` FROM game_templates WHERE slug = ?`, slug))
}

func (r *templateRepo) List(ctx context.Context) ([]domain.GameTemplate, error) {
	rows, err := r.s.reader().QueryContext(ctx, `SELECT `+templateSelectCols+` FROM game_templates ORDER BY source_type DESC, name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.GameTemplate, 0)
	for rows.Next() {
		t, err := scanTemplate(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *t)
	}
	return out, rows.Err()
}

func (r *templateRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM game_templates WHERE id = ?`, id)
	if err != nil && strings.Contains(strings.ToLower(err.Error()), "foreign key") {
		return domain.ErrConflict("TEMPLATE_IN_USE", "このテンプレートを使用中のサーバーが存在するため削除できません。", nil)
	}
	return err
}
