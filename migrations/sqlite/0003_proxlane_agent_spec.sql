-- 0003_proxlane_agent_spec.sql
-- Aligns persistence with finalized Proxlane agent-integration.md specification
-- (protocol_tunnels, active_tunnels tracking, account_status, custom_domain, verified).

ALTER TABLE proxlane_config ADD COLUMN account_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE proxlane_config ADD COLUMN protocol_limits_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE proxlane_config ADD COLUMN external_by_protocol_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE proxlane_config ADD COLUMN relay_tunnels_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE proxlane_config ADD COLUMN period_resets_at TEXT NOT NULL DEFAULT '';

ALTER TABLE proxlane_reserved_endpoints ADD COLUMN hostname TEXT NOT NULL DEFAULT '';
ALTER TABLE proxlane_reserved_endpoints ADD COLUMN custom_domain INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proxlane_reserved_endpoints ADD COLUMN verified INTEGER NOT NULL DEFAULT 1;
