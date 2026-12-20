-- 0004_control_plane_tunnel_modes.sql
-- Extends external_api_tunnel to support 3 control-plane exposure modes:
--   target_surface: 'external_api' (isolated :8081) | 'full_panel' (Web UI + WS + API :8080)
--   expires_in: optional auto-expiry duration ('1h', '3h', '6h', '24h', '7d', or '')

ALTER TABLE external_api_tunnel ADD COLUMN target_surface TEXT NOT NULL DEFAULT 'external_api';
ALTER TABLE external_api_tunnel ADD COLUMN expires_in TEXT NOT NULL DEFAULT '';
