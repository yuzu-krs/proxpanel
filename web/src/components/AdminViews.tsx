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
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { Bell, Check, Copy, FileCode, Globe, KeyRound, Send, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import {
  AuditLog,
  DiscordNotificationView,
  ExternalAPIKey,
  GameTemplate,
  ProxlaneOverview,
  User,
  WebhookDelivery,
  WebhookEndpoint,
} from '../types';
import { formatDateTime, Lang, tr } from '../i18n';
import { TunnelStatusTag } from './DashboardAndWizard';

// --- 1. Users Admin Table ---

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

// --- 2. Unified API Keys & Notifications (Discord + Outbound Webhooks) ---

export function IntegrationsAdminView({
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
  const [subTab, setSubTab] = useState<string>('api');

  // Application API keys
  const [keys, setKeys] = useState<ExternalAPIKey[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [keyName, setKeyName] = useState('');
  const [allowedIps, setAllowedIps] = useState('');
  const [issuedPlainKey, setIssuedPlainKey] = useState('');

  // Personal Access Token (Client API)
  const [patName, setPatName] = useState('');
  const [issuedPat, setIssuedPat] = useState('');

  // Outbound Webhooks
  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [issuedWhSecret, setIssuedWhSecret] = useState('');

  // Discord Webhook Alerts
  const [discordCfg, setDiscordCfg] = useState<DiscordNotificationView | null>(null);
  const [discordUrl, setDiscordUrl] = useState('');
  const [discordEnabled, setDiscordEnabled] = useState(false);
  const [discordEvents, setDiscordEvents] = useState<string[]>([
    'server.crashed',
    'backup.completed',
    'proxlane.alert',
  ]);
  const [savingDiscord, setSavingDiscord] = useState(false);
  const [testingDiscord, setTestingDiscord] = useState(false);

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

  const loadAll = () => {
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
    apiFetch<DiscordNotificationView>('/api/v1/admin/notifications/discord').then((res) => {
      setDiscordCfg(res);
      setDiscordEnabled(res.enabled);
      setDiscordEvents(res.events || []);
    });
  };

  useEffect(() => {
    loadAll();
  }, []);

  const discordEventLabels: Record<string, string> = {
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
    <Stack gap="md">
      <Box>
        <Text fw={700} size="md">
          {tr(lang, 'API・通知連携', 'API Keys & Alert Integrations')}
        </Text>
        <Text size="xs" c="dimmed">
          {tr(
            lang,
            '外部プロビジョニング API・各種 API トークン・Discord アラート・Webhook 通知を一元管理します。',
            'Manage External Provisioning API tunnels, API tokens, Discord alerts, and outbound Webhooks in one place.'
          )}
        </Text>
      </Box>

      <Tabs value={subTab} onChange={(v) => v && setSubTab(v)}>
        <Tabs.List>
          <Tabs.Tab value="api" leftSection={<KeyRound size={14} />}>
            {tr(lang, 'API キー・外部公開トンネル', 'API Keys & Public Tunnel')}
          </Tabs.Tab>
          <Tabs.Tab value="notifications" leftSection={<Bell size={14} />}>
            {tr(lang, 'Discord・Webhook 通知', 'Discord & Webhooks')}
          </Tabs.Tab>
        </Tabs.List>

        {/* Sub-tab 1: API Keys & External Tunnel */}
        <Tabs.Panel value="api" pt="md">
          <Stack gap="md">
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
                  label={tr(
                    lang,
                    'Proxlane HTTP 公開 ON (1枠使用)',
                    'Publish via Proxlane HTTP (1 slot)'
                  )}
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
                    <Code className="mono-num">
                      {extTunnel?.local_listen_addr || '127.0.0.1:8081'}
                    </Code>{' '}
                    で待受する <Code>/api/external/v1/*</Code> のみを Proxlane HTTPS トンネルで外部契約サイトへ安全に公開します。
                  </>
                ) : (
                  <>
                    Keeps the Admin Web UI private on your LAN while securely exposing only{' '}
                    <Code>/api/external/v1/*</Code> on{' '}
                    <Code className="mono-num">
                      {extTunnel?.local_listen_addr || '127.0.0.1:8081'}
                    </Code>{' '}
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
                        {
                          value: 'dynamic',
                          label: tr(lang, '動的 HTTPS URL', 'Dynamic HTTPS URL'),
                        },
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
                              : tr(
                                  lang,
                                  'HTTPS エンドポイント割当中...',
                                  'allocating https endpoint...'
                                )}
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
                      'Proxlane Automation Token が未設定です。「サーバー一覧」上部の Proxlane 設定からトークンを登録すると有効化できます。',
                      'Proxlane Automation Token is not configured. Configure it from the Proxlane bar on the Servers page.'
                    )}
                  </Text>
                </Alert>
              )}
            </Paper>

            {/* Application API Keys */}
            <Paper p="md">
              <Text fw={600} size="sm" mb={4}>
                {tr(
                  lang,
                  'Application API キー（契約サイト・自動プロビジョニング用）',
                  'Application API Keys (Billing & Provisioning)'
                )}
              </Text>
              <Text size="xs" c="dimmed" mb="xs">
                {tr(
                  lang,
                  '/api/external/v1 向けのスコープ制限・IP制限付きキーを発行します。',
                  'Scoped and IP-restricted keys for /api/external/v1 provisioning endpoints.'
                )}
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
                    loadAll();
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                }}
              >
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" mb="xs">
                  <TextInput
                    required
                    placeholder={tr(
                      lang,
                      'キー名 (例: Billing Production)',
                      'Key Name (e.g. Billing Production)'
                    )}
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

                <Button type="submit">{tr(lang, 'Application API キー発行', 'Generate API Key')}</Button>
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
                                loadAll();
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
                              loadAll();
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

            {/* Personal Access Token (Client API) — Consolidated here from Account Settings! */}
            <Paper p="md">
              <Text fw={600} size="sm" mb={4}>
                {tr(
                  lang,
                  '個人アクセストークン（ローカル Client API / CLI 自動化用）',
                  'Personal Access Token (Local Client API / Scripts)'
                )}
              </Text>
              <Text size="xs" c="dimmed" mb="xs">
                {tr(
                  lang,
                  'LAN 内のスクリプト等から /api/v1/* を呼び出すための Bearer トークンを発行します。',
                  'Issue a Bearer token to call /api/v1/* from local scripts or automation tools.'
                )}
              </Text>
              {issuedPat && (
                <Alert color="teal" variant="light" mb="xs" py="xs">
                  <Group justify="space-between">
                    <Code className="mono-num">{issuedPat}</Code>
                    <CopyButton value={issuedPat}>
                      {({ copied, copy }) => (
                        <Button
                          size="compact-xs"
                          leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                          onClick={copy}
                        >
                          {copied ? tr(lang, 'コピー済み', 'Copied') : tr(lang, 'コピー', 'Copy')}
                        </Button>
                      )}
                    </CopyButton>
                  </Group>
                </Alert>
              )}
              <Group gap="xs">
                <TextInput
                  style={{ flex: 1 }}
                  placeholder={tr(
                    lang,
                    'トークン名 (例: Local CLI)',
                    'Token Name (e.g. Local CLI)'
                  )}
                  value={patName}
                  onChange={(e) => setPatName(e.currentTarget.value)}
                />
                <Button
                  variant="default"
                  onClick={async () => {
                    try {
                      const res = await apiFetch<{ plain_token: string }>('/api/v1/auth/tokens', {
                        method: 'POST',
                        body: JSON.stringify({ name: patName }),
                      });
                      setIssuedPat(res.plain_token);
                      setPatName('');
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  {tr(lang, '個人トークン発行', 'Issue Personal Token')}
                </Button>
              </Group>
            </Paper>
          </Stack>
        </Tabs.Panel>

        {/* Sub-tab 2: Discord & Outbound Webhooks */}
        <Tabs.Panel value="notifications" pt="md">
          <Stack gap="md">
            {/* 1. Discord Webhook Alerts */}
            <Paper p="md">
              <Group justify="space-between" mb="sm" wrap="wrap">
                <Group gap="xs">
                  <Bell size={15} color="var(--mantine-color-teal-5)" />
                  <Text fw={600} size="sm">
                    {tr(lang, 'Discord アラート通知', 'Discord Webhook Alerts')}
                  </Text>
                  {discordCfg?.configured ? (
                    <Badge color="teal" variant="outline" className="mono-num">
                      {tr(lang, '設定済み', 'CONFIGURED')} ({discordCfg.webhook_masked})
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
                  checked={discordEnabled}
                  onChange={(e) => setDiscordEnabled(e.currentTarget.checked)}
                />
              </Group>

              <Stack gap="sm">
                <PasswordInput
                  label="Discord Webhook URL"
                  placeholder={
                    discordCfg?.configured
                      ? tr(
                          lang,
                          '変更する場合のみ新しい https://discord.com/api/webhooks/... を入力',
                          'Enter a new https://discord.com/api/webhooks/... URL only to replace it'
                        )
                      : 'https://discord.com/api/webhooks/...'
                  }
                  value={discordUrl}
                  onChange={(e) => setDiscordUrl(e.currentTarget.value)}
                  styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                />

                <Box>
                  <Text size="xs" fw={600} mb={6}>
                    {tr(lang, '通知対象イベント', 'Subscribed Events')}
                  </Text>
                  <Stack gap={6}>
                    {(
                      discordCfg?.available_events || [
                        'server.crashed',
                        'backup.completed',
                        'proxlane.alert',
                      ]
                    ).map((ev) => (
                      <Checkbox
                        key={ev}
                        size="xs"
                        label={discordEventLabels[ev] || ev}
                        checked={discordEvents.includes(ev)}
                        onChange={(e) => {
                          if (e.currentTarget.checked) {
                            setDiscordEvents([...discordEvents, ev]);
                          } else {
                            setDiscordEvents(discordEvents.filter((x) => x !== ev));
                          }
                        }}
                      />
                    ))}
                  </Stack>
                </Box>

                <Group justify="space-between" mt="xs">
                  <Button
                    variant="default"
                    leftSection={<Send size={13} />}
                    disabled={!discordCfg?.configured}
                    loading={testingDiscord}
                    onClick={async () => {
                      setTestingDiscord(true);
                      try {
                        await apiFetch('/api/v1/admin/notifications/discord/test', {
                          method: 'POST',
                        });
                        notify(
                          tr(
                            lang,
                            'Discord へテスト通知を送信しました',
                            'Sent test alert to Discord'
                          )
                        );
                      } catch (ex: any) {
                        notify(ex.message, true);
                      } finally {
                        setTestingDiscord(false);
                      }
                    }}
                  >
                    {tr(lang, 'テスト通知を送信', 'Send Test Alert')}
                  </Button>

                  <Button
                    loading={savingDiscord}
                    onClick={async () => {
                      setSavingDiscord(true);
                      try {
                        const updated = await apiFetch<DiscordNotificationView>(
                          '/api/v1/admin/notifications/discord',
                          {
                            method: 'PUT',
                            body: JSON.stringify({
                              enabled: discordEnabled,
                              webhook_url: discordUrl,
                              events: discordEvents,
                            }),
                          }
                        );
                        setDiscordCfg(updated);
                        setDiscordUrl('');
                        notify(
                          tr(
                            lang,
                            'Discord 通知設定を保存しました',
                            'Saved Discord notification settings'
                          )
                        );
                      } catch (ex: any) {
                        notify(ex.message, true);
                      } finally {
                        setSavingDiscord(false);
                      }
                    }}
                  >
                    {tr(lang, 'Discord 設定を保存', 'Save Discord Settings')}
                  </Button>
                </Group>
              </Stack>
            </Paper>

            {/* 2. Outbound HMAC-SHA256 Webhooks */}
            <Paper p="md">
              <Text fw={600} size="sm" mb={4}>
                {tr(
                  lang,
                  'システム連携 Outbound Webhook (HMAC-SHA256)',
                  'System Outbound Webhooks (HMAC-SHA256)'
                )}
              </Text>
              <Text size="xs" c="dimmed" mb="xs">
                {tr(
                  lang,
                  '外部システムへ署名付きイベントペイロードを自動送信します。',
                  'Delivers signed JSON event payloads to external billing or monitoring systems.'
                )}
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
                    const res = await apiFetch<{ signing_secret: string }>(
                      '/api/v1/admin/webhooks',
                      {
                        method: 'POST',
                        body: JSON.stringify({ name: whName, target_url: whUrl }),
                      }
                    );
                    setIssuedWhSecret(res.signing_secret);
                    setWhName('');
                    setWhUrl('');
                    loadAll();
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
                            loadAll();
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
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

// --- 3. Game Templates & Audit Logs ---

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
