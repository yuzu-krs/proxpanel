-- 0001_initial_schema.sql
-- Portable ANSI-style schema for SQLite (WAL) with clean 1:1 mapping to future PostgreSQL.

CREATE TABLE IF NOT EXISTS system_settings (
    key        TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    email           TEXT NOT NULL UNIQUE,
    username        TEXT NOT NULL UNIQUE,
    display_name    TEXT NOT NULL,
    password_hash   TEXT NOT NULL,
    global_role     TEXT NOT NULL CHECK (global_role IN ('admin', 'user')),
    totp_enabled    INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
    totp_secret_enc TEXT NOT NULL DEFAULT '',
    external_id     TEXT UNIQUE,
    is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL UNIQUE,
    csrf_token  TEXT NOT NULL,
    ip_address  TEXT NOT NULL,
    user_agent  TEXT NOT NULL,
    expires_at  TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS personal_access_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    last_used_at TEXT,
    expires_at   TEXT,
    created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pat_user_id ON personal_access_tokens(user_id);

CREATE TABLE IF NOT EXISTS nodes (
    id                     TEXT PRIMARY KEY,
    name                   TEXT NOT NULL UNIQUE,
    is_local               INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
    address                TEXT NOT NULL,
    cert_fingerprint       TEXT NOT NULL DEFAULT '',
    enrollment_token_hash  TEXT NOT NULL DEFAULT '',
    enrollment_expires_at  TEXT,
    status                 TEXT NOT NULL CHECK (status IN ('online', 'offline', 'maintenance')),
    memory_total_mb        INTEGER NOT NULL DEFAULT 8192,
    disk_total_mb          INTEGER NOT NULL DEFAULT 102400,
    proxlane_cli_version   TEXT NOT NULL DEFAULT '',
    last_seen_at           TEXT,
    created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proxlane_config (
    id                      TEXT PRIMARY KEY CHECK (id = 'default'),
    agent_token_enc         TEXT NOT NULL DEFAULT '',
    token_masked            TEXT NOT NULL DEFAULT '',
    plan_name               TEXT NOT NULL DEFAULT 'unconfigured',
    max_concurrent_tunnels  INTEGER NOT NULL DEFAULT 0,
    max_reserved_tcp        INTEGER NOT NULL DEFAULT 0,
    max_reserved_udp        INTEGER NOT NULL DEFAULT 0,
    udp_allowed             INTEGER NOT NULL DEFAULT 0 CHECK (udp_allowed IN (0, 1)),
    external_active_tunnels INTEGER NOT NULL DEFAULT 0,
    bandwidth_used_bytes    INTEGER NOT NULL DEFAULT 0,
    bandwidth_limit_bytes   INTEGER NOT NULL DEFAULT 0,
    sync_status             TEXT NOT NULL DEFAULT 'unconfigured' CHECK (sync_status IN ('unconfigured', 'synced', 'degraded', 'auth_error')),
    last_synced_at          TEXT,
    updated_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proxlane_reserved_endpoints (
    id                 TEXT PRIMARY KEY,
    remote_endpoint_id TEXT NOT NULL UNIQUE,
    protocol           TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp')),
    subdomain          TEXT NOT NULL DEFAULT '',
    remote_port        INTEGER NOT NULL,
    public_host        TEXT NOT NULL,
    notes              TEXT NOT NULL DEFAULT '',
    synced_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_templates (
    id               TEXT PRIMARY KEY,
    slug             TEXT NOT NULL UNIQUE,
    name             TEXT NOT NULL,
    game_category    TEXT NOT NULL,
    source_type      TEXT NOT NULL CHECK (source_type IN ('official', 'custom')),
    version          TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    raw_yaml         TEXT NOT NULL,
    parsed_spec_json TEXT NOT NULL,
    checksum_sha256  TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS servers (
    id                       TEXT PRIMARY KEY,
    name                     TEXT NOT NULL,
    description              TEXT NOT NULL DEFAULT '',
    owner_id                 TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    node_id                  TEXT NOT NULL REFERENCES nodes(id) ON DELETE RESTRICT,
    template_id              TEXT NOT NULL REFERENCES game_templates(id) ON DELETE RESTRICT,
    external_id              TEXT UNIQUE,
    status                   TEXT NOT NULL CHECK (status IN ('installing', 'stopped', 'starting', 'running', 'stopping', 'crashed', 'install_failed')),
    is_suspended             INTEGER NOT NULL DEFAULT 0 CHECK (is_suspended IN (0, 1)),
    suspend_reason           TEXT NOT NULL DEFAULT '',
    cpu_limit_percent        INTEGER NOT NULL,
    memory_limit_mb          INTEGER NOT NULL,
    disk_limit_mb            INTEGER NOT NULL,
    auto_start               INTEGER NOT NULL DEFAULT 0 CHECK (auto_start IN (0, 1)),
    auto_restart_on_crash    INTEGER NOT NULL DEFAULT 1 CHECK (auto_restart_on_crash IN (0, 1)),
    max_backups              INTEGER NOT NULL DEFAULT 3,
    docker_image             TEXT NOT NULL,
    env_vars_json            TEXT NOT NULL,
    startup_command_override TEXT NOT NULL DEFAULT '',
    container_id             TEXT NOT NULL DEFAULT '',
    created_at               TEXT NOT NULL,
    updated_at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_servers_owner_created ON servers(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_servers_node_status ON servers(node_id, status);

CREATE TABLE IF NOT EXISTS server_ports (
    id                   TEXT PRIMARY KEY,
    server_id            TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    port_key             TEXT NOT NULL,
    name                 TEXT NOT NULL,
    protocol             TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp')),
    container_port       INTEGER NOT NULL,
    is_primary           INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    tunnel_enabled       INTEGER NOT NULL DEFAULT 1 CHECK (tunnel_enabled IN (0, 1)),
    assignment_mode      TEXT NOT NULL DEFAULT 'dynamic' CHECK (assignment_mode IN ('dynamic', 'reserved')),
    reserved_endpoint_id TEXT UNIQUE REFERENCES proxlane_reserved_endpoints(id) ON DELETE SET NULL,
    tunnel_status        TEXT NOT NULL DEFAULT 'stopped' CHECK (tunnel_status IN ('stopped', 'starting', 'connected', 'reconnecting', 'error')),
    public_address       TEXT NOT NULL DEFAULT '',
    last_error_code      TEXT NOT NULL DEFAULT '',
    last_error_message   TEXT NOT NULL DEFAULT '',
    updated_at           TEXT NOT NULL,
    UNIQUE (server_id, protocol, container_port)
);
CREATE INDEX IF NOT EXISTS idx_server_ports_server_id ON server_ports(server_id);

CREATE TABLE IF NOT EXISTS server_members (
    id               TEXT PRIMARY KEY,
    server_id        TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_preset      TEXT NOT NULL CHECK (role_preset IN ('operator', 'developer', 'viewer', 'custom')),
    permissions_json TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    UNIQUE (server_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_server_members_user_id ON server_members(user_id, server_id);

CREATE TABLE IF NOT EXISTS backups (
    id              TEXT PRIMARY KEY,
    server_id       TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    storage_driver  TEXT NOT NULL CHECK (storage_driver IN ('local', 's3')),
    storage_path    TEXT NOT NULL DEFAULT '',
    size_bytes      INTEGER NOT NULL DEFAULT 0,
    checksum_sha256 TEXT NOT NULL DEFAULT '',
    is_locked       INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0, 1)),
    status          TEXT NOT NULL CHECK (status IN ('creating', 'completed', 'failed', 'restoring')),
    created_at      TEXT NOT NULL,
    completed_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_backups_server_created ON backups(server_id, created_at DESC);

CREATE TABLE IF NOT EXISTS schedules (
    id               TEXT PRIMARY KEY,
    server_id        TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name             TEXT NOT NULL,
    cron_expr        TEXT NOT NULL,
    only_when_online INTEGER NOT NULL DEFAULT 0 CHECK (only_when_online IN (0, 1)),
    is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    last_run_at      TEXT,
    next_run_at      TEXT,
    created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_tasks (
    id             TEXT PRIMARY KEY,
    schedule_id    TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
    sequence_order INTEGER NOT NULL,
    action_type    TEXT NOT NULL CHECK (action_type IN ('command', 'power', 'backup')),
    payload_json   TEXT NOT NULL,
    delay_seconds  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS external_api_keys (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    key_prefix       TEXT NOT NULL,
    key_hash         TEXT NOT NULL UNIQUE,
    scopes_json      TEXT NOT NULL,
    allowed_ips_json TEXT NOT NULL DEFAULT '[]',
    expires_at       TEXT,
    last_used_at     TEXT,
    is_revoked       INTEGER NOT NULL DEFAULT 0 CHECK (is_revoked IN (0, 1)),
    created_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key_hash            TEXT PRIMARY KEY,
    api_key_id          TEXT NOT NULL REFERENCES external_api_keys(id) ON DELETE CASCADE,
    request_fingerprint TEXT NOT NULL,
    response_status     INTEGER NOT NULL,
    response_body_json  TEXT NOT NULL,
    expires_at          TEXT NOT NULL,
    created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at ON idempotency_keys(expires_at);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    target_url         TEXT NOT NULL,
    signing_secret_enc TEXT NOT NULL,
    events_json        TEXT NOT NULL,
    is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id            TEXT PRIMARY KEY,
    endpoint_id   TEXT NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
    event_type    TEXT NOT NULL,
    payload_json  TEXT NOT NULL,
    http_status   INTEGER NOT NULL DEFAULT 0,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    next_retry_at TEXT,
    status        TEXT NOT NULL CHECK (status IN ('pending', 'delivered', 'dead')),
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status ON webhook_deliveries(status, next_retry_at);

CREATE TABLE IF NOT EXISTS audit_logs (
    id            TEXT PRIMARY KEY,
    actor_type    TEXT NOT NULL CHECK (actor_type IN ('user', 'external_api_key', 'system')),
    actor_id      TEXT,
    actor_name    TEXT NOT NULL DEFAULT '',
    server_id     TEXT,
    action        TEXT NOT NULL,
    target_type   TEXT NOT NULL,
    target_id     TEXT NOT NULL DEFAULT '',
    ip_address    TEXT NOT NULL DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_server ON audit_logs(server_id, created_at DESC);
