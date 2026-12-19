-- 0002_proxlane_deep_integration.sql
-- Adds Reserved HTTP endpoints, External API dedicated Proxlane HTTP tunnel state,
-- and per-port Proxlane publication expiry (`expires-in`).

ALTER TABLE proxlane_config ADD COLUMN max_reserved_http INTEGER NOT NULL DEFAULT 0;

ALTER TABLE server_ports ADD COLUMN expires_in TEXT NOT NULL DEFAULT '';

-- Recreate proxlane_reserved_endpoints to allow 'http' alongside 'tcp' and 'udp'
PRAGMA foreign_keys = OFF;

CREATE TABLE proxlane_reserved_endpoints_new (
    id                 TEXT PRIMARY KEY,
    remote_endpoint_id TEXT NOT NULL UNIQUE,
    protocol           TEXT NOT NULL CHECK (protocol IN ('http', 'tcp', 'udp')),
    subdomain          TEXT NOT NULL DEFAULT '',
    remote_port        INTEGER NOT NULL DEFAULT 443,
    public_host        TEXT NOT NULL,
    notes              TEXT NOT NULL DEFAULT '',
    synced_at          TEXT NOT NULL
);

INSERT INTO proxlane_reserved_endpoints_new (id, remote_endpoint_id, protocol, subdomain, remote_port, public_host, notes, synced_at)
SELECT id, remote_endpoint_id, protocol, subdomain, remote_port, public_host, notes, synced_at
FROM proxlane_reserved_endpoints;

DROP TABLE proxlane_reserved_endpoints;
ALTER TABLE proxlane_reserved_endpoints_new RENAME TO proxlane_reserved_endpoints;

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS external_api_tunnel (
    id                   TEXT PRIMARY KEY CHECK (id = 'default'),
    enabled              INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    assignment_mode      TEXT NOT NULL DEFAULT 'dynamic' CHECK (assignment_mode IN ('dynamic', 'reserved')),
    reserved_endpoint_id TEXT UNIQUE REFERENCES proxlane_reserved_endpoints(id) ON DELETE SET NULL,
    tunnel_status        TEXT NOT NULL DEFAULT 'stopped' CHECK (tunnel_status IN ('stopped', 'starting', 'connected', 'reconnecting', 'error')),
    public_url           TEXT NOT NULL DEFAULT '',
    local_listen_addr    TEXT NOT NULL DEFAULT '127.0.0.1:8081',
    last_error_code      TEXT NOT NULL DEFAULT '',
    last_error_message   TEXT NOT NULL DEFAULT '',
    updated_at           TEXT NOT NULL
);
