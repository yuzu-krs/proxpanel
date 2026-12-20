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
import {
  Activity,
  Bell,
  Check,
  Copy,
  FileCode,
  Globe,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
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
import { formatBytes, formatDateTime, Lang, tr } from '../i18n';
import { TunnelStatusTag } from './DashboardAndWizard';

// --- 1. Proxlane Admin Console ---

export function ProxlaneAdminView({
  lang = 'ja',
  proxlane,
  onRefresh,
  notify,
}: {
  lang?: Lang;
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
      notify(tr(lang, 'Proxlane Automation Token を更新しました', 'Updated Proxlane Automation Token'));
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
            {tr(lang, 'Proxlane 連携・トンネル統合コンソール', 'Proxlane Tunnel Control Plane')}
          </Text>
          <Text size="xs" c="dimmed">
            {tr(
              lang,
              '運営者の Automation Token、稼働中トンネル一覧（ゲーム鯖 & 外部API）、固定枠予約、接続診断を一元管理します。',
              'Manage your operator Automation Token, active tunnel topology, reserved endpoints, and diagnostics.'
            )}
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
          {tr(lang, 'Proxlane Doctor 診断実行', 'Run Proxlane Doctor')}
        </Button>
      </Group>

      {doctor && (
        <Paper p="sm">
          <Group justify="space-between" mb="xs">
            <Group gap="xs">
              <Text size="xs" fw={700} tt="uppercase">
                {tr(lang, 'Proxlane 接続診断結果', 'PROXLANE DOCTOR DIAGNOSTICS')}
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
              {tr(lang, '閉じる', 'Close')}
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
              {tr(lang, 'Automation Token 認証情報', 'AGENT TOKEN CREDENTIAL')}
            </Text>
            {proxlane?.configured ? (
              <Badge color="teal" variant="outline" className="mono-num">
                {tr(lang, '連携済み', 'LINKED')} ({proxlane.token_masked})
              </Badge>
            ) : (
              <Badge color="gray" variant="outline">
                {tr(lang, '未設定', 'UNCONFIGURED')}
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
                  notify(tr(lang, '枠情報を同期しました', 'Synchronized quota & endpoints'));
                }}
              >
                {tr(lang, '同期', 'Sync')}
              </Button>
              <Button
                color="red"
                variant="outline"
                onClick={async () => {
                  if (
                    !window.confirm(
                      tr(lang, 'Proxlane 連携を解除しますか？', 'Unlink Proxlane account?')
                    )
                  )
                    return;
                  await apiFetch('/api/v1/admin/proxlane/token', { method: 'DELETE' });
                  onRefresh();
                  notify(tr(lang, '連携を解除しました', 'Unlinked Proxlane token'));
                }}
              >
                {tr(lang, '解除', 'Unlink')}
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
              {tr(lang, 'トークン保存', 'Save Token')}
            </Button>
          </Group>
        </form>

        {proxlane?.mock_mode && (
          <Group gap={6} mt="xs">
            <Text size="xs" c="dimmed">
              {tr(lang, 'モックプリセット:', 'Mock Presets:')}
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
            <Alert
              color="red"
              title={tr(
                lang,
                'Proxlane 認証・アカウント状態の確認が必要です',
                'Proxlane Authentication / Account Alert'
              )}
            >
              <Text size="xs">
                {proxlane.account_status === 'suspended'
                  ? tr(
                      lang,
                      'Proxlane アカウントが停止中 (ACCOUNT_SUSPENDED) です。Proxlane ダッシュボードで契約状態を確認してください。',
                      'Your Proxlane account is suspended (ACCOUNT_SUSPENDED). Check your subscription status on Proxlane.'
                    )
                  : tr(
                      lang,
                      'Automation Token が無効または失効しています。Proxlane の認証情報画面で新しい Automation Token を発行し再登録してください。',
                      'Your Automation Token is invalid or revoked. Issue a new Automation Token on Proxlane and update it above.'
                    )}
              </Text>
            </Alert>
          )}

          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                {tr(lang, '契約プラン', 'SUBSCRIPTION PLAN')}
              </Text>
              <Text className="mono-num" fw={700} size="lg" tt="uppercase" mt={4}>
                {proxlane.plan_name}
              </Text>
              <Text size="xs" c="dimmed">
                UDP:{' '}
                {proxlane.udp_allowed
                  ? tr(lang, '利用可能', 'ENABLED')
                  : tr(lang, '非対応', 'DISABLED')}
              </Text>
            </Paper>

            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                {tr(lang, '同時接続トンネル枠', 'CONCURRENT TUNNELS')}
              </Text>
              <Text className="mono-num" fw={700} size="lg" mt={4}>
                {proxlane.used_tunnels_total} / {proxlane.max_tunnels}
              </Text>
              <Text size="xs" c="teal" className="mono-num">
                {tr(lang, '空き', 'AVAIL')}: {proxlane.available_tunnels}
                {proxlane.external_active_tunnels > 0
                  ? ` (${tr(lang, '外部端末', 'EXT')}: ${proxlane.external_active_tunnels})`
                  : ''}
              </Text>
            </Paper>

            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                {tr(lang, '予約固定エンドポイント', 'RESERVED ENDPOINTS')}
              </Text>
              <Text className="mono-num" fw={700} size="sm" mt={6}>
                HTTP {proxlane.assigned_reserved_http}/{proxlane.max_reserved_http} · TCP{' '}
                {proxlane.assigned_reserved_tcp}/{proxlane.max_reserved_tcp} · UDP{' '}
                {proxlane.assigned_reserved_udp}/{proxlane.max_reserved_udp}
              </Text>
              {proxlane.protocol_limits && Object.keys(proxlane.protocol_limits).length > 0 && (
                <Text size="xs" c="dimmed" className="mono-num" mt={4}>
                  {tr(lang, '上限', 'LIMIT')}: HTTP {proxlane.protocol_limits.http ?? 0} / TCP{' '}
                  {proxlane.protocol_limits.tcp ?? 0} / UDP {proxlane.protocol_limits.udp ?? 0}
                </Text>
              )}
            </Paper>

            <Paper p="sm">
              <Text size="xs" c="dimmed" fw={600}>
                {tr(lang, '月間転送量', 'MONTHLY BANDWIDTH')}
              </Text>
              <Text className="mono-num" fw={700} size="sm" mt={4} mb={6}>
                {formatBytes(proxlane.bandwidth_used_bytes)} /{' '}
                {formatBytes(proxlane.bandwidth_limit_bytes)}
              </Text>
              <Progress value={bwPct} size="xs" color={bwPct >= 80 ? 'yellow' : 'teal'} />
              {proxlane.period_resets_at && (
                <Text size="xs" c="dimmed" className="mono-num" mt={4}>
                  {tr(lang, 'リセット', 'RESET')}: {formatDateTime(proxlane.period_resets_at, lang)}
                </Text>
              )}
            </Paper>
          </SimpleGrid>

          {/* Unified Active Tunnel Sessions Topology */}
          <Paper p="sm">
            <Group justify="space-between" mb="xs">
              <Text fw={600} size="sm">
                {tr(lang, '構成済み・稼働中トンネル一覧', 'Active Tunnel Topology')}
              </Text>
              <Badge variant="outline" color="gray" className="mono-num">
                {(proxlane.active_sessions || []).length}{' '}
                {tr(lang, '件', 'SESSIONS')}
              </Badge>
            </Group>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={110}>{tr(lang, 'プロトコル', 'TYPE')}</Table.Th>
                  <Table.Th>{tr(lang, '対象 / プロファイル', 'TARGET / PROFILE')}</Table.Th>
                  <Table.Th w={140}>{tr(lang, 'ローカル接続先', 'LOCAL')}</Table.Th>
                  <Table.Th w={110}>{tr(lang, 'モード', 'MODE')}</Table.Th>
                  <Table.Th>{tr(lang, '公開エンドポイント', 'PUBLIC ENDPOINT')}</Table.Th>
                  <Table.Th w={110}>{tr(lang, '状態', 'STATE')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(proxlane.active_sessions || []).length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={6} ta="center">
                      <Text size="xs" c="dimmed" py="xs">
                        {tr(
                          lang,
                          '有効化されているトンネルはありません',
                          'No active tunnels configured'
                        )}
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
                            {sess.mode === 'reserved'
                              ? tr(lang, '固定枠', 'RESERVED')
                              : tr(lang, '動的', 'DYNAMIC')}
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
                            {sess.error_message ||
                              tr(lang, '待機中 (起動待ち)', 'standby (waiting for start)')}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <TunnelStatusTag status={sess.status} lang={lang} />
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
                  {tr(
                    lang,
                    '予約固定エンドポイント一覧 (HTTP / TCP / UDP)',
                    'Reserved Endpoints (HTTP / TCP / UDP)'
                  )}
                </Text>
                {!proxlane.mock_mode && (
                  <Text size="xs" c="dimmed">
                    {tr(
                      lang,
                      '固定ポート・予約ホスト名の作成や解除は Proxlane ダッシュボードで行い、「予約枠を同期」でパネルへ反映します。',
                      'Manage reserved ports and subdomains on the Proxlane dashboard, then click Sync to update.'
                    )}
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
                      notify(
                        tr(
                          lang,
                          '固定エンドポイントを予約しました (Mock)',
                          'Reserved mock endpoint'
                        )
                      );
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
                      placeholder={tr(
                        lang,
                        'サブドメイン (例: mc-sub / ext-api)',
                        'subdomain (e.g. mc-sub / ext-api)'
                      )}
                      disabled={resProto === 'udp'}
                      value={resProto === 'udp' ? '' : resSub}
                      onChange={(e) => setResSub(e.currentTarget.value)}
                      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                    />
                    <Button type="submit" leftSection={<Plus size={13} />}>
                      {tr(lang, 'Mock 予約確保', 'Reserve Mock')}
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
                    {tr(lang, 'Proxlane エンドポイント管理を開く', 'Open Proxlane Endpoints')}
                  </Button>
                  <Button
                    variant="default"
                    leftSection={<RefreshCw size={13} />}
                    onClick={async () => {
                      await apiFetch('/api/v1/admin/proxlane/sync', { method: 'POST' });
                      onRefresh();
                      notify(
                        tr(
                          lang,
                          'Proxlane から予約エンドポイントを同期しました',
                          'Synchronized reserved endpoints from Proxlane'
                        )
                      );
                    }}
                  >
                    {tr(lang, '予約枠を同期', 'Sync Endpoints')}
                  </Button>
                </Group>
              )}
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={100}>{tr(lang, 'プロトコル', 'PROTOCOL')}</Table.Th>
                  <Table.Th>{tr(lang, '公開エンドポイント', 'PUBLIC ENDPOINT')}</Table.Th>
                  <Table.Th>{tr(lang, '割当先サーバー', 'ASSIGNED INSTANCE')}</Table.Th>
                  {proxlane.mock_mode && (
                    <Table.Th ta="right" w={80}>
                      {tr(lang, '解放', 'RELEASE')}
                    </Table.Th>
                  )}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(proxlane.reserved_endpoints || []).length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={proxlane.mock_mode ? 4 : 3} ta="center">
                      <Text size="xs" c="dimmed" py="xs">
                        {tr(
                          lang,
                          '予約済み固定エンドポイントはありません',
                          'No reserved endpoints found'
                        )}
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
                              {tr(lang, '未検証', 'UNVERIFIED')}
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c={ep.assigned_server_name ? undefined : 'dimmed'}>
                          {ep.assigned_server_name || tr(lang, '未割当', 'UNASSIGNED')}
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

export function UsersAdminView({
  lang = 'ja',
  notify,
}: {
  lang?: Lang;
  notify: (msg: string, isErr?: boolean) => void;
}) {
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
          {tr(lang, 'ユーザー管理', 'User Management')}
        </Text>
        <Text size="xs" c="dimmed">
          {tr(
            lang,
            'ローカルアカウントおよび外部契約サイト連携ユーザーの権限・有効状態を管理します。',
            'Manage local accounts, external billing users, roles, and active status.'
          )}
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
              notify(tr(lang, 'ユーザーを追加しました', 'User created'));
            } catch (ex: any) {
              notify(ex.message, true);
            }
          }}
        >
          <SimpleGrid cols={{ base: 1, sm: 5 }} spacing="xs">
            <TextInput
              required
              placeholder={tr(lang, 'ユーザー名', 'username')}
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
              placeholder={tr(lang, '表示名', 'Display Name')}
              value={displayName}
              onChange={(e) => setDisplayName(e.currentTarget.value)}
            />
            <PasswordInput
              required
              minLength={8}
              placeholder={tr(lang, 'パスワード (8文字以上)', 'Password (8+)')}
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
              <Button type="submit">{tr(lang, '作成', 'Create')}</Button>
            </Group>
          </SimpleGrid>
        </form>
      </Paper>

      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{tr(lang, 'ユーザー', 'USER')}</Table.Th>
              <Table.Th>{tr(lang, 'メールアドレス', 'EMAIL')}</Table.Th>
              <Table.Th w={110}>{tr(lang, '権限', 'ROLE')}</Table.Th>
              <Table.Th w={110}>{tr(lang, '状態', 'STATUS')}</Table.Th>
              <Table.Th ta="right" w={210}>
                {tr(lang, '操作', 'ACTIONS')}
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
                    {u.is_active ? tr(lang, '有効', 'ACTIVE') : tr(lang, '停止中', 'DISABLED')}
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
                      {tr(lang, '権限切替', 'Toggle Role')}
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
                      {u.is_active ? tr(lang, '停止', 'Disable') : tr(lang, '有効化', 'Enable')}
                    </Button>
                    <ActionIcon
                      size="sm"
                      color="red"
                      variant="subtle"
                      onClick={async () => {
                        if (
                          !window.confirm(
                            tr(
                              lang,
                              `${u.username} を削除しますか？`,
                              `Delete user ${u.username}?`
                            )
                          )
                        )
                          return;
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
  lang = 'ja',
  proxlane,
  onRefreshProxlane,
  notify,
}: {
  lang?: Lang;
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
    (ep) =>
      ep.protocol === 'http' &&
      (!ep.assigned_server_id || ep.assigned_server_id === '__external_api__')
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
      notify(
        enabled
          ? tr(
              lang,
              '外部API用 Proxlane トンネルを有効化しました',
              'Enabled dedicated Proxlane tunnel for External API'
            )
          : tr(lang, '外部API用トンネルを停止しました', 'Stopped External API tunnel')
      );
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
          {tr(
            lang,
            '外部プロビジョニング API (/api/external/v1)',
            'External Provisioning API (/api/external/v1)'
          )}
        </Text>
        <Text size="xs" c="dimmed">
          {tr(
            lang,
            '外部の契約サイト・決済システムからサーバーの自動構築・Suspend・解約削除を制御する API キー・Proxlane 専用公開トンネル・Webhook を管理します。',
            'Manage scoped Application API keys, isolated Proxlane HTTPS tunnel exposure, and outbound Webhooks for billing portals.'
          )}
        </Text>
      </Box>

      {/* Dedicated Proxlane HTTP Tunnel for External API */}
      <Paper p="md">
        <Group justify="space-between" wrap="wrap" mb="xs">
          <Group gap="xs">
            <Globe size={16} color="var(--mantine-color-teal-5)" />
            <Text fw={600} size="sm">
              {tr(
                lang,
                'Proxlane 外部 API 専用公開トンネル（管理画面非露出・隔離ポート）',
                'Dedicated Proxlane External API Tunnel (Isolated Listener)'
              )}
            </Text>
            {extTunnel && <TunnelStatusTag status={extTunnel.tunnel_status} lang={lang} />}
          </Group>

          <Switch
            size="xs"
            label={tr(lang, 'Proxlane HTTP 公開 ON (1枠使用)', 'Publish via Proxlane HTTP (1 slot)')}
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
          {lang === 'ja' ? (
            <>
              管理コンソール（Web UI）は LAN 内に閉じたまま、
              <Code className="mono-num">{extTunnel?.local_listen_addr || '127.0.0.1:8081'}</Code>{' '}
              で待受する <Code>/api/external/v1/*</Code> のみを Proxlane HTTPS トンネルで外部契約サイトへ安全に公開します。
            </>
          ) : (
            <>
              Keeps the Admin Web UI private on your LAN while securely exposing only{' '}
              <Code>/api/external/v1/*</Code> on{' '}
              <Code className="mono-num">{extTunnel?.local_listen_addr || '127.0.0.1:8081'}</Code>{' '}
              over Proxlane HTTPS.
            </>
          )}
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
                  {
                    value: 'reserved',
                    label: tr(
                      lang,
                      '予約 HTTP ホスト (推奨・URL固定)',
                      'Reserved HTTP Host (Recommended)'
                    ),
                  },
                  { value: 'dynamic', label: tr(lang, '動的 HTTPS URL', 'Dynamic HTTPS URL') },
                ]}
              />

              {(extTunnel?.assignment_mode || 'reserved') === 'reserved' && (
                <Select
                  placeholder={tr(
                    lang,
                    `空きHTTP予約枠から自動選択 (${httpEndpoints.length} 件)`,
                    `Auto-select free HTTP endpoint (${httpEndpoints.length} available)`
                  )}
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
                      {tr(lang, '外部公開ベースURL:', 'EXTERNAL BASE URL:')}
                    </Text>
                    <Code className="mono-num">
                      {extTunnel.public_url
                        ? `${extTunnel.public_url}/api/external/v1`
                        : tr(lang, 'HTTPS エンドポイント割当中...', 'allocating https endpoint...')}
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
                          {copied
                            ? tr(lang, 'コピーしました', 'Copied')
                            : tr(lang, 'ベースURLをコピー', 'Copy Base URL')}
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
              {tr(
                lang,
                'Proxlane Automation Token が未設定です。「Proxlane 連携」画面でトークンを登録すると有効化できます。',
                'Proxlane Automation Token is not configured. Link a token in the Proxlane tab first.'
              )}
            </Text>
          </Alert>
        )}
      </Paper>

      <Paper p="md">
        <Text fw={600} size="sm" mb="xs">
          {tr(lang, 'Application API キー発行', 'Issue Application API Key')}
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
                    {copied
                      ? tr(lang, 'コピー済み', 'Copied')
                      : tr(lang, 'シークレットをコピー', 'Copy Secret')}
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
              placeholder={tr(lang, 'キー名 (例: Billing Production)', 'Key Name (e.g. Billing Production)')}
              value={keyName}
              onChange={(e) => setKeyName(e.currentTarget.value)}
            />
            <TextInput
              placeholder={tr(
                lang,
                '許可IP / CIDR カンマ区切り (空欄=制限なし)',
                'Allowed IPs / CIDR (blank = unrestricted)'
              )}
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

          <Button type="submit">{tr(lang, 'API キー発行', 'Generate API Key')}</Button>
        </form>

        <Table mt="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{tr(lang, '名前', 'NAME')}</Table.Th>
              <Table.Th w={150}>{tr(lang, 'プレフィックス', 'PREFIX')}</Table.Th>
              <Table.Th>{tr(lang, 'スコープ', 'SCOPES')}</Table.Th>
              <Table.Th w={170}>{tr(lang, '最終使用', 'LAST USED')}</Table.Th>
              <Table.Th ta="right" w={130}>
                {tr(lang, '操作', 'ACTIONS')}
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
                        {tr(lang, '失効済み', 'REVOKED')}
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
                    {formatDateTime(k.last_used_at, lang)}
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
                        {tr(lang, '失効', 'Revoke')}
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
          {tr(lang, 'Outbound Webhook 通知先 (HMAC-SHA256)', 'Outbound Webhooks (HMAC-SHA256)')}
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
              placeholder={tr(lang, 'Webhook 名', 'Webhook Name')}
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
            <Button type="submit">{tr(lang, '登録', 'Register')}</Button>
          </Group>
        </form>

        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{tr(lang, '名前', 'NAME')}</Table.Th>
              <Table.Th>{tr(lang, '送信先 URL', 'ENDPOINT URL')}</Table.Th>
              <Table.Th ta="right" w={80}>
                {tr(lang, '削除', 'DELETE')}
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
              {tr(lang, '最近の配信履歴', 'RECENT DELIVERIES')}
            </Text>
            {deliveries.slice(0, 6).map((d) => (
              <Group key={d.id} justify="space-between" py={2}>
                <Code className="mono-num">
                  {d.event_type} ({d.status})
                </Code>
                <Text size="xs" className="mono-num" c="dimmed">
                  HTTP {d.http_status} · {formatDateTime(d.created_at, lang)}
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

export function NodesAdminView({
  lang = 'ja',
  notify,
}: {
  lang?: Lang;
  notify: (msg: string, isErr?: boolean) => void;
}) {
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
          {tr(lang, 'ノード管理', 'Node Management')}
        </Text>
        <Text size="xs" c="dimmed">
          {tr(
            lang,
            'ゲームコンテナおよび Proxlane トンネルを実行するホストノード一覧です。',
            'Manage host machines running game containers and Proxlane tunnels.'
          )}
        </Text>
      </Box>

      {enrollToken && (
        <Alert color="teal" variant="light" py="xs">
          <Text size="xs" mb={4}>
            {tr(
              lang,
              '増設マシンで以下のワンタイム登録コマンドを実行してください (15分有効):',
              'Run this one-time enrollment command on your remote node (valid for 15 minutes):'
            )}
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
              placeholder={tr(lang, 'ノード名 (例: node-tokyo-2)', 'Node Name (e.g. node-tokyo-2)')}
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
            <Button type="submit">{tr(lang, '増設トークン発行', 'Issue Enrollment Token')}</Button>
          </Group>
        </form>
      </Paper>

      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{tr(lang, 'ノード名', 'NODE')}</Table.Th>
              <Table.Th w={110}>{tr(lang, '状態', 'STATUS')}</Table.Th>
              <Table.Th>{tr(lang, 'アドレス', 'ADDRESS')}</Table.Th>
              <Table.Th w={180}>{tr(lang, '容量', 'CAPACITY')}</Table.Th>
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

export function TemplatesAdminView({
  lang = 'ja',
  notify,
}: {
  lang?: Lang;
  notify: (msg: string, isErr?: boolean) => void;
}) {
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
            {tr(lang, 'ゲームテンプレート管理 (YAML Egg)', 'Game Templates (YAML Egg)')}
          </Text>
          <Text size="xs" c="dimmed">
            {tr(
              lang,
              '公式同梱テンプレートおよびカスタム YAML テンプレートを管理します。',
              'Manage built-in official game templates and custom YAML templates.'
            )}
          </Text>
        </Box>
        <Button leftSection={<FileCode size={14} />} onClick={() => setShowImport(true)}>
          {tr(lang, 'カスタム YAML 登録', 'Import Custom YAML')}
        </Button>
      </Group>

      <Modal
        opened={showImport}
        onClose={() => setShowImport(false)}
        title={tr(
          lang,
          'カスタム GameTemplate YAML インポート',
          'Import Custom GameTemplate YAML'
        )}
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
            {tr(lang, 'キャンセル', 'Cancel')}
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
                notify(tr(lang, 'テンプレートを登録しました', 'Template imported'));
              } catch (ex: any) {
                notify(ex.message, true);
              }
            }}
          >
            {tr(lang, '検証して保存', 'Validate & Save')}
          </Button>
        </Group>
      </Modal>

      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{tr(lang, 'テンプレート名', 'TEMPLATE')}</Table.Th>
              <Table.Th w={190}>SLUG</Table.Th>
              <Table.Th w={100}>{tr(lang, '提供元', 'SOURCE')}</Table.Th>
              <Table.Th w={90}>{tr(lang, 'バージョン', 'VERSION')}</Table.Th>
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
                    {t.source_type === 'official'
                      ? tr(lang, '公式', 'official')
                      : tr(lang, 'カスタム', 'custom')}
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

export function AuditLogsAdminView({ lang = 'ja' }: { lang?: Lang }) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  useEffect(() => {
    apiFetch<{ data: AuditLog[] }>('/api/v1/admin/audit-logs').then((r) => setLogs(r.data));
  }, []);

  return (
    <Stack gap="md">
      <Text fw={700} size="md">
        {tr(lang, '操作監査ログ', 'Audit Logs')}
      </Text>
      <Paper p={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={180}>{tr(lang, '日時', 'TIMESTAMP')}</Table.Th>
              <Table.Th w={200}>{tr(lang, '操作種別', 'ACTION')}</Table.Th>
              <Table.Th>{tr(lang, '実行者', 'ACTOR')}</Table.Th>
              <Table.Th w={140}>{tr(lang, 'IP アドレス', 'IP ADDRESS')}</Table.Th>
              <Table.Th>{tr(lang, '対象', 'TARGET')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {logs.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>
                  <Text size="xs" className="mono-num" c="dimmed">
                    {formatDateTime(l.created_at, lang)}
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
  lang = 'ja',
  notify,
}: {
  lang?: Lang;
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
    'server.crashed': tr(
      lang,
      'ゲームサーバー異常終了（Crash）検知時',
      'Game server crash detected'
    ),
    'backup.completed': tr(
      lang,
      '手動・定期バックアップ完了時',
      'Manual or scheduled backup completed'
    ),
    'proxlane.alert': tr(
      lang,
      'Proxlane トンネルエラー / 月間転送量 80% 到達時',
      'Proxlane tunnel error or 80% monthly bandwidth alert'
    ),
  };

  return (
    <Stack gap="md" maw={680}>
      <Box>
        <Text fw={700} size="md">
          {tr(lang, 'Discord Webhook アラート通知設定', 'Discord Webhook Alert Notifications')}
        </Text>
        <Text size="xs" c="dimmed">
          {tr(
            lang,
            'Webhook URL はデータベース内で AES-256-GCM により暗号化保管され、画面には再表示されません。',
            'Webhook URLs are encrypted at rest with AES-256-GCM and never exposed back in plaintext.'
          )}
        </Text>
      </Box>

      <Paper p="md">
        <Group justify="space-between" mb="sm">
          <Group gap="xs">
            <Bell size={15} color="var(--mantine-color-teal-5)" />
            <Text fw={600} size="sm">
              {tr(lang, 'Discord 通知チャンネル', 'DISCORD WEBHOOK CHANNEL')}
            </Text>
            {cfg?.configured ? (
              <Badge color="teal" variant="outline" className="mono-num">
                {tr(lang, '設定済み', 'CONFIGURED')} ({cfg.webhook_masked})
              </Badge>
            ) : (
              <Badge color="gray" variant="outline">
                {tr(lang, '未設定', 'UNCONFIGURED')}
              </Badge>
            )}
          </Group>

          <Switch
            size="xs"
            label={tr(lang, 'Discord 通知を有効化', 'Enable Discord Alerts')}
            checked={enabled}
            onChange={(e) => setEnabled(e.currentTarget.checked)}
          />
        </Group>

        <Stack gap="sm">
          <PasswordInput
            label="Discord Webhook URL"
            placeholder={
              cfg?.configured
                ? tr(
                    lang,
                    '変更する場合のみ新しい https://discord.com/api/webhooks/... を入力',
                    'Enter a new https://discord.com/api/webhooks/... URL only to replace it'
                  )
                : 'https://discord.com/api/webhooks/...'
            }
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.currentTarget.value)}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          />

          <Box>
            <Text size="xs" fw={600} mb={6}>
              {tr(lang, '通知対象イベント', 'Subscribed Events')}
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
                  notify(tr(lang, 'Discord へテスト通知を送信しました', 'Sent test alert to Discord'));
                } catch (ex: any) {
                  notify(ex.message, true);
                } finally {
                  setTesting(false);
                }
              }}
            >
              {tr(lang, 'テスト通知を送信', 'Send Test Alert')}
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
                  notify(tr(lang, 'Discord 通知設定を保存しました', 'Saved Discord notification settings'));
                } catch (ex: any) {
                  notify(ex.message, true);
                } finally {
                  setSaving(false);
                }
              }}
            >
              {tr(lang, '設定を保存', 'Save Settings')}
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Stack>
  );
}
