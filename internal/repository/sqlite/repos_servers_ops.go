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

// --- ServerRepository ---

type serverRepo struct{ s *Store }

const serverSelectJoin = `
	SELECT s.id, s.name, s.description, s.owner_id, u.username, s.node_id, n.name,
	       s.template_id, t.slug, t.name, s.external_id, s.status, s.is_suspended, s.suspend_reason,
	       s.cpu_limit_percent, s.memory_limit_mb, s.disk_limit_mb, s.auto_start, s.auto_restart_on_crash,
	       s.max_backups, s.docker_image, s.env_vars_json, s.startup_command_override, s.container_id,
	       s.created_at, s.updated_at
	FROM servers s
	INNER JOIN users u ON u.id = s.owner_id
	INNER JOIN nodes n ON n.id = s.node_id
	INNER JOIN game_templates t ON t.id = s.template_id
`

func scanServer(scanner interface{ Scan(dest ...any) error }) (*domain.Server, error) {
	var srv domain.Server
	var extID sql.NullString
	var suspInt, autoStartInt, autoRestartInt int
	var envJSON, createdStr, updatedStr string
	err := scanner.Scan(
		&srv.ID, &srv.Name, &srv.Description, &srv.OwnerID, &srv.OwnerUsername,
		&srv.NodeID, &srv.NodeName, &srv.TemplateID, &srv.TemplateSlug, &srv.TemplateName,
		&extID, &srv.Status, &suspInt, &srv.SuspendReason,
		&srv.CPULimitPercent, &srv.MemoryLimitMB, &srv.DiskLimitMB, &autoStartInt, &autoRestartInt,
		&srv.MaxBackups, &srv.DockerImage, &envJSON, &srv.StartupCommandOverride, &srv.ContainerID,
		&createdStr, &updatedStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	srv.ExternalID = nullToStrPtr(extID)
	srv.IsSuspended = intToBool(suspInt)
	srv.AutoStart = intToBool(autoStartInt)
	srv.AutoRestartOnCrash = intToBool(autoRestartInt)
	srv.EnvVars = make(map[string]string)
	_ = json.Unmarshal([]byte(envJSON), &srv.EnvVars)
	srv.CreatedAt = parseTime(createdStr)
	srv.UpdatedAt = parseTime(updatedStr)
	return &srv, nil
}

func (r *serverRepo) Create(ctx context.Context, s *domain.Server, ports []domain.ServerPort) error {
	return r.s.WithTx(ctx, func(txStore repository.Store) error {
		txRepo := txStore.Servers().(*serverRepo)
		return txRepo.createInTx(ctx, s, ports)
	})
}

func (r *serverRepo) createInTx(ctx context.Context, s *domain.Server, ports []domain.ServerPort) error {
	now := domain.NowUTC()
	if s.ID == "" {
		s.ID = domain.NewID()
	}
	if s.CreatedAt.IsZero() {
		s.CreatedAt = now
	}
	s.UpdatedAt = now
	if s.EnvVars == nil {
		s.EnvVars = map[string]string{}
	}
	envBytes, _ := json.Marshal(s.EnvVars)

	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO servers (
			id, name, description, owner_id, node_id, template_id, external_id, status,
			is_suspended, suspend_reason, cpu_limit_percent, memory_limit_mb, disk_limit_mb,
			auto_start, auto_restart_on_crash, max_backups, docker_image, env_vars_json,
			startup_command_override, container_id, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, s.ID, s.Name, s.Description, s.OwnerID, s.NodeID, s.TemplateID, strPtrToNull(s.ExternalID), s.Status,
		boolToInt(s.IsSuspended), s.SuspendReason, s.CPULimitPercent, s.MemoryLimitMB, s.DiskLimitMB,
		boolToInt(s.AutoStart), boolToInt(s.AutoRestartOnCrash), s.MaxBackups, s.DockerImage, string(envBytes),
		s.StartupCommandOverride, s.ContainerID, formatTime(s.CreatedAt), formatTime(s.UpdatedAt))
	if isUniqueConstraintErr(err) {
		return domain.ErrConflict("SERVER_EXTERNAL_ID_CONFLICT", "指定された external_id を持つサーバーが既に存在します。", nil)
	}
	if err != nil {
		return err
	}

	s.Ports = make([]domain.ServerPort, 0, len(ports))
	for _, p := range ports {
		if p.ID == "" {
			p.ID = domain.NewID()
		}
		p.ServerID = s.ID
		p.UpdatedAt = now
		if p.TunnelStatus == "" {
			p.TunnelStatus = domain.TunnelStatusStopped
		}
		if p.AssignmentMode == "" {
			p.AssignmentMode = "dynamic"
		}
		_, err := r.s.writer().ExecContext(ctx, `
			INSERT INTO server_ports (
				id, server_id, port_key, name, protocol, container_port, is_primary,
				tunnel_enabled, assignment_mode, reserved_endpoint_id, expires_in, tunnel_status,
				public_address, last_error_code, last_error_message, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, p.ID, p.ServerID, p.PortKey, p.Name, p.Protocol, p.ContainerPort, boolToInt(p.IsPrimary),
			boolToInt(p.TunnelEnabled), p.AssignmentMode, strPtrToNull(p.ReservedEndpointID), p.ExpiresIn, p.TunnelStatus,
			p.PublicAddress, p.LastErrorCode, p.LastErrorMessage, formatTime(p.UpdatedAt))
		if isUniqueConstraintErr(err) {
			return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "指定された予約固定エンドポイントは既に別サーバーに割り当てられています。", nil)
		}
		if err != nil {
			return err
		}
		s.Ports = append(s.Ports, p)
	}
	return nil
}

func (r *serverRepo) GetByID(ctx context.Context, id string) (*domain.Server, error) {
	srv, err := scanServer(r.s.reader().QueryRowContext(ctx, serverSelectJoin+` WHERE s.id = ?`, id))
	if err != nil {
		return nil, err
	}
	ports, err := r.ListPortsByServer(ctx, srv.ID)
	if err != nil {
		return nil, err
	}
	srv.Ports = ports
	return srv, nil
}

func (r *serverRepo) GetByExternalID(ctx context.Context, extID string) (*domain.Server, error) {
	srv, err := scanServer(r.s.reader().QueryRowContext(ctx, serverSelectJoin+` WHERE s.external_id = ?`, strings.TrimSpace(extID)))
	if err != nil {
		return nil, err
	}
	ports, err := r.ListPortsByServer(ctx, srv.ID)
	if err != nil {
		return nil, err
	}
	srv.Ports = ports
	return srv, nil
}

func (r *serverRepo) attachPortsToList(ctx context.Context, list []domain.Server) ([]domain.Server, error) {
	for i := range list {
		ports, err := r.ListPortsByServer(ctx, list[i].ID)
		if err != nil {
			return nil, err
		}
		list[i].Ports = ports
	}
	return list, nil
}

func (r *serverRepo) ListAll(ctx context.Context) ([]domain.Server, error) {
	rows, err := r.s.reader().QueryContext(ctx, serverSelectJoin+` ORDER BY s.created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Server, 0)
	for rows.Next() {
		srv, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *srv)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return r.attachPortsToList(ctx, out)
}

func (r *serverRepo) ListAccessibleByUser(ctx context.Context, userID string) ([]domain.Server, error) {
	rows, err := r.s.reader().QueryContext(ctx, serverSelectJoin+`
		WHERE s.owner_id = ?
		   OR EXISTS (SELECT 1 FROM server_members sm WHERE sm.server_id = s.id AND sm.user_id = ?)
		ORDER BY s.created_at DESC
	`, userID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Server, 0)
	for rows.Next() {
		srv, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *srv)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return r.attachPortsToList(ctx, out)
}

func (r *serverRepo) ListByNode(ctx context.Context, nodeID string) ([]domain.Server, error) {
	rows, err := r.s.reader().QueryContext(ctx, serverSelectJoin+` WHERE s.node_id = ? ORDER BY s.created_at ASC`, nodeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Server, 0)
	for rows.Next() {
		srv, err := scanServer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *srv)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return r.attachPortsToList(ctx, out)
}

func (r *serverRepo) Update(ctx context.Context, s *domain.Server) error {
	s.UpdatedAt = domain.NowUTC()
	envBytes, _ := json.Marshal(s.EnvVars)
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE servers
		SET name = ?, description = ?, owner_id = ?, cpu_limit_percent = ?, memory_limit_mb = ?, disk_limit_mb = ?,
		    auto_start = ?, auto_restart_on_crash = ?, max_backups = ?, docker_image = ?, env_vars_json = ?,
		    startup_command_override = ?, updated_at = ?
		WHERE id = ?
	`, s.Name, s.Description, s.OwnerID, s.CPULimitPercent, s.MemoryLimitMB, s.DiskLimitMB,
		boolToInt(s.AutoStart), boolToInt(s.AutoRestartOnCrash), s.MaxBackups, s.DockerImage, string(envBytes),
		s.StartupCommandOverride, formatTime(s.UpdatedAt), s.ID)
	return err
}

func (r *serverRepo) UpdateStatus(ctx context.Context, id, status, containerID string) error {
	now := formatTime(domain.NowUTC())
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE servers
		SET status = ?, container_id = CASE WHEN ? != '' THEN ? ELSE container_id END, updated_at = ?
		WHERE id = ?
	`, status, containerID, containerID, now, id)
	return err
}

func (r *serverRepo) UpdateSuspension(ctx context.Context, id string, suspended bool, reason string) error {
	now := formatTime(domain.NowUTC())
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE servers SET is_suspended = ?, suspend_reason = ?, updated_at = ? WHERE id = ?
	`, boolToInt(suspended), reason, now, id)
	return err
}

func (r *serverRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM servers WHERE id = ?`, id)
	return err
}

func scanPort(scanner interface{ Scan(dest ...any) error }) (*domain.ServerPort, error) {
	var p domain.ServerPort
	var primInt, enabledInt int
	var resID sql.NullString
	var updatedStr string
	err := scanner.Scan(
		&p.ID, &p.ServerID, &p.PortKey, &p.Name, &p.Protocol, &p.ContainerPort,
		&primInt, &enabledInt, &p.AssignmentMode, &resID, &p.ExpiresIn, &p.TunnelStatus,
		&p.PublicAddress, &p.LastErrorCode, &p.LastErrorMessage, &updatedStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	p.IsPrimary = intToBool(primInt)
	p.TunnelEnabled = intToBool(enabledInt)
	p.ReservedEndpointID = nullToStrPtr(resID)
	p.UpdatedAt = parseTime(updatedStr)
	return &p, nil
}

const portSelectCols = `id, server_id, port_key, name, protocol, container_port, is_primary, tunnel_enabled, assignment_mode, reserved_endpoint_id, expires_in, tunnel_status, public_address, last_error_code, last_error_message, updated_at`

func (r *serverRepo) GetPortByID(ctx context.Context, portID string) (*domain.ServerPort, error) {
	return scanPort(r.s.reader().QueryRowContext(ctx, `SELECT `+portSelectCols+` FROM server_ports WHERE id = ?`, portID))
}

func (r *serverRepo) ListPortsByServer(ctx context.Context, serverID string) ([]domain.ServerPort, error) {
	rows, err := r.s.reader().QueryContext(ctx, `SELECT `+portSelectCols+` FROM server_ports WHERE server_id = ? ORDER BY is_primary DESC, container_port ASC`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.ServerPort, 0)
	for rows.Next() {
		p, err := scanPort(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

func (r *serverRepo) UpdatePortTunnelConfig(ctx context.Context, p *domain.ServerPort) error {
	p.UpdatedAt = domain.NowUTC()
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE server_ports
		SET tunnel_enabled = ?, assignment_mode = ?, reserved_endpoint_id = ?, expires_in = ?, updated_at = ?
		WHERE id = ?
	`, boolToInt(p.TunnelEnabled), p.AssignmentMode, strPtrToNull(p.ReservedEndpointID), p.ExpiresIn, formatTime(p.UpdatedAt), p.ID)
	if isUniqueConstraintErr(err) {
		return domain.ErrConflict("RESERVED_ENDPOINT_IN_USE", "指定された予約固定エンドポイントは既に別サーバーに割り当てられています。", nil)
	}
	return err
}

func (r *serverRepo) UpdatePortTunnelRuntime(ctx context.Context, serverID, portKey, status, publicAddr, errCode, errMsg string) error {
	now := formatTime(domain.NowUTC())
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE server_ports
		SET tunnel_status = ?,
		    public_address = CASE WHEN ? != '' THEN ? WHEN ? = 'stopped' THEN '' ELSE public_address END,
		    last_error_code = ?,
		    last_error_message = ?,
		    updated_at = ?
		WHERE server_id = ? AND port_key = ?
	`, status, publicAddr, publicAddr, status, errCode, errMsg, now, serverID, portKey)
	return err
}

func (r *serverRepo) ResetServerPortsRuntime(ctx context.Context, serverID, status string) error {
	now := formatTime(domain.NowUTC())
	clearAddr := status == domain.TunnelStatusStopped
	if clearAddr {
		_, err := r.s.writer().ExecContext(ctx, `
			UPDATE server_ports SET tunnel_status = ?, public_address = '', last_error_code = '', last_error_message = '', updated_at = ?
			WHERE server_id = ?
		`, status, now, serverID)
		return err
	}
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE server_ports SET tunnel_status = ?, updated_at = ? WHERE server_id = ? AND tunnel_enabled = 1
	`, status, now, serverID)
	return err
}

func (r *serverRepo) UpsertMember(ctx context.Context, m *domain.ServerMember) error {
	if m.ID == "" {
		m.ID = domain.NewID()
	}
	if m.CreatedAt.IsZero() {
		m.CreatedAt = domain.NowUTC()
	}
	permBytes, _ := json.Marshal(m.Permissions)
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO server_members (id, server_id, user_id, role_preset, permissions_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(server_id, user_id) DO UPDATE SET
			role_preset = excluded.role_preset,
			permissions_json = excluded.permissions_json
	`, m.ID, m.ServerID, m.UserID, m.RolePreset, string(permBytes), formatTime(m.CreatedAt))
	return err
}

func (r *serverRepo) GetMember(ctx context.Context, serverID, userID string) (*domain.ServerMember, error) {
	var m domain.ServerMember
	var permJSON, createdStr string
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT sm.id, sm.server_id, sm.user_id, u.username, u.email, sm.role_preset, sm.permissions_json, sm.created_at
		FROM server_members sm
		INNER JOIN users u ON u.id = sm.user_id
		WHERE sm.server_id = ? AND sm.user_id = ?
	`, serverID, userID).Scan(&m.ID, &m.ServerID, &m.UserID, &m.Username, &m.Email, &m.RolePreset, &permJSON, &createdStr)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(permJSON), &m.Permissions)
	m.CreatedAt = parseTime(createdStr)
	return &m, nil
}

func (r *serverRepo) ListMembers(ctx context.Context, serverID string) ([]domain.ServerMember, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT sm.id, sm.server_id, sm.user_id, u.username, u.email, sm.role_preset, sm.permissions_json, sm.created_at
		FROM server_members sm
		INNER JOIN users u ON u.id = sm.user_id
		WHERE sm.server_id = ?
		ORDER BY sm.created_at ASC
	`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.ServerMember, 0)
	for rows.Next() {
		var m domain.ServerMember
		var permJSON, createdStr string
		if err := rows.Scan(&m.ID, &m.ServerID, &m.UserID, &m.Username, &m.Email, &m.RolePreset, &permJSON, &createdStr); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(permJSON), &m.Permissions)
		m.CreatedAt = parseTime(createdStr)
		out = append(out, m)
	}
	return out, rows.Err()
}

func (r *serverRepo) DeleteMember(ctx context.Context, serverID, userID string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM server_members WHERE server_id = ? AND user_id = ?`, serverID, userID)
	return err
}

// --- BackupRepository ---

type backupRepo struct{ s *Store }

func scanBackup(scanner interface{ Scan(dest ...any) error }) (*domain.Backup, error) {
	var b domain.Backup
	var lockedInt int
	var createdStr string
	var compNull sql.NullString
	err := scanner.Scan(&b.ID, &b.ServerID, &b.Name, &b.StorageDriver, &b.StoragePath, &b.SizeBytes, &b.ChecksumSHA256, &lockedInt, &b.Status, &createdStr, &compNull)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	b.IsLocked = intToBool(lockedInt)
	b.CreatedAt = parseTime(createdStr)
	b.CompletedAt = parseTimePtr(compNull)
	return &b, nil
}

func (r *backupRepo) Create(ctx context.Context, b *domain.Backup) error {
	if b.ID == "" {
		b.ID = domain.NewID()
	}
	if b.CreatedAt.IsZero() {
		b.CreatedAt = domain.NowUTC()
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO backups (id, server_id, name, storage_driver, storage_path, size_bytes, checksum_sha256, is_locked, status, created_at, completed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, b.ID, b.ServerID, b.Name, b.StorageDriver, b.StoragePath, b.SizeBytes, b.ChecksumSHA256, boolToInt(b.IsLocked), b.Status, formatTime(b.CreatedAt), formatTimePtr(b.CompletedAt))
	return err
}

func (r *backupRepo) GetByID(ctx context.Context, id string) (*domain.Backup, error) {
	return scanBackup(r.s.reader().QueryRowContext(ctx, `
		SELECT id, server_id, name, storage_driver, storage_path, size_bytes, checksum_sha256, is_locked, status, created_at, completed_at
		FROM backups WHERE id = ?
	`, id))
}

func (r *backupRepo) ListByServer(ctx context.Context, serverID string) ([]domain.Backup, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT id, server_id, name, storage_driver, storage_path, size_bytes, checksum_sha256, is_locked, status, created_at, completed_at
		FROM backups WHERE server_id = ? ORDER BY created_at DESC
	`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Backup, 0)
	for rows.Next() {
		b, err := scanBackup(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *b)
	}
	return out, rows.Err()
}

func (r *backupRepo) Update(ctx context.Context, b *domain.Backup) error {
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE backups
		SET name = ?, storage_path = ?, size_bytes = ?, checksum_sha256 = ?, is_locked = ?, status = ?, completed_at = ?
		WHERE id = ?
	`, b.Name, b.StoragePath, b.SizeBytes, b.ChecksumSHA256, boolToInt(b.IsLocked), b.Status, formatTimePtr(b.CompletedAt), b.ID)
	return err
}

func (r *backupRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM backups WHERE id = ?`, id)
	return err
}

func (r *backupRepo) FailInterrupted(ctx context.Context) error {
	_, err := r.s.writer().ExecContext(ctx, `UPDATE backups SET status = 'failed' WHERE status = 'creating'`)
	return err
}

// --- APIKeyRepository ---

type apiKeyRepo struct{ s *Store }

func scanAPIKey(scanner interface{ Scan(dest ...any) error }) (*domain.ExternalAPIKey, error) {
	var k domain.ExternalAPIKey
	var scopesJSON, ipsJSON, createdStr string
	var expNull, lastNull, createdByNull sql.NullString
	var revInt int
	err := scanner.Scan(&k.ID, &k.Name, &k.KeyPrefix, &k.KeyHash, &scopesJSON, &ipsJSON, &expNull, &lastNull, &revInt, &createdByNull, &createdStr)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(scopesJSON), &k.Scopes)
	_ = json.Unmarshal([]byte(ipsJSON), &k.AllowedIPs)
	if k.AllowedIPs == nil {
		k.AllowedIPs = []string{}
	}
	k.ExpiresAt = parseTimePtr(expNull)
	k.LastUsedAt = parseTimePtr(lastNull)
	k.IsRevoked = intToBool(revInt)
	k.CreatedBy = nullToStrPtr(createdByNull)
	k.CreatedAt = parseTime(createdStr)
	return &k, nil
}

func (r *apiKeyRepo) Create(ctx context.Context, k *domain.ExternalAPIKey) error {
	if k.ID == "" {
		k.ID = domain.NewID()
	}
	if k.CreatedAt.IsZero() {
		k.CreatedAt = domain.NowUTC()
	}
	if k.AllowedIPs == nil {
		k.AllowedIPs = []string{}
	}
	scopesBytes, _ := json.Marshal(k.Scopes)
	ipsBytes, _ := json.Marshal(k.AllowedIPs)
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO external_api_keys (id, name, key_prefix, key_hash, scopes_json, allowed_ips_json, expires_at, last_used_at, is_revoked, created_by, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, k.ID, k.Name, k.KeyPrefix, k.KeyHash, string(scopesBytes), string(ipsBytes),
		formatTimePtr(k.ExpiresAt), formatTimePtr(k.LastUsedAt), boolToInt(k.IsRevoked), strPtrToNull(k.CreatedBy), formatTime(k.CreatedAt))
	return err
}

func (r *apiKeyRepo) GetByHash(ctx context.Context, hash string) (*domain.ExternalAPIKey, error) {
	return scanAPIKey(r.s.reader().QueryRowContext(ctx, `
		SELECT id, name, key_prefix, key_hash, scopes_json, allowed_ips_json, expires_at, last_used_at, is_revoked, created_by, created_at
		FROM external_api_keys WHERE key_hash = ?
	`, hash))
}

func (r *apiKeyRepo) List(ctx context.Context) ([]domain.ExternalAPIKey, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT id, name, key_prefix, key_hash, scopes_json, allowed_ips_json, expires_at, last_used_at, is_revoked, created_by, created_at
		FROM external_api_keys ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.ExternalAPIKey, 0)
	for rows.Next() {
		k, err := scanAPIKey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *k)
	}
	return out, rows.Err()
}

func (r *apiKeyRepo) TouchLastUsed(ctx context.Context, id string, at time.Time) error {
	_, err := r.s.writer().ExecContext(ctx, `UPDATE external_api_keys SET last_used_at = ? WHERE id = ?`, formatTime(at), id)
	return err
}

func (r *apiKeyRepo) Revoke(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `UPDATE external_api_keys SET is_revoked = 1 WHERE id = ?`, id)
	return err
}

func (r *apiKeyRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM external_api_keys WHERE id = ?`, id)
	return err
}

func (r *apiKeyRepo) GetIdempotency(ctx context.Context, keyHash string, now time.Time) (*domain.IdempotencyRecord, error) {
	var rec domain.IdempotencyRecord
	var expStr, createdStr string
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT key_hash, api_key_id, request_fingerprint, response_status, response_body_json, expires_at, created_at
		FROM idempotency_keys WHERE key_hash = ?
	`, keyHash).Scan(&rec.KeyHash, &rec.APIKeyID, &rec.RequestFingerprint, &rec.ResponseStatus, &rec.ResponseBodyJSON, &expStr, &createdStr)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	rec.ExpiresAt = parseTime(expStr)
	rec.CreatedAt = parseTime(createdStr)
	if rec.ExpiresAt.Before(now) {
		return nil, domain.ErrNoRows
	}
	return &rec, nil
}

func (r *apiKeyRepo) ReserveIdempotency(ctx context.Context, rec *domain.IdempotencyRecord) (bool, error) {
	result, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO idempotency_keys (key_hash, api_key_id, request_fingerprint, response_status, response_body_json, expires_at, created_at)
		VALUES (?, ?, ?, 0, '', ?, ?)
		ON CONFLICT(key_hash) DO UPDATE SET
			request_fingerprint = excluded.request_fingerprint,
			response_status = excluded.response_status,
			response_body_json = excluded.response_body_json,
			expires_at = excluded.expires_at,
			created_at = excluded.created_at
		WHERE julianday(idempotency_keys.expires_at) <= julianday(excluded.created_at)
	`, rec.KeyHash, rec.APIKeyID, rec.RequestFingerprint, formatTime(rec.ExpiresAt), formatTime(rec.CreatedAt))
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count == 1, err
}

func (r *apiKeyRepo) CompleteIdempotency(ctx context.Context, rec *domain.IdempotencyRecord) error {
	result, err := r.s.writer().ExecContext(ctx, `
		UPDATE idempotency_keys SET response_status = ?, response_body_json = ?, expires_at = ?
		WHERE key_hash = ? AND created_at = ? AND response_status = 0
	`, rec.ResponseStatus, rec.ResponseBodyJSON, formatTime(rec.ExpiresAt), rec.KeyHash, formatTime(rec.CreatedAt))
	if err != nil {
		return err
	}
	if count, err := result.RowsAffected(); err != nil || count != 1 {
		if err != nil {
			return err
		}
		return domain.ErrNoRows
	}
	return nil
}

func (r *apiKeyRepo) PurgeExpiredIdempotency(ctx context.Context, now time.Time) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM idempotency_keys WHERE expires_at < ?`, formatTime(now))
	return err
}

// --- WebhookRepository ---

type webhookRepo struct{ s *Store }

func (r *webhookRepo) CreateEndpoint(ctx context.Context, ep *domain.WebhookEndpoint) error {
	if ep.ID == "" {
		ep.ID = domain.NewID()
	}
	if ep.CreatedAt.IsZero() {
		ep.CreatedAt = domain.NowUTC()
	}
	evBytes, _ := json.Marshal(ep.Events)
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO webhook_endpoints (id, name, target_url, signing_secret_enc, events_json, is_active, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`, ep.ID, ep.Name, ep.TargetURL, ep.SigningSecretEnc, string(evBytes), boolToInt(ep.IsActive), formatTime(ep.CreatedAt))
	return err
}

func (r *webhookRepo) GetEndpointByID(ctx context.Context, id string) (*domain.WebhookEndpoint, error) {
	var ep domain.WebhookEndpoint
	var evJSON, createdStr string
	var activeInt int
	err := r.s.reader().QueryRowContext(ctx, `
		SELECT id, name, target_url, signing_secret_enc, events_json, is_active, created_at
		FROM webhook_endpoints WHERE id = ?
	`, id).Scan(&ep.ID, &ep.Name, &ep.TargetURL, &ep.SigningSecretEnc, &evJSON, &activeInt, &createdStr)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(evJSON), &ep.Events)
	ep.IsActive = intToBool(activeInt)
	ep.CreatedAt = parseTime(createdStr)
	return &ep, nil
}

func (r *webhookRepo) ListEndpoints(ctx context.Context) ([]domain.WebhookEndpoint, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT id, name, target_url, signing_secret_enc, events_json, is_active, created_at
		FROM webhook_endpoints ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.WebhookEndpoint, 0)
	for rows.Next() {
		var ep domain.WebhookEndpoint
		var evJSON, createdStr string
		var activeInt int
		if err := rows.Scan(&ep.ID, &ep.Name, &ep.TargetURL, &ep.SigningSecretEnc, &evJSON, &activeInt, &createdStr); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(evJSON), &ep.Events)
		ep.IsActive = intToBool(activeInt)
		ep.CreatedAt = parseTime(createdStr)
		out = append(out, ep)
	}
	return out, rows.Err()
}

func (r *webhookRepo) DeleteEndpoint(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM webhook_endpoints WHERE id = ?`, id)
	return err
}

func (r *webhookRepo) CreateDelivery(ctx context.Context, d *domain.WebhookDelivery) error {
	if d.ID == "" {
		d.ID = domain.NewID()
	}
	if d.CreatedAt.IsZero() {
		d.CreatedAt = domain.NowUTC()
	}
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO webhook_deliveries (id, endpoint_id, event_type, payload_json, http_status, attempt_count, next_retry_at, status, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, d.ID, d.EndpointID, d.EventType, d.PayloadJSON, d.HTTPStatus, d.AttemptCount, formatTimePtr(d.NextRetryAt), d.Status, formatTime(d.CreatedAt))
	return err
}

func (r *webhookRepo) UpdateDelivery(ctx context.Context, d *domain.WebhookDelivery) error {
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE webhook_deliveries
		SET http_status = ?, attempt_count = ?, next_retry_at = ?, status = ?
		WHERE id = ?
	`, d.HTTPStatus, d.AttemptCount, formatTimePtr(d.NextRetryAt), d.Status, d.ID)
	return err
}

func (r *webhookRepo) ListDeliveries(ctx context.Context, limit int) ([]domain.WebhookDelivery, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT id, endpoint_id, event_type, payload_json, http_status, attempt_count, next_retry_at, status, created_at
		FROM webhook_deliveries ORDER BY created_at DESC LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.WebhookDelivery, 0)
	for rows.Next() {
		var d domain.WebhookDelivery
		var retryNull sql.NullString
		var createdStr string
		if err := rows.Scan(&d.ID, &d.EndpointID, &d.EventType, &d.PayloadJSON, &d.HTTPStatus, &d.AttemptCount, &retryNull, &d.Status, &createdStr); err != nil {
			return nil, err
		}
		d.NextRetryAt = parseTimePtr(retryNull)
		d.CreatedAt = parseTime(createdStr)
		out = append(out, d)
	}
	return out, rows.Err()
}

// --- AuditLogRepository ---

type auditLogRepo struct{ s *Store }

func (r *auditLogRepo) Create(ctx context.Context, l *domain.AuditLog) error {
	if l.ID == "" {
		l.ID = domain.NewID()
	}
	if l.CreatedAt.IsZero() {
		l.CreatedAt = domain.NowUTC()
	}
	if l.Metadata == nil {
		l.Metadata = map[string]any{}
	}
	metaBytes, _ := json.Marshal(l.Metadata)
	_, err := r.s.writer().ExecContext(ctx, `
		INSERT INTO audit_logs (id, actor_type, actor_id, actor_name, server_id, action, target_type, target_id, ip_address, metadata_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, l.ID, l.ActorType, strPtrToNull(l.ActorID), l.ActorName, strPtrToNull(l.ServerID), l.Action, l.TargetType, l.TargetID, l.IPAddress, string(metaBytes), formatTime(l.CreatedAt))
	return err
}

func (r *auditLogRepo) List(ctx context.Context, serverID *string, limit int) ([]domain.AuditLog, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var rows *sql.Rows
	var err error
	if serverID != nil && *serverID != "" {
		rows, err = r.s.reader().QueryContext(ctx, `
			SELECT id, actor_type, actor_id, actor_name, server_id, action, target_type, target_id, ip_address, metadata_json, created_at
			FROM audit_logs WHERE server_id = ? ORDER BY created_at DESC LIMIT ?
		`, *serverID, limit)
	} else {
		rows, err = r.s.reader().QueryContext(ctx, `
			SELECT id, actor_type, actor_id, actor_name, server_id, action, target_type, target_id, ip_address, metadata_json, created_at
			FROM audit_logs ORDER BY created_at DESC LIMIT ?
		`, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.AuditLog, 0)
	for rows.Next() {
		var l domain.AuditLog
		var actorNull, srvNull sql.NullString
		var metaJSON, createdStr string
		if err := rows.Scan(&l.ID, &l.ActorType, &actorNull, &l.ActorName, &srvNull, &l.Action, &l.TargetType, &l.TargetID, &l.IPAddress, &metaJSON, &createdStr); err != nil {
			return nil, err
		}
		l.ActorID = nullToStrPtr(actorNull)
		l.ServerID = nullToStrPtr(srvNull)
		l.Metadata = map[string]any{}
		_ = json.Unmarshal([]byte(metaJSON), &l.Metadata)
		l.CreatedAt = parseTime(createdStr)
		out = append(out, l)
	}
	return out, rows.Err()
}

// --- ScheduleRepository ---

type scheduleRepo struct{ s *Store }

func scanSchedule(scanner interface{ Scan(dest ...any) error }) (*domain.Schedule, error) {
	var sc domain.Schedule
	var onlineInt, activeInt int
	var lastRun, nextRun sql.NullString
	var createdStr string
	err := scanner.Scan(
		&sc.ID, &sc.ServerID, &sc.Name, &sc.CronExpr,
		&onlineInt, &activeInt, &lastRun, &nextRun, &createdStr,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, domain.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	sc.OnlyWhenOnline = intToBool(onlineInt)
	sc.IsActive = intToBool(activeInt)
	sc.LastRunAt = parseTimePtr(lastRun)
	sc.NextRunAt = parseTimePtr(nextRun)
	sc.CreatedAt = parseTime(createdStr)
	return &sc, nil
}

const scheduleSelectCols = `id, server_id, name, cron_expr, only_when_online, is_active, last_run_at, next_run_at, created_at`

func (r *scheduleRepo) listTasks(ctx context.Context, scheduleID string) ([]domain.ScheduleTask, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT id, schedule_id, sequence_order, action_type, payload_json, delay_seconds
		FROM schedule_tasks WHERE schedule_id = ? ORDER BY sequence_order ASC
	`, scheduleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.ScheduleTask, 0)
	for rows.Next() {
		var t domain.ScheduleTask
		var payloadJSON string
		if err := rows.Scan(&t.ID, &t.ScheduleID, &t.SequenceOrder, &t.ActionType, &payloadJSON, &t.DelaySeconds); err != nil {
			return nil, err
		}
		t.Payload = map[string]any{}
		_ = json.Unmarshal([]byte(payloadJSON), &t.Payload)
		out = append(out, t)
	}
	return out, rows.Err()
}

func (r *scheduleRepo) Create(ctx context.Context, sc *domain.Schedule, tasks []domain.ScheduleTask) error {
	if sc.ID == "" {
		sc.ID = domain.NewID()
	}
	if sc.CreatedAt.IsZero() {
		sc.CreatedAt = domain.NowUTC()
	}
	return r.s.WithTx(ctx, func(tx repository.Store) error {
		ts := tx.(*Store)
		_, err := ts.writer().ExecContext(ctx, `
			INSERT INTO schedules (id, server_id, name, cron_expr, only_when_online, is_active, last_run_at, next_run_at, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, sc.ID, sc.ServerID, sc.Name, sc.CronExpr, boolToInt(sc.OnlyWhenOnline), boolToInt(sc.IsActive),
			formatTimePtr(sc.LastRunAt), formatTimePtr(sc.NextRunAt), formatTime(sc.CreatedAt))
		if err != nil {
			return err
		}
		for i, t := range tasks {
			if t.ID == "" {
				t.ID = domain.NewID()
			}
			seq := t.SequenceOrder
			if seq <= 0 {
				seq = i + 1
			}
			payloadBytes, _ := json.Marshal(t.Payload)
			if len(t.Payload) == 0 {
				payloadBytes = []byte("{}")
			}
			if _, err := ts.writer().ExecContext(ctx, `
				INSERT INTO schedule_tasks (id, schedule_id, sequence_order, action_type, payload_json, delay_seconds)
				VALUES (?, ?, ?, ?, ?, ?)
			`, t.ID, sc.ID, seq, t.ActionType, string(payloadBytes), t.DelaySeconds); err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *scheduleRepo) GetByID(ctx context.Context, id string) (*domain.Schedule, error) {
	sc, err := scanSchedule(r.s.reader().QueryRowContext(ctx, `SELECT `+scheduleSelectCols+` FROM schedules WHERE id = ?`, id))
	if err != nil {
		return nil, err
	}
	tasks, err := r.listTasks(ctx, sc.ID)
	if err != nil {
		return nil, err
	}
	sc.Tasks = tasks
	return sc, nil
}

func (r *scheduleRepo) ListByServer(ctx context.Context, serverID string) ([]domain.Schedule, error) {
	rows, err := r.s.reader().QueryContext(ctx, `SELECT `+scheduleSelectCols+` FROM schedules WHERE server_id = ? ORDER BY created_at ASC`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Schedule, 0)
	for rows.Next() {
		sc, err := scanSchedule(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *sc)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		tasks, err := r.listTasks(ctx, out[i].ID)
		if err != nil {
			return nil, err
		}
		out[i].Tasks = tasks
	}
	return out, nil
}

func (r *scheduleRepo) ListDue(ctx context.Context, now time.Time) ([]domain.Schedule, error) {
	rows, err := r.s.reader().QueryContext(ctx, `
		SELECT `+scheduleSelectCols+` FROM schedules
		WHERE is_active = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
	`, formatTime(now))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]domain.Schedule, 0)
	for rows.Next() {
		sc, err := scanSchedule(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *sc)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		tasks, _ := r.listTasks(ctx, out[i].ID)
		out[i].Tasks = tasks
	}
	return out, nil
}

func (r *scheduleRepo) Update(ctx context.Context, sc *domain.Schedule, tasks []domain.ScheduleTask) error {
	return r.s.WithTx(ctx, func(tx repository.Store) error {
		ts := tx.(*Store)
		_, err := ts.writer().ExecContext(ctx, `
			UPDATE schedules
			SET name = ?, cron_expr = ?, only_when_online = ?, is_active = ?, next_run_at = ?
			WHERE id = ?
		`, sc.Name, sc.CronExpr, boolToInt(sc.OnlyWhenOnline), boolToInt(sc.IsActive), formatTimePtr(sc.NextRunAt), sc.ID)
		if err != nil {
			return err
		}
		if tasks != nil {
			if _, err := ts.writer().ExecContext(ctx, `DELETE FROM schedule_tasks WHERE schedule_id = ?`, sc.ID); err != nil {
				return err
			}
			for i, t := range tasks {
				if t.ID == "" {
					t.ID = domain.NewID()
				}
				seq := t.SequenceOrder
				if seq <= 0 {
					seq = i + 1
				}
				payloadBytes, _ := json.Marshal(t.Payload)
				if len(t.Payload) == 0 {
					payloadBytes = []byte("{}")
				}
				if _, err := ts.writer().ExecContext(ctx, `
					INSERT INTO schedule_tasks (id, schedule_id, sequence_order, action_type, payload_json, delay_seconds)
					VALUES (?, ?, ?, ?, ?, ?)
				`, t.ID, sc.ID, seq, t.ActionType, string(payloadBytes), t.DelaySeconds); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func (r *scheduleRepo) UpdateRunTimestamps(ctx context.Context, id string, lastRun time.Time, nextRun *time.Time) error {
	_, err := r.s.writer().ExecContext(ctx, `
		UPDATE schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?
	`, formatTime(lastRun), formatTimePtr(nextRun), id)
	return err
}

func (r *scheduleRepo) Delete(ctx context.Context, id string) error {
	_, err := r.s.writer().ExecContext(ctx, `DELETE FROM schedules WHERE id = ?`, id)
	return err
}
