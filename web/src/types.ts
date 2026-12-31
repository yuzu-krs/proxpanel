export interface User {
  id: string;
  email: string;
  username: string;
  display_name: string;
  global_role: 'admin' | 'user';
  totp_enabled: boolean;
  external_id?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ReservedEndpoint {
  id: string;
  remote_endpoint_id: string;
  protocol: 'http' | 'tcp' | 'udp';
  subdomain: string;
  hostname?: string;
  remote_port: number;
  public_host: string;
  custom_domain: boolean;
  verified: boolean;
  notes: string;
  assigned_server_id?: string;
  assigned_server_name?: string;
  synced_at: string;
}

export interface ExternalAPITunnel {
  id: string;
  enabled: boolean;
  target_surface: 'external_api' | 'full_panel';
  assignment_mode: 'dynamic' | 'reserved';
  reserved_endpoint_id?: string;
  expires_in?: string;
  tunnel_status: 'stopped' | 'starting' | 'connected' | 'reconnecting' | 'error';
  public_url: string;
  local_listen_addr: string;
  last_error_code?: string;
  last_error_message?: string;
}

export interface ActiveTunnelSession {
  kind: 'game_server' | 'external_api' | 'external_device';
  target_id: string;
  target_name: string;
  port_key: string;
  profile_name?: string;
  relay_tunnel_id?: string;
  protocol: string;
  local_target: string;
  mode: string;
  expires_in?: string;
  status: string;
  public_address: string;
  error_message?: string;
}

export interface ProxlaneDoctorReport {
  checked_at: string;
  cli_detected: boolean;
  cli_version: string;
  token_configured: boolean;
  api_reachable: boolean;
  api_latency_ms: number;
  plan_name: string;
  quota_healthy: boolean;
  bandwidth_healthy: boolean;
  external_api_listen: string;
  external_api_tunnel_status: string;
  summary_status: 'healthy' | 'warning' | 'error';
  checks: { name: string; status: 'pass' | 'warn' | 'fail'; detail: string }[];
}

export interface ProxlaneOverview {
  configured: boolean;
  token_masked?: string;
  plan_name: string;
  account_status?: string;
  sync_status: string;
  udp_allowed: boolean;
  used_tunnels_panel: number;
  external_active_tunnels: number;
  used_tunnels_total: number;
  max_tunnels: number;
  protocol_limits?: Record<string, number>;
  available_tunnels: number;
  assigned_reserved_http: number;
  max_reserved_http: number;
  assigned_reserved_tcp: number;
  max_reserved_tcp: number;
  assigned_reserved_udp: number;
  max_reserved_udp: number;
  bandwidth_used_bytes: number;
  bandwidth_limit_bytes: number;
  period_resets_at?: string;
  cli_version: string;
  mock_mode: boolean;
  last_synced_at?: string;
  reserved_endpoints?: ReservedEndpoint[];
  external_api_tunnel?: ExternalAPITunnel;
  active_sessions?: ActiveTunnelSession[];
}

export interface TemplateVariable {
  key: string;
  name: string;
  description: string;
  type: 'string' | 'integer' | 'boolean' | 'enum';
  default: string;
  required: boolean;
  min?: number;
  max?: number;
  options?: string[];
  validation_regex?: string;
  user_viewable: boolean;
  user_editable: boolean;
}

export interface TemplatePortSpec {
  key: string;
  name: string;
  protocol: 'tcp' | 'udp';
  container_port: number;
  primary: boolean;
  default_tunnel_enabled: boolean;
}

export interface TemplateSpec {
  metadata: {
    slug: string;
    name: string;
    game_category: string;
    version: string;
    author: string;
    description: string;
    tags?: string[];
  };
  runtime?: { docker_only?: boolean; architecture?: string };
  ports: TemplatePortSpec[];
  variables: TemplateVariable[];
}

export interface GameTemplate {
  id: string;
  slug: string;
  name: string;
  game_category: string;
  source_type: 'official' | 'custom';
  version: string;
  description: string;
  raw_yaml?: string;
  spec?: TemplateSpec;
  checksum_sha256: string;
  created_at: string;
}

export interface ServerPort {
  id: string;
  server_id: string;
  port_key: string;
  name: string;
  protocol: 'tcp' | 'udp';
  container_port: number;
  is_primary: boolean;
  tunnel_enabled: boolean;
  assignment_mode: 'dynamic' | 'reserved';
  reserved_endpoint_id?: string;
  expires_in?: string;
  tunnel_status: 'stopped' | 'starting' | 'connected' | 'reconnecting' | 'error';
  public_address: string;
  last_error_code?: string;
  last_error_message?: string;
}

export interface ServerStats {
  state: string;
  cpu_percent: number;
  memory_bytes: number;
  memory_limit_bytes: number;
  disk_bytes: number;
  disk_limit_bytes: number;
  net_rx_bytes: number;
  net_tx_bytes: number;
  uptime_seconds: number;
}

export interface Server {
  id: string;
  name: string;
  description: string;
  owner_id: string;
  owner_username?: string;
  node_id: string;
  node_name?: string;
  template_id: string;
  template_slug?: string;
  template_name?: string;
  external_id?: string;
  status: 'installing' | 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | 'install_failed';
  is_suspended: boolean;
  suspend_reason?: string;
  cpu_limit_percent: number;
  memory_limit_mb: number;
  disk_limit_mb: number;
  auto_start: boolean;
  auto_restart_on_crash: boolean;
  max_backups: number;
  docker_image: string;
  env_vars: Record<string, string>;
  ports: ServerPort[];
  permissions?: string[];
  stats?: ServerStats;
  created_at: string;
  updated_at: string;
}

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size_bytes: number;
  mod_time: string;
}

export interface Backup {
  id: string;
  server_id: string;
  name: string;
  storage_driver: string;
  size_bytes: number;
  checksum_sha256: string;
  is_locked: boolean;
  status: string;
  created_at: string;
  completed_at?: string;
}

export interface ServerMember {
  id: string;
  server_id: string;
  user_id: string;
  username: string;
  email: string;
  role_preset: string;
  permissions: string[];
  created_at: string;
}

export interface NodeInfo {
  id: string;
  name: string;
  is_local: boolean;
  address: string;
  status: string;
  memory_total_mb: number;
  disk_total_mb: number;
  proxlane_cli_version: string;
  last_seen_at?: string;
  created_at: string;
}

export interface ExternalAPIKey {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  allowed_ips: string[];
  last_used_at?: string;
  is_revoked: boolean;
  created_at: string;
}

export interface WebhookEndpoint {
  id: string;
  name: string;
  target_url: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}

export interface WebhookDelivery {
  id: string;
  endpoint_id: string;
  event_type: string;
  http_status: number;
  attempt_count: number;
  status: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  actor_type: string;
  actor_name: string;
  server_id?: string;
  action: string;
  target_type: string;
  target_id: string;
  ip_address: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ScheduleTask {
  id?: string;
  sequence_order?: number;
  action_type: 'command' | 'power' | 'backup';
  payload: Record<string, any>;
  delay_seconds: number;
}

export interface Schedule {
  id: string;
  server_id: string;
  name: string;
  cron_expr: string;
  only_when_online: boolean;
  is_active: boolean;
  last_run_at?: string;
  next_run_at?: string;
  tasks: ScheduleTask[];
  created_at: string;
}

export interface DiscordNotificationView {
  enabled: boolean;
  configured: boolean;
  webhook_masked: string;
  events: string[];
  available_events: string[];
}
