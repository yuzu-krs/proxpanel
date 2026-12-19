import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Code,
  CopyButton,
  Group,
  Modal,
  Paper,
  PasswordInput,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { Activity, Bell, Check, Copy, FileCode, Globe, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import {
  AuditLog,
  DiscordNotificationView,
  ExternalAPIKey,
  GameTemplate,
  NodeInfo,
  ProxlaneDoctorReport,
  ProxlaneOverview,
  User,
  WebhookDelivery,
  WebhookEndpoint,
} from '../types';
import { formatBytes, formatDateTime } from '../i18n';
import { TunnelStatusTag } from './DashboardAndWizard';

// --- 1. Proxlane Admin Console ---

export function ProxlaneAdminView({
  proxlane,
  onRefresh,
  notify,
}: {
  proxlane: ProxlaneOverview | null;
  onRefresh: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [tokenInput, setTokenInput] = useState('');
  const [resProto, setResProto] = useState<'http' | 'tcp' | 'udp'>('tcp');
  const [resSub, setResSub] = useState('');
  const [loading, setLoading] = useState(false);
  const [doctor, setDoctor] = useState<ProxlaneDoctorReport | null>(null);
  const [runningDoctor, setRunningDoctor] = useState(false);

  const saveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setLoading(true);
    try {
      await apiFetch('/api/v1/admin/proxlane/token', {
        method: 'PUT',
        body: JSON.stringify({ token: tokenInput }),
      });
      setTokenInput('');
      onRefresh();
      notify('Proxlane Automation Token を更新しました');
    } catch (ex: any) {
      notify(ex.message, true);
    } finally {
      setLoading(false);
    }
  };

  const bwPct =
    proxlane && proxlane.bandwidth_limit_bytes > 0
      ? Math.min(100, Math.round((proxlane.bandwidth_used_bytes / proxlane.bandwidth_limit_bytes) * 100))
      : 0;

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Box>
          <Text fw={700} size="md">
            Proxlane 連携・トンネル統合コンソール
          </Text>
          <Text size="xs" c="dimmed">
            運営者の Automation Token、稼働中トンネルトポロジー（ゲーム鯖 & 外部API）、固定枠予約、接続診断を一元管理します。
          </Text>
        </Box>
        <Button
          variant="default"
          leftSection={<Activity size={14} />}
          loading={runningDoctor}
          onClick={async () => {
            setRunningDoctor(true);
            try {
              const rep = await apiFetch<ProxlaneDoctorReport>('/api/v1/admin/proxlane/doctor', {
                method: 'POST',
              });
              setDoctor(rep);
            } catch (ex: any) {
              notify(ex.message, true);
            } finally {
              setRunningDoctor(false);
            }
          }}
        >
          Proxlane Doctor 診断実行
        </Button>
      </Group>

      {doctor && (
        <Paper p="sm">
          <Group justify="space-between" mb="xs">
            <Group gap="xs">
              <Text size="xs" fw={700} tt="uppercase">
                PROXLANE DOCTOR DIAGNOSTICS
              </Text>
              <Badge
                color={
                  doctor.summary_status === 'healthy'
                    ? 'teal'
                    : doctor.summary_status === 'warning'
                      ? 'yellow'
                      : 'red'
                }
                variant="outline"
              >
                {doctor.summary_status.toUpperCase()}
              </Badge>
            </Group>
            <Button size="compact-xs" variant="subtle" onClick={() => setDoctor(null)}>
              閉じる
            </Button>
          </Group>
          <Table>
            <Table.Tbody>
              {doctor.checks.map((chk) => (
                <Table.Tr key={chk.name}>
                  <Table.Td w={90}>
                    <Badge
                      size="xs"
                      color={
                        chk.status === 'pass' ? 'teal' : chk.status === 'warn' ? 'yellow' : 'red'
                      }
                      variant="outline"
                    >
                      {chk.status.toUpperCase()}
                    </Badge>
                  </Table.Td>
                  <Table.Td w={240}>
                    <Text size="xs" fw={600}>
                      {chk.name}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" className="mono-num" c="dimmed">
                      {chk.detail}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      )}

      <Paper p="md">
        <Group justify="space-between" mb="sm">
          <Group gap="xs">
            <Text size="xs" fw={600} tt="uppercase">
              AGENT TOKEN CREDENTIAL
            </Text>
            {proxlane?.configured ? (
              <Badge color="teal" variant="outline" className="mono-num">
                LINKED ({proxlane.token_masked})
              </Badge>
            ) : (
              <Badge color="gray" variant="outline">
                UNCONFIGURED
              </Badge>
            )}
          </Group>

          {proxlane?.configured && (
            <Group gap={6}>
              <Button
                variant="default"
                leftSection={<RefreshCw size={13} />}
                onClick={async () => {
                  await apiFetch('/api/v1/admin/proxlane/sync', { method: 'POST' });
                  onRefresh();
                  notify('枠情報を同期しました');
                }}
              >
                同期
              </Button>
              <Button
                color="red"
                variant="outline"
                onClick={async () => {
                  if (!window.confirm('Proxlane 連携を解除しますか？')) return;
                  await apiFetch('/api/v1/admin/proxlane/token', { method: 'DELETE' });
                  onRefresh();
                  notify('連携を解除しました');
                }}
              >
                解除
              </Button>
            </Group>
          )}
        </Group>

        <form onSubmit={saveToken}>
          <Group gap="xs">
            <PasswordInput
              style={{ flex: 1 }}
              placeholder="PROXLANE_AGENT_TOKEN"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />
            <Button type="submit" loading={loading}>
              トークン保存
            </Button>
          </Group>
        </form>

        {proxlane?.mock_mode && (
          <Group gap={6} mt="xs">
            <Text size="xs" c="dimmed">
              Mock Presets:
            </Text>
            {[
              { label: 'FREE (1 slot)', tok: 'pxl_free_demo_0001' },
              { label: 'PLUS (3 slots)', tok: 'pxl_plus_demo_0002' },
              { label: 'PRO (10 slots)', tok: 'pxl_pro_demo_0003' },
            ].map((p) => (
              <Button
                key={p.label}
                size="compact-xs"
                variant="default"
                onClick={() => setTokenInput(p.tok)}
              >
                {p.label}
              </Button>
            ))}
          </Group>
        )}
      </Paper>

      {proxlane?.configured && (
        <>
          {(proxlane.account_status === 'suspended' || proxlane.sync_status === 'auth_error') && (
            <Alert color="red" title="Proxlane 認証・アカウント状態の確認が必要です">
              <Text size="xs">
                {proxlane.account_status === 'suspended'
                  ? 'Proxlane アカウントが停止中 (ACCOUNT_SUSPENDED) です。Proxlane ダッシュボードで契約状態を確認してください。'
                  : 'Automation Token が無効または失効しています。Proxlane の認証情報画面で新しい Automation Token を発行し再登録してください。'}
              </Text>
            </Alert>
          )}

          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                SUBSCRIPTION PLAN
              </Text>
              <Text className="mono-num" fw={700} size="lg" tt="uppercase" mt={4}>
                {proxlane.plan_name}
              </Text>
              <Text size="xs" c="dimmed">
                UDP: {proxlane.udp_allowed ? 'ENABLED' : 'DISABLED'}
              </Text>
            </Paper>

            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                CONCURRENT TUNNELS
              </Text>
              <Text className="mono-num" fw={700} size="lg" mt={4}>
                {proxlane.used_tunnels_total} / {proxlane.max_tunnels}
              </Text>
              <Text size="xs" c="teal" className="mono-num">
                AVAIL: {proxlane.available_tunnels}
                {proxlane.external_active_tunnels > 0
                  ? ` (EXT: ${proxlane.external_active_tunnels})`
                  : ''}
              </Text>
            </Paper>

            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                RESERVED ENDPOINTS
              </Text>
              <Text className="mono-num" fw={700} size="sm" mt={6}>
                HTTP {proxlane.assigned_reserved_http}/{proxlane.max_reserved_http} · TCP{' '}
                {proxlane.assigned_reserved_tcp}/{proxlane.max_reserved_tcp} · UDP{' '}
                {proxlane.assigned_reserved_udp}/{proxlane.max_reserved_udp}
              </Text>
              {proxlane.protocol_limits && Object.keys(proxlane.protocol_limits).length > 0 && (
                <Text size="xs" c="dimmed" className="mono-num" mt={4}>
                  LIMIT: HTTP {proxlane.protocol_limits.http ?? 0} / TCP{' '}
                  {proxlane.protocol_limits.tcp ?? 0} / UDP {proxlane.protocol_limits.udp ?? 0}
                </Text>
              )}
            </Paper>

            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                MONTHLY BANDWIDTH
              </Text>
              <Text className="mono-num" fw={700} size="sm" mt={4} mb={6}>
                {formatBytes(proxlane.bandwidth_used_bytes)} /{' '}
                {formatBytes(proxlane.bandwidth_limit_bytes)}
              </Text>
              <Progress value={bwPct} size="xs" color={bwPct >= 80 ? 'yellow' : 'teal'} />
              {proxlane.period_resets_at && (
                <Text size="xs" c="dimmed" className="mono-num" mt={4}>
                  RESET: {formatDateTime(proxlane.period_resets_at)}
                </Text>
              )}
            </Paper>
          </SimpleGrid>

          {/* Unified Active Tunnel Sessions Topology */}
          <Paper p="sm">
            <Group justify="space-between" mb="xs">
              <Text fw={600} size="sm">
                構成済み・稼働中トンネル一覧 (Active Tunnel Topology)
              </Text>
              <Badge variant="outline" color="gray" className="mono-num">
                {(proxlane.active_sessions || []).length} SESSIONS
              </Badge>
            </Group>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={110}>TYPE</Table.Th>
                  <Table.Th>TARGET / PROFILE</Table.Th>
                  <Table.Th w={140}>LOCAL</Table.Th>
                  <Table.Th w={100}>MODE</Table.Th>
                  <Table.Th>PUBLIC ENDPOINT</Table.Th>
                  <Table.Th w={110}>STATE</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(proxlane.active_sessions || []).length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={6} ta="center">
                      <Text size="xs" c="dimmed" py="xs">
                        有効化されているトンネルはありません
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  (proxlane.active_sessions || []).map((sess, idx) => (
                    <Table.Tr key={`${sess.target_id}-${sess.port_key}-${idx}`}>
                      <Table.Td>
                        <Group gap={4} wrap="nowrap">
                          <Badge
                            size="xs"
                            color={
                              sess.kind === 'external_api'
                                ? 'cyan'
                                : sess.kind === 'external_device'
                                  ? 'yellow'
                                  : 'teal'
                            }
                            variant="outline"
                          >
                            {sess.protocol.toUpperCase()}
                          </Badge>
                          {sess.kind === 'external_device' && (
                            <Badge size="xs" color="gray" variant="outline">
                              EXT
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" fw={600}>
                          {sess.target_name}
                        </Text>
                        {sess.profile_name && (
                          <Text size="xs" c="dimmed" className="mono-num">
                            {sess.profile_name}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Code className="mono-num">{sess.local_target}</Code>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4}>
                          <Text size="xs" className="mono-num" tt="uppercase">
                            {sess.mode}
                          </Text>
                          {sess.expires_in && (
                            <Badge size="xs" color="yellow" variant="outline">
                              {sess.expires_in}
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        {sess.public_address ? (
                          <Group gap={6} wrap="nowrap">
                            <Code className="mono-num">{sess.public_address}</Code>
                            <CopyButton value={sess.public_address}>
                              {({ copied, copy }) => (
                                <ActionIcon size="xs" variant="subtle" onClick={copy}>
                                  {copied ? <Check size={12} /> : <Copy size={12} />}
                                </ActionIcon>
                              )}
                            </CopyButton>
                          </Group>
                        ) : (
                          <Text size="xs" c="dimmed">
                            {sess.error_message || 'standby (waiting for start)'}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <TunnelStatusTag status={sess.status} />
                      </Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </Paper>

          <Paper p="sm">
            <Group justify="space-between" mb="sm" wrap="wrap">
              <Box>
                <Text fw={600} size="sm">
                  予約固定エンドポイント一覧 (HTTP / TCP / UDP)
                </Text>
                {!proxlane.mock_mode && (
                  <Text size="xs" c="dimmed">
                    固定ポート・予約ホスト名の作成や解除は Proxlane ダッシュボードで行い、「同期」でパネルへ反映します。
                  </Text>
                )}
              </Box>
              {proxlane.mock_mode ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await apiFetch('/api/v1/admin/proxlane/endpoints', {
                        method: 'POST',
                        body: JSON.stringify({ protocol: resProto, subdomain: resSub }),
                      });
                      setResSub('');
                      onRefresh();
                      notify('固定エンドポイントを予約しました (Mock)');
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  <Group gap={6}>
                    <Select
                      w={95}
                      value={resProto}
                      onChange={(v) => v && setResProto(v as 'http' | 'tcp' | 'udp')}
                      data={[
                        { value: 'http', label: 'HTTP' },
                        { value: 'tcp', label: 'TCP' },
                        { value: 'udp', label: 'UDP' },
                      ]}
                    />
                    <TextInput
                      placeholder="subdomain (例: mc-sub / ext-api)"
                      disabled={resProto === 'udp'}
                      value={resProto === 'udp' ? '' : resSub}
                      onChange={(e) => setResSub(e.currentTarget.value)}
                      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                    />
                    <Button type="submit" leftSection={<Plus size={13} />}>
                      Mock 予約確保
                    </Button>
                  </Group>
                </form>
              ) : (
                <Group gap={6}>
                  <Button
                    component="a"
                    href="https://proxlane.com/app/endpoints"
                    target="_blank"
                    rel="noreferrer"
                    variant="default"
                    leftSection={<Globe size={13} />}
                  >
                    Proxlane エンドポイント管理を開く
                  </Button>
                  <Button
                    variant="default"
                    leftSection={<RefreshCw size={13} />}
                    onClick={async () => {
                      await apiFetch('/api/v1/admin/proxlane/sync', { method: 'POST' });
                      onRefresh();
                      notify('Proxlane から予約エンドポイントを同期しました');
                    }}
                  >
                    予約枠を同期
                  </Button>
                </Group>
              )}
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={90}>PROTOCOL</Table.Th>
                  <Table.Th>PUBLIC ENDPOINT</Table.Th>
                  <Table.Th>ASSIGNED INSTANCE</Table.Th>
                  {proxlane.mock_mode && (
                    <Table.Th ta="right" w={80}>
                      RELEASE
                    </Table.Th>
                  )}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(proxlane.reserved_endpoints || []).length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={proxlane.mock_mode ? 4 : 3} ta="center">
                      <Text size="xs" c="dimmed" py="xs">
                        予約済み固定エンドポイントはありません
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  (proxlane.reserved_endpoints || []).map((ep) => (
                    <Table.Tr key={ep.id}>
                      <Table.Td>
                        <Badge
                          size="xs"
                          color={ep.protocol === 'http' ? 'cyan' : 'teal'}
                          variant="outline"
                        >
                          {ep.protocol.toUpperCase()}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={6}>
                          <Code className="mono-num">
                            {ep.protocol === 'http'
                              ? `https://${ep.public_host}`
                              : `${ep.public_host}:${ep.remote_port}`}
                          </Code>
                          {ep.custom_domain && (
                            <Badge size="xs" color="gray" variant="outline">
                              CUSTOM
                            </Badge>
                          )}
                          {!ep.verified && (
                            <Badge size="xs" color="yellow" variant="outline">
                              UNVERIFIED
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c={ep.assigned_server_name ? undefined : 'dimmed'}>
                          {ep.assigned_server_name || 'UNASSIGNED'}
                        </Text>
                      </Table.Td>
                      {proxlane.mock_mode && (
                        <Table.Td ta="right">
                          {!ep.assigned_server_id && (
                            <ActionIcon
                              size="sm"
                              color="red"
                              variant="subtle"
                              onClick={async () => {
                                await apiFetch(`/api/v1/admin/proxlane/endpoints/${ep.id}`, {
                                  method: 'DELETE',
                                });
                                onRefresh();
                              }}
                            >
                              <Trash2 size={13} />
                            </ActionIcon>
                          )}
                        </Table.Td>
                      )}
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </Paper>
        </>
      )}
    </Stack>
  );
}

// --- 2. Users Admin Table ---

export function UsersAdminView({ notify }: { notify: (msg: string, isErr?: boolean) => void }) {
  const [users, setUsers] = useState<User[]>([]);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');

  const load = () => {
    apiFetch<{ data: User[] }>('/api/v1/admin/users').then((r) => setUsers(r.data));
  };
  useEffect(() => {
    load();
  }, []);

  return (
    <Stack gap="md">
      <Box>
        <Text fw={700} size="md">
          ユーザー管理
        </Text>
        <Text size="xs" c="dimmed">
          ローカルアカウントおよび外部契約サイト連携ユーザーの権限・有効状態を管理します。
        </Text>
      </Box>

      <Paper p="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiFetch('/api/v1/admin/users', {
                method: 'POST',
                body: JSON.stringify({
                  username,
                  email,
                  display_name: displayName,
                  password,
                  global_role: role,
                }),
              });
              setUsername('');
              setEmail('');
              setDisplayName('');
              setPassword('');
              load();
              notify('ユーザーを追加しました');
            } catch (ex: any) {
              notify(ex.message, true);
            }
          }}
        >
          <SimpleGrid cols={{ base: 1, sm: 5 }} spacing="xs">
            <TextInput
              required
              placeholder="username"
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
            />
            <TextInput
              required
              type="email"
              placeholder="email@example.com"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <TextInput
              placeholder="Display Name"
              value={displayName}
              onChange={(e) => setDisplayName(e.currentTarget.value)}
            />
            <PasswordInput
              required
              minLength={8}
              placeholder="Password (8+)"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
            <Group gap={6} wrap="nowrap">
              <Select
                value={role}
                onChange={(v) => v && setRole(v as 'user' | 'admin')}
                data={[
                  { value: 'user', label: 'USER' },
                  { value: 'admin', label: 'ADMIN' },
                ]}
              />
              <Button type="submit">作成</Button>
            </Group>
          </SimpleGrid>
        </form>
      </Paper>

      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>USER</Table.Th>
              <Table.Th>EMAIL</Table.Th>
              <Table.Th w={110}>ROLE</Table.Th>
              <Table.Th w={110}>STATUS</Table.Th>
              <Table.Th ta="right" w={210}>
                ACTIONS
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {users.map((u) => (
              <Table.Tr key={u.id}>
                <Table.Td>
                  <Text size="xs" fw={600}>
                    {u.display_name}
                  </Text>
                  <Text size="xs" ff="monospace" c="dimmed">
                    @{u.username} {u.external_id ? `· ext:${u.external_id}` : ''}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {u.email}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge color={u.global_role === 'admin' ? 'teal' : 'gray'} variant="outline">
                    {u.global_role}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Badge color={u.is_active ? 'teal' : 'red'} variant="outline">
                    {u.is_active ? 'ACTIVE' : 'DISABLED'}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">
                  <Group gap={6} justify="flex-end">
                    <Button
                      size="compact-xs"
                      variant="default"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/v1/admin/users/${u.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({
                              global_role: u.global_role === 'admin' ? 'user' : 'admin',
                            }),
                          });
                          load();
                        } catch (ex: any) {
                          notify(ex.message, true);
                        }
                      }}
                    >
                      権限切替
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="default"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/v1/admin/users/${u.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ is_active: !u.is_active }),
                          });
                          load();
                        } catch (ex: any) {
                          notify(ex.message, true);
                        }
                      }}
                    >
                      {u.is_active ? '停止' : '有効化'}
                    </Button>
                    <ActionIcon
                      size="sm"
                      color="red"
                      variant="subtle"
                      onClick={async () => {
                        if (!window.confirm(`${u.username} を削除しますか？`)) return;
                        try {
                          await apiFetch(`/api/v1/admin/users/${u.id}`, { method: 'DELETE' });
                          load();
                        } catch (ex: any) {
                          notify(ex.message, true);
                        }
                      }}
                    >
                      <Trash2 size={13} />
                    </ActionIcon>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>
    </Stack>
  );
}

// --- 3. External Provisioning API & Webhooks ---

export function ExternalAPIAdminView({
  proxlane,
  onRefreshProxlane,
  notify,
}: {
  proxlane: ProxlaneOverview | null;
  onRefreshProxlane: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [keys, setKeys] = useState<ExternalAPIKey[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [keyName, setKeyName] = useState('');
  const [allowedIps, setAllowedIps] = useState('');
  const [issuedPlainKey, setIssuedPlainKey] = useState('');

  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [issuedWhSecret, setIssuedWhSecret] = useState('');

  const extTunnel = proxlane?.external_api_tunnel;
  const httpEndpoints = (proxlane?.reserved_endpoints || []).filter(
    (ep) => ep.protocol === 'http' && (!ep.assigned_server_id || ep.assigned_server_id === '__external_api__')
  );

  const updateExtTunnel = async (
    enabled: boolean,
    mode: 'dynamic' | 'reserved',
    resEpId?: string
  ) => {
    try {
      await apiFetch('/api/v1/admin/proxlane/external-tunnel', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          assignment_mode: mode,
          reserved_endpoint_id: mode === 'reserved' ? resEpId : undefined,
        }),
      });
      onRefreshProxlane();
      setTimeout(onRefreshProxlane, 600);
      notify(enabled ? '外部API用 Proxlane トンネルを有効化しました' : '外部API用トンネルを停止しました');
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const load = () => {
    apiFetch<{ data: ExternalAPIKey[]; available_scopes: string[] }>(
      '/api/v1/admin/external-keys'
    ).then((res) => {
      setKeys(res.data);
      setScopes(res.available_scopes);
      if (selectedScopes.length === 0) setSelectedScopes(res.available_scopes);
    });
    apiFetch<{ data: WebhookEndpoint[] }>('/api/v1/admin/webhooks').then((r) =>
      setWebhooks(r.data)
    );
    apiFetch<{ data: WebhookDelivery[] }>('/api/v1/admin/webhooks/deliveries').then((r) =>
      setDeliveries(r.data)
    );
  };
  useEffect(() => {
    load();
  }, []);

  return (
    <Stack gap="md">
      <Box>
        <Text fw={700} size="md">
          外部プロビジョニング API (`/api/external/v1`)
        </Text>
        <Text size="xs" c="dimmed">
          外部の契約サイト・決済システムからサーバーの自動構築・Suspend・解約削除を制御する API キー・Proxlane 専用公開トンネル・Webhook を管理します。
        </Text>
      </Box>

      {/* Dedicated Proxlane HTTP Tunnel for External API (Isolated from Admin Web UI!) */}
      <Paper p="md">
        <Group justify="space-between" wrap="wrap" mb="xs">
          <Group gap="xs">
            <Globe size={16} color="var(--mantine-color-teal-5)" />
            <Text fw={600} size="sm">
              Proxlane 外部 API 専用公開トンネル（管理画面非露出・隔離ポート）
            </Text>
            {extTunnel && <TunnelStatusTag status={extTunnel.tunnel_status} />}
          </Group>

          <Switch
            size="xs"
            label="Proxlane HTTP 公開 ON (1枠使用)"
            disabled={!proxlane?.configured}
            checked={Boolean(extTunnel?.enabled)}
            onChange={(ev) =>
              updateExtTunnel(
                ev.currentTarget.checked,
                extTunnel?.assignment_mode || 'reserved',
                extTunnel?.reserved_endpoint_id
              )
            }
          />
        </Group>

        <Text size="xs" c="dimmed" mb="sm">
          管理コンソール（Web UI）は LAN 内に閉じたまま、<Code className="mono-num">{extTunnel?.local_listen_addr || '127.0.0.1:8081'}</Code> で待受する <Code>/api/external/v1/*</Code> のみを Proxlane HTTPS トンネルで外部契約サイトへ安全に公開します。
        </Text>

        {proxlane?.configured ? (
          <Stack gap="xs">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <SegmentedControl
                size="xs"
                value={extTunnel?.assignment_mode || 'reserved'}
                onChange={(v) =>
                  updateExtTunnel(
                    Boolean(extTunnel?.enabled),
                    v as 'dynamic' | 'reserved',
                    extTunnel?.reserved_endpoint_id
                  )
                }
                data={[
                  { value: 'reserved', label: '予約 HTTP ホスト (推奨・URL固定)' },
                  { value: 'dynamic', label: '動的 HTTPS URL' },
                ]}
              />

              {(extTunnel?.assignment_mode || 'reserved') === 'reserved' && (
                <Select
                  placeholder={`空きHTTP予約枠から自動選択 (${httpEndpoints.length} 件)`}
                  value={extTunnel?.reserved_endpoint_id || ''}
                  onChange={(v) =>
                    updateExtTunnel(Boolean(extTunnel?.enabled), 'reserved', v || undefined)
                  }
                  data={httpEndpoints.map((ep) => ({
                    value: ep.id,
                    label: `https://${ep.public_host}`,
                  }))}
                />
              )}
            </SimpleGrid>

            {extTunnel?.enabled && (
              <Paper p="xs">
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Group gap="xs">
                    <Text size="xs" c="dimmed" fw={600}>
                      EXTERNAL BASE URL:
                    </Text>
                    <Code className="mono-num">
                      {extTunnel.public_url
                        ? `${extTunnel.public_url}/api/external/v1`
                        : 'allocating https endpoint...'}
                    </Code>
                  </Group>

                  {extTunnel.public_url && (
                    <CopyButton value={`${extTunnel.public_url}/api/external/v1`}>
                      {({ copied, copy }) => (
                        <Button
                          size="compact-xs"
                          variant="light"
                          leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                          onClick={copy}
                        >
                          {copied ? 'Copied' : 'Copy Base URL'}
                        </Button>
                      )}
                    </CopyButton>
                  )}
                </Group>
              </Paper>
            )}
          </Stack>
        ) : (
          <Alert color="yellow" variant="light" py="xs">
            <Text size="xs">
              Proxlane Automation Token が未設定です。「Proxlane 連携」画面でトークンを登録すると有効化できます。
            </Text>
          </Alert>
        )}
      </Paper>

      <Paper p="md">
        <Text fw={600} size="sm" mb="xs">
          Application API キー発行
        </Text>

        {issuedPlainKey && (
          <Alert color="teal" variant="light" mb="sm" py="xs">
            <Group justify="space-between">
              <Code className="mono-num">{issuedPlainKey}</Code>
              <CopyButton value={issuedPlainKey}>
                {({ copied, copy }) => (
                  <Button
                    size="compact-xs"
                    leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                    onClick={copy}
                  >
                    {copied ? 'Copied' : 'Copy Secret'}
                  </Button>
                )}
              </CopyButton>
            </Group>
          </Alert>
        )}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const ips = allowedIps
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const res = await apiFetch<{ plain_key: string }>('/api/v1/admin/external-keys', {
                method: 'POST',
                body: JSON.stringify({
                  name: keyName,
                  scopes: selectedScopes,
                  allowed_ips: ips,
                }),
              });
              setIssuedPlainKey(res.plain_key);
              setKeyName('');
              load();
            } catch (ex: any) {
              notify(ex.message, true);
            }
          }}
        >
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" mb="xs">
            <TextInput
              required
              placeholder="Key Name (例: Billing Production)"
              value={keyName}
              onChange={(e) => setKeyName(e.currentTarget.value)}
            />
            <TextInput
              placeholder="Allowed IPs / CIDR (空欄=制限なし)"
              value={allowedIps}
              onChange={(e) => setAllowedIps(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />
          </SimpleGrid>

          <Checkbox.Group value={selectedScopes} onChange={setSelectedScopes} mb="sm">
            <Group gap="sm">
              {scopes.map((sc) => (
                <Checkbox
                  key={sc}
                  size="xs"
                  value={sc}
                  label={<Code className="mono-num">{sc}</Code>}
                />
              ))}
            </Group>
          </Checkbox.Group>

          <Button type="submit">API キー発行</Button>
        </form>

        <Table mt="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>NAME</Table.Th>
              <Table.Th w={150}>PREFIX</Table.Th>
              <Table.Th>SCOPES</Table.Th>
              <Table.Th w={170}>LAST USED</Table.Th>
              <Table.Th ta="right" w={130}>
                ACTIONS
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {keys.map((k) => (
              <Table.Tr key={k.id}>
                <Table.Td>
                  <Group gap={6}>
                    <Text size="xs" fw={600}>
                      {k.name}
                    </Text>
                    {k.is_revoked && (
                      <Badge size="xs" color="red" variant="outline">
                        REVOKED
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Code className="mono-num">{k.key_prefix}...</Code>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace" c="dimmed">
                    {k.scopes.join(', ')}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" className="mono-num" c="dimmed">
                    {formatDateTime(k.last_used_at)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Group gap={6} justify="flex-end">
                    {!k.is_revoked && (
                      <Button
                        size="compact-xs"
                        color="yellow"
                        variant="outline"
                        onClick={async () => {
                          await apiFetch(`/api/v1/admin/external-keys/${k.id}/revoke`, {
                            method: 'POST',
                          });
                          load();
                        }}
                      >
                        失効
                      </Button>
                    )}
                    <ActionIcon
                      size="sm"
                      color="red"
                      variant="subtle"
                      onClick={async () => {
                        await apiFetch(`/api/v1/admin/external-keys/${k.id}`, {
                          method: 'DELETE',
                        });
                        load();
                      }}
                    >
                      <Trash2 size={13} />
                    </ActionIcon>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>

      <Paper p="md">
        <Text fw={600} size="sm" mb="xs">
          Outbound Webhook 通知先 (`HMAC-SHA256`)
        </Text>

        {issuedWhSecret && (
          <Alert color="teal" variant="light" mb="sm" py="xs">
            <Text size="xs" ff="monospace">
              Signing Secret: <strong>{issuedWhSecret}</strong>
            </Text>
          </Alert>
        )}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const res = await apiFetch<{ signing_secret: string }>('/api/v1/admin/webhooks', {
                method: 'POST',
                body: JSON.stringify({ name: whName, target_url: whUrl }),
              });
              setIssuedWhSecret(res.signing_secret);
              setWhName('');
              setWhUrl('');
              load();
            } catch (ex: any) {
              notify(ex.message, true);
            }
          }}
        >
          <Group gap="xs" mb="sm">
            <TextInput
              required
              placeholder="Webhook Name"
              value={whName}
              onChange={(e) => setWhName(e.currentTarget.value)}
            />
            <TextInput
              style={{ flex: 1 }}
              required
              placeholder="https://billing.example.com/webhooks/proxpanel"
              value={whUrl}
              onChange={(e) => setWhUrl(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />
            <Button type="submit">登録</Button>
          </Group>
        </form>

        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>NAME</Table.Th>
              <Table.Th>ENDPOINT URL</Table.Th>
              <Table.Th ta="right" w={80}>
                DELETE
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {webhooks.map((wh) => (
              <Table.Tr key={wh.id}>
                <Table.Td>
                  <Text size="xs" fw={600}>
                    {wh.name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Code className="mono-num">{wh.target_url}</Code>
                </Table.Td>
                <Table.Td ta="right">
                  <ActionIcon
                    size="sm"
                    color="red"
                    variant="subtle"
                    onClick={async () => {
                      await apiFetch(`/api/v1/admin/webhooks/${wh.id}`, { method: 'DELETE' });
                      load();
                    }}
                  >
                    <Trash2 size={13} />
                  </ActionIcon>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>

        {deliveries.length > 0 && (
          <Box mt="sm">
            <Text size="xs" fw={600} c="dimmed" mb={4}>
              RECENT DELIVERIES
            </Text>
            {deliveries.slice(0, 6).map((d) => (
              <Group key={d.id} justify="space-between" py={2}>
                <Code className="mono-num">
                  {d.event_type} ({d.status})
                </Code>
                <Text size="xs" className="mono-num" c="dimmed">
                  HTTP {d.http_status} · {formatDateTime(d.created_at)}
                </Text>
              </Group>
            ))}
          </Box>
        )}
      </Paper>
    </Stack>
  );
}

// --- 4. Nodes, Game Templates, Audit Logs ---

export function NodesAdminView({ notify }: { notify: (msg: string, isErr?: boolean) => void }) {
  const [nodes, setNodes] = useState<NodeInfo[]>([]);
  const [name, setName] = useState('');
  const [addr, setAddr] = useState('');
  const [enrollToken, setEnrollToken] = useState('');

  const load = () => {
    apiFetch<{ data: NodeInfo[] }>('/api/v1/admin/nodes').then((r) => setNodes(r.data));
  };
  useEffect(() => {
    load();
  }, []);

  return (
    <Stack gap="md">
      <Box>
        <Text fw={700} size="md">
          ノード管理
        </Text>
        <Text size="xs" c="dimmed">
          ゲームコンテナおよび Proxlane トンネルを実行するホストノード一覧です。
        </Text>
      </Box>

      {enrollToken && (
        <Alert color="teal" variant="light" py="xs">
          <Text size="xs" mb={4}>
            増設マシンで以下のワンタイム登録コマンドを実行してください (15分有効):
          </Text>
          <Code block className="mono-num">
            {`proxpanel agent enroll --panel-url ${window.location.origin} --token ${enrollToken}`}
          </Code>
        </Alert>
      )}

      <Paper p="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const res = await apiFetch<{ enrollment_token: string }>('/api/v1/admin/nodes', {
                method: 'POST',
                body: JSON.stringify({
                  name,
                  address: addr,
                  memory_total_mb: 16384,
                  disk_total_mb: 204800,
                }),
              });
              setEnrollToken(res.enrollment_token);
              setName('');
              setAddr('');
              load();
            } catch (ex: any) {
              notify(ex.message, true);
            }
          }}
        >
          <Group gap="xs">
            <TextInput
              required
              placeholder="Node Name (例: node-tokyo-2)"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <TextInput
              style={{ flex: 1 }}
              placeholder="https://192.168.1.20:8443"
              value={addr}
              onChange={(e) => setAddr(e.currentTarget.value)}
              styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            />
            <Button type="submit">増設トークン発行</Button>
          </Group>
        </form>
      </Paper>

      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>NODE</Table.Th>
              <Table.Th w={110}>STATUS</Table.Th>
              <Table.Th>ADDRESS</Table.Th>
              <Table.Th w={180}>CAPACITY</Table.Th>
              <Table.Th w={180}>PROXLANE CLI</Table.Th>
              <Table.Th ta="right" w={70} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {nodes.map((n) => (
              <Table.Tr key={n.id}>
                <Table.Td>
                  <Text size="xs" fw={600}>
                    {n.name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge color={n.status === 'online' ? 'teal' : 'gray'} variant="outline">
                    {n.status}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Code className="mono-num">{n.address}</Code>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" className="mono-num">
                    {n.memory_total_mb}M / {n.disk_total_mb}M
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" className="mono-num" c="dimmed">
                    {n.proxlane_cli_version || 'bundled'}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  {!n.is_local && (
                    <ActionIcon
                      size="sm"
                      color="red"
                      variant="subtle"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/v1/admin/nodes/${n.id}`, { method: 'DELETE' });
                          load();
                        } catch (ex: any) {
                          notify(ex.message, true);
                        }
                      }}
                    >
                      <Trash2 size={13} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>
    </Stack>
  );
}

export function TemplatesAdminView({ notify }: { notify: (msg: string, isErr?: boolean) => void }) {
  const [templates, setTemplates] = useState<GameTemplate[]>([]);
  const [yamlText, setYamlText] = useState('');
  const [showImport, setShowImport] = useState(false);

  const load = () => {
    apiFetch<{ data: GameTemplate[] }>('/api/v1/templates').then((r) => setTemplates(r.data));
  };
  useEffect(() => {
    load();
  }, []);

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Box>
          <Text fw={700} size="md">
            ゲームテンプレート管理 (YAML Egg)
          </Text>
          <Text size="xs" c="dimmed">
            公式同梱テンプレートおよびカスタム YAML テンプレートを管理します。
          </Text>
        </Box>
        <Button leftSection={<FileCode size={14} />} onClick={() => setShowImport(true)}>
          カスタム YAML 登録
        </Button>
      </Group>

      <Modal
        opened={showImport}
        onClose={() => setShowImport(false)}
        title="カスタム GameTemplate YAML インポート"
        size="lg"
      >
        <Textarea
          rows={14}
          placeholder="apiVersion: proxpanel.io/v1&#10;kind: GameTemplate..."
          value={yamlText}
          onChange={(e) => setYamlText(e.currentTarget.value)}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }}
        />
        <Group justify="flex-end" mt="sm">
          <Button variant="default" onClick={() => setShowImport(false)}>
            キャンセル
          </Button>
          <Button
            onClick={async () => {
              try {
                await apiFetch('/api/v1/admin/templates', {
                  method: 'POST',
                  body: JSON.stringify({ yaml: yamlText }),
                });
                setYamlText('');
                setShowImport(false);
                load();
                notify('テンプレートを登録しました');
              } catch (ex: any) {
                notify(ex.message, true);
              }
            }}
          >
            検証して保存
          </Button>
        </Group>
      </Modal>

      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>TEMPLATE</Table.Th>
              <Table.Th w={190}>SLUG</Table.Th>
              <Table.Th w={100}>SOURCE</Table.Th>
              <Table.Th w={90}>VERSION</Table.Th>
              <Table.Th ta="right" w={70} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {templates.map((t) => (
              <Table.Tr key={t.id}>
                <Table.Td>
                  <Text size="xs" fw={600}>
                    {t.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t.description}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Code className="mono-num">{t.slug}</Code>
                </Table.Td>
                <Table.Td>
                  <Badge
                    size="xs"
                    color={t.source_type === 'official' ? 'teal' : 'gray'}
                    variant="outline"
                  >
                    {t.source_type}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" className="mono-num">
                    v{t.version}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  {t.source_type !== 'official' && (
                    <ActionIcon
                      size="sm"
                      color="red"
                      variant="subtle"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/v1/admin/templates/${t.id}`, { method: 'DELETE' });
                          load();
                        } catch (ex: any) {
                          notify(ex.message, true);
                        }
                      }}
                    >
                      <Trash2 size={13} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>
    </Stack>
  );
}

export function AuditLogsAdminView() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  useEffect(() => {
    apiFetch<{ data: AuditLog[] }>('/api/v1/admin/audit-logs').then((r) => setLogs(r.data));
  }, []);

  return (
    <Stack gap="md">
      <Text fw={700} size="md">
        操作監査ログ
      </Text>
      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={180}>TIMESTAMP</Table.Th>
              <Table.Th w={200}>ACTION</Table.Th>
              <Table.Th>ACTOR</Table.Th>
              <Table.Th w={140}>IP ADDRESS</Table.Th>
              <Table.Th>TARGET</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {logs.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>
                  <Text size="xs" className="mono-num" c="dimmed">
                    {formatDateTime(l.created_at)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Code className="mono-num">{l.action}</Code>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {l.actor_name || l.actor_type}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" className="mono-num" c="dimmed">
                    {l.ip_address}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" className="mono-num" c="dimmed">
                    {l.target_type}:{l.target_id.slice(-8)}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>
    </Stack>
  );
}

export function NotificationsAdminView({
  notify,
}: {
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [cfg, setCfg] = useState<DiscordNotificationView | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [selectedEvents, setSelectedEvents] = useState<string[]>([
    'server.crashed',
    'backup.completed',
    'proxlane.alert',
  ]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = () => {
    apiFetch<DiscordNotificationView>('/api/v1/admin/notifications/discord').then((res) => {
      setCfg(res);
      setEnabled(res.enabled);
      setSelectedEvents(res.events || []);
    });
  };

  useEffect(() => {
    load();
  }, []);

  const eventLabels: Record<string, string> = {
    'server.crashed': 'ゲームサーバー異常終了（Crash）検知時',
    'backup.completed': '手動・定期バックアップ完了時',
    'proxlane.alert': 'Proxlane トンネルエラー / 月間転送量 80% 到達時',
  };

  return (
    <Stack gap="md" maw={680}>
      <Box>
        <Text fw={700} size="md">
          Discord Webhook アラート通知設定
        </Text>
        <Text size="xs" c="dimmed">
          Webhook URL はデータベース内で AES-256-GCM により暗号化保管され、画面には再表示されません。
        </Text>
      </Box>

      <Paper p="md">
        <Group justify="space-between" mb="sm">
          <Group gap="xs">
            <Bell size={15} color="var(--mantine-color-teal-5)" />
            <Text fw={600} size="sm">
              DISCORD WEBHOOK CHANNEL
            </Text>
            {cfg?.configured ? (
              <Badge color="teal" variant="outline" className="mono-num">
                CONFIGURED ({cfg.webhook_masked})
              </Badge>
            ) : (
              <Badge color="gray" variant="outline">
                UNCONFIGURED
              </Badge>
            )}
          </Group>

          <Switch
            size="xs"
            label="Discord 通知を有効化"
            checked={enabled}
            onChange={(e) => setEnabled(e.currentTarget.checked)}
          />
        </Group>

        <Stack gap="sm">
          <PasswordInput
            label="Discord Webhook URL"
            placeholder={
              cfg?.configured
                ? '変更する場合のみ新しい https://discord.com/api/webhooks/... を入力'
                : 'https://discord.com/api/webhooks/...'
            }
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.currentTarget.value)}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          />

          <Box>
            <Text size="xs" fw={600} mb={6}>
              通知対象イベント
            </Text>
            <Stack gap={6}>
              {(cfg?.available_events || ['server.crashed', 'backup.completed', 'proxlane.alert']).map(
                (ev) => (
                  <Checkbox
                    key={ev}
                    size="xs"
                    label={eventLabels[ev] || ev}
                    checked={selectedEvents.includes(ev)}
                    onChange={(e) => {
                      if (e.currentTarget.checked) {
                        setSelectedEvents([...selectedEvents, ev]);
                      } else {
                        setSelectedEvents(selectedEvents.filter((x) => x !== ev));
                      }
                    }}
                  />
                )
              )}
            </Stack>
          </Box>

          <Group justify="space-between" mt="xs">
            <Button
              variant="default"
              leftSection={<Send size={13} />}
              disabled={!cfg?.configured}
              loading={testing}
              onClick={async () => {
                setTesting(true);
                try {
                  await apiFetch('/api/v1/admin/notifications/discord/test', { method: 'POST' });
                  notify('Discord へテスト通知を送信しました');
                } catch (ex: any) {
                  notify(ex.message, true);
                } finally {
                  setTesting(false);
                }
              }}
            >
              テスト通知を送信
            </Button>

            <Button
              loading={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  const updated = await apiFetch<DiscordNotificationView>(
                    '/api/v1/admin/notifications/discord',
                    {
                      method: 'PUT',
                      body: JSON.stringify({
                        enabled,
                        webhook_url: webhookUrl,
                        events: selectedEvents,
                      }),
                    }
                  );
                  setCfg(updated);
                  setWebhookUrl('');
                  notify('Discord 通知設定を保存しました');
                } catch (ex: any) {
                  notify(ex.message, true);
                } finally {
                  setSaving(false);
                }
              }}
            >
              設定を保存
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Stack>
  );
}
