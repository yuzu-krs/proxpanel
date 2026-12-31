import React, { useEffect, useRef, useState } from 'react';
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
import { Bell, Check, Copy, FileCode, Globe, KeyRound, Send, Settings, Trash2 } from 'lucide-react';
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
import { dict, formatDateTime, Lang, tr } from '../i18n';
import { IntegrationTab, integrationTabLabel } from '../navigation';
import { useConfirmDialog } from './ConfirmModal';
import { TunnelStatusTag } from './DashboardAndWizard';

// --- 1. Users Admin Table ---

export function UsersAdminView({
  currentUser,
  lang = 'ja',
  notify,
  onOpenSettings,
}: {
  currentUser: User;
  lang?: Lang;
  notify: (msg: string, isErr?: boolean) => void;
  onOpenSettings: () => void;
}) {
  const { askConfirm, confirmModal } = useConfirmDialog(lang);
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const latestLoad = useRef(0);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');

  const load = async () => {
    const request = ++latestLoad.current;
    setUsersLoading(true);
    setUsersError(null);
    try {
      const result = await apiFetch<{ data: User[] }>('/api/v1/admin/users');
      if (request === latestLoad.current) setUsers(result.data);
    } catch (error) {
      if (request === latestLoad.current) {
        setUsersError(error instanceof Error ? error.message : tr(lang, 'ユーザーを読み込めませんでした', 'Could not load users'));
      }
    } finally {
      if (request === latestLoad.current) setUsersLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const execCreateUser = async () => {
    if (creating) return;
    setCreating(true);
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
    } finally {
      setCreating(false);
    }
  };

  return (
    <Stack gap="md">
      <Text size="xs" c="dimmed">
        {tr(
          lang,
          'ローカルアカウントおよび外部契約サイト連携ユーザーの権限・有効状態を管理します。',
          'Manage local accounts, external billing users, roles, and active status.'
        )}
      </Text>

      <Paper p="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (creating) return;
            if (role === 'admin') {
              askConfirm({
                title: tr(
                  lang,
                  '管理者 (ADMIN) 権限のユーザーを作成しますか？',
                  'Create Full Admin User?'
                ),
                message: tr(
                  lang,
                  `@${username} にパネル全体の管理権限（全サーバー操作・Proxlane設定・ユーザー管理）を付与して作成します。`,
                  `Grant @${username} full panel administrator privileges (all servers, Proxlane settings, and user management)?`
                ),
                confirmLabel: tr(lang, 'ADMIN として作成', 'Create Admin'),
                color: 'yellow',
                onConfirm: execCreateUser,
              });
              return;
            }
            await execCreateUser();
          }}
        >
          <SimpleGrid type="container" cols={{ base: 1, '27rem': 2, '52rem': 5 }} spacing="sm">
            <TextInput
              required
              label={tr(lang, 'ユーザー名', 'Username')}
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
            />
            <TextInput
              required
              type="email"
              label={tr(lang, 'メールアドレス', 'Email address')}
              placeholder="email@example.com"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <TextInput
              label={tr(lang, '表示名（任意）', 'Display name (optional)')}
              value={displayName}
              onChange={(e) => setDisplayName(e.currentTarget.value)}
            />
            <PasswordInput
              required
              minLength={8}
              autoComplete="new-password"
              label={tr(lang, 'パスワード', 'Password')}
              placeholder={tr(lang, '8文字以上', 'At least 8 characters')}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
            <Select
              label={tr(lang, '権限', 'Role')}
              value={role}
              allowDeselect={false}
              onChange={(v) => v && setRole(v as 'user' | 'admin')}
              data={[
                { value: 'user', label: 'USER' },
                { value: 'admin', label: 'ADMIN' },
              ]}
            />
          </SimpleGrid>
          <Group justify="flex-end" mt="sm">
            <Button type="submit" loading={creating}>{tr(lang, 'ユーザーを作成', 'Create user')}</Button>
          </Group>
        </form>
      </Paper>

      {usersError && (
        <Alert color="red" title={tr(lang, 'ユーザー一覧を読み込めませんでした', 'Could not load the user list')}>
          <Text size="sm">{usersError}</Text>
          <Button variant="default" mt="xs" onClick={load}>{tr(lang, '再読み込み', 'Retry')}</Button>
        </Alert>
      )}
      <Paper p={0} className="users-table-panel">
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
            {users.length === 0 && usersLoading && (
              <Table.Tr>
                <Table.Td colSpan={5} ta="center" py="md">
                  <Text role="status" size="sm" c="dimmed">
                    {tr(lang, 'ユーザーを読み込んでいます…', 'Loading users…')}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {[currentUser, ...users.filter((u) => u.id !== currentUser.id)].map((u) => {
              const isSelf = currentUser.id === u.id;
              return (
                <Table.Tr key={u.id}>
                  <Table.Td>
                    <Group gap={6}>
                      <Text size="xs" fw={600} style={{ overflowWrap: 'anywhere' }}>
                        {u.display_name}
                      </Text>
                      {isSelf && (
                        <Badge size="xs" color="gray" variant="light">
                          {tr(lang, '自分', 'YOU')}
                        </Badge>
                      )}
                    </Group>
                    <Text size="xs" ff="monospace" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                      @{u.username} {u.external_id ? `· ext:${u.external_id}` : ''}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" ff="monospace" style={{ overflowWrap: 'anywhere' }}>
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
                    {isSelf ? (
                      <Button size="compact-xs" variant="default" leftSection={<Settings size={13} />} onClick={onOpenSettings}>
                        {dict[lang].accountSettings}
                      </Button>
                    ) : (
                      <Group gap={6} justify="flex-end">
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => {
                            const nextRole = u.global_role === 'admin' ? 'user' : 'admin';
                            askConfirm({
                              title: tr(lang, 'ユーザー権限を変更しますか？', 'Change User Role?'),
                              message: tr(
                                lang,
                                `@${u.username} のグローバル権限を「${u.global_role.toUpperCase()}」から「${nextRole.toUpperCase()}」へ変更します。`,
                                `Change @${u.username}'s global role from ${u.global_role.toUpperCase()} to ${nextRole.toUpperCase()}?`
                              ),
                              confirmLabel: tr(lang, '権限を変更する', 'Change Role'),
                              color: 'yellow',
                              onConfirm: async () => {
                                try {
                                  await apiFetch(`/api/v1/admin/users/${u.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ global_role: nextRole }),
                                  });
                                  load();
                                  notify(tr(lang, 'ユーザー権限を更新しました', 'User role updated'));
                                } catch (ex: any) {
                                  notify(ex.message, true);
                                }
                              },
                            });
                          }}
                        >
                          {tr(lang, '権限切替', 'Toggle Role')}
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => {
                            const run = async () => {
                              try {
                                await apiFetch(`/api/v1/admin/users/${u.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ is_active: !u.is_active }),
                                });
                                load();
                                notify(
                                  u.is_active
                                    ? tr(lang, 'ユーザーを停止しました', 'User disabled')
                                    : tr(lang, 'ユーザーを有効化しました', 'User enabled')
                                );
                              } catch (ex: any) {
                                notify(ex.message, true);
                              }
                            };
                            askConfirm({
                              title: u.is_active
                                ? tr(lang, 'ユーザーを停止しますか？', 'Disable User Account?')
                                : tr(lang, 'ユーザーを有効化しますか？', 'Re-enable User Account?'),
                              message: u.is_active
                                ? tr(
                                    lang,
                                    `@${u.username} のアカウントを停止すると、このユーザーはパネルへログインできなくなります。`,
                                    `Disabling @${u.username} will prevent them from signing in to Proxpanel.`
                                  )
                                : tr(
                                    lang,
                                    `停止中のユーザー @${u.username} のログインを再び許可します。`,
                                    `Re-enable @${u.username} and allow them to sign in again?`
                                  ),
                              confirmLabel: u.is_active
                                ? tr(lang, '停止する', 'Disable User')
                                : tr(lang, '有効化する', 'Enable User'),
                              color: u.is_active ? 'yellow' : 'teal',
                              onConfirm: run,
                            });
                          }}
                        >
                          {u.is_active ? tr(lang, '停止', 'Disable') : tr(lang, '有効化', 'Enable')}
                        </Button>
                        <ActionIcon
                          size="sm"
                          color="red"
                          variant="subtle"
                          aria-label={tr(lang, `@${u.username} を削除`, `Delete @${u.username}`)}
                          onClick={() =>
                            askConfirm({
                              title: tr(lang, 'ユーザーを削除しますか？', 'Delete User?'),
                              message: tr(
                                lang,
                                `@${u.username} (${u.email}) を完全に削除します。この操作は取り消せません。`,
                                `Permanently delete user @${u.username} (${u.email})? This action cannot be undone.`
                              ),
                              confirmLabel: tr(lang, '削除する', 'Delete User'),
                              color: 'red',
                              onConfirm: async () => {
                                try {
                                  await apiFetch(`/api/v1/admin/users/${u.id}`, { method: 'DELETE' });
                                  load();
                                  notify(tr(lang, 'ユーザーを削除しました', 'User deleted'));
                                } catch (ex: any) {
                                  notify(ex.message, true);
                                }
                              },
                            })
                          }
                        >
                          <Trash2 size={13} />
                        </ActionIcon>
                      </Group>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Paper>
      {confirmModal}
    </Stack>
  );
}

// --- 2. Unified API Keys & Notifications (Discord + Outbound Webhooks) ---

export function IntegrationsAdminView({
  lang = 'ja',
  proxlane,
  tab,
  onTabChange,
  onOpenProxlaneSettings,
  notify,
}: {
  lang?: Lang;
  proxlane: ProxlaneOverview | null;
  tab: IntegrationTab;
  onTabChange: (tab: IntegrationTab) => void;
  onOpenProxlaneSettings: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const { askConfirm, confirmModal } = useConfirmDialog(lang);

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

      <Tabs value={tab} onChange={(value) => value && onTabChange(value as IntegrationTab)}>
        <Tabs.List aria-label={tr(lang, 'API・通知連携', 'API & Alerts')}>
          <Tabs.Tab value="api" leftSection={<KeyRound size={14} />}>
            {integrationTabLabel('api', lang)}
          </Tabs.Tab>
          <Tabs.Tab value="notifications" leftSection={<Bell size={14} />}>
            {integrationTabLabel('notifications', lang)}
          </Tabs.Tab>
        </Tabs.List>

        {/* Sub-tab 1: API Keys & Tokens */}
        <Tabs.Panel value="api" pt="md">
          <Stack gap="md">
            {/* Compact 1-Row Endpoint Status Link (Actual config lives in Proxlane Settings Modal) */}
            <Paper p="sm">
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Group gap="xs">
                  <Globe size={15} color="var(--mantine-color-teal-5)" />
                  <Text size="xs" fw={600}>
                    {tr(lang, '外部プロビジョニング API エンドポイント:', 'External API Endpoint:')}
                  </Text>
                  {extTunnel?.enabled ? (
                    <>
                      <Code className="mono-num">
                        {extTunnel.public_url
                          ? `${extTunnel.public_url}/api/external/v1`
                          : tr(lang, '割当中...', 'allocating...')}
                      </Code>
                      <TunnelStatusTag status={extTunnel.tunnel_status} lang={lang} />
                      <Badge size="xs" color="gray" variant="outline">
                        {extTunnel.target_surface === 'full_panel'
                          ? tr(lang, 'パネル全体公開中', 'Full Panel Mode')
                          : tr(lang, '外部APIのみ公開', 'API-Only Mode')}
                      </Badge>
                    </>
                  ) : (
                    <Badge size="xs" color="gray" variant="outline">
                      {tr(lang, 'LAN内のみ (127.0.0.1:8081)', 'LAN Only (127.0.0.1:8081)')}
                    </Badge>
                  )}
                </Group>

                <Group gap={6}>
                  {extTunnel?.enabled && extTunnel.public_url && (
                    <CopyButton value={`${extTunnel.public_url}/api/external/v1`}>
                      {({ copied, copy }) => (
                        <Button
                          size="compact-xs"
                          variant="light"
                          leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                          onClick={copy}
                        >
                          {copied
                            ? tr(lang, 'コピー済み', 'Copied')
                            : tr(lang, 'ベースURLコピー', 'Copy Base URL')}
                        </Button>
                      )}
                    </CopyButton>
                  )}
                  <Button size="compact-xs" variant="default" onClick={onOpenProxlaneSettings}>
                    {tr(lang, '公開モード設定', 'Configure Tunnel')}
                  </Button>
                </Group>
              </Group>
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
                              onClick={() =>
                                askConfirm({
                                  title: tr(
                                    lang,
                                    'API キーを失効させますか？',
                                    'Revoke Application API Key?'
                                  ),
                                  message: tr(
                                    lang,
                                    `「${k.name}」(${k.key_prefix}...) を失効させると、このキーを使用している外部システムからの API 呼び出しは即座に拒否されます。`,
                                    `Revoking "${k.name}" (${k.key_prefix}...) will immediately block external API requests using this key.`
                                  ),
                                  confirmLabel: tr(lang, '失効させる', 'Revoke Key'),
                                  color: 'yellow',
                                  onConfirm: async () => {
                                    try {
                                      await apiFetch(`/api/v1/admin/external-keys/${k.id}/revoke`, {
                                        method: 'POST',
                                      });
                                      loadAll();
                                      notify(
                                        tr(lang, 'API キーを失効させました', 'API key revoked')
                                      );
                                    } catch (ex: any) {
                                      notify(ex.message, true);
                                    }
                                  },
                                })
                              }
                            >
                              {tr(lang, '失効', 'Revoke')}
                            </Button>
                          )}
                          <ActionIcon
                            size="sm"
                            color="red"
                            variant="subtle"
                            onClick={() =>
                              askConfirm({
                                title: tr(
                                  lang,
                                  'API キーを削除しますか？',
                                  'Delete Application API Key?'
                                ),
                                message: tr(
                                  lang,
                                  `「${k.name}」(${k.key_prefix}...) を完全に削除します。この操作は取り消せません。`,
                                  `Permanently delete API key "${k.name}" (${k.key_prefix}...)? This action cannot be undone.`
                                ),
                                confirmLabel: tr(lang, '削除する', 'Delete Key'),
                                color: 'red',
                                onConfirm: async () => {
                                  try {
                                    await apiFetch(`/api/v1/admin/external-keys/${k.id}`, {
                                      method: 'DELETE',
                                    });
                                    loadAll();
                                    notify(tr(lang, 'API キーを削除しました', 'API key deleted'));
                                  } catch (ex: any) {
                                    notify(ex.message, true);
                                  }
                                },
                              })
                            }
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
                          onClick={() =>
                            askConfirm({
                              title: tr(
                                lang,
                                'Outbound Webhook を削除しますか？',
                                'Delete Outbound Webhook?'
                              ),
                              message: tr(
                                lang,
                                `「${wh.name}」(${wh.target_url}) へのイベント配信を停止し、登録を削除します。`,
                                `Stop delivering events to "${wh.name}" (${wh.target_url}) and delete this webhook?`
                              ),
                              confirmLabel: tr(lang, '削除する', 'Delete Webhook'),
                              color: 'red',
                              onConfirm: async () => {
                                try {
                                  await apiFetch(`/api/v1/admin/webhooks/${wh.id}`, {
                                    method: 'DELETE',
                                  });
                                  loadAll();
                                  notify(tr(lang, 'Webhook を削除しました', 'Webhook deleted'));
                                } catch (ex: any) {
                                  notify(ex.message, true);
                                }
                              },
                            })
                          }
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
      {confirmModal}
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
  const { askConfirm, confirmModal } = useConfirmDialog(lang);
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
                      onClick={() =>
                        askConfirm({
                          title: tr(
                            lang,
                            'カスタムテンプレートを削除しますか？',
                            'Delete Custom Template?'
                          ),
                          message: tr(
                            lang,
                            `テンプレート「${t.name}」(${t.slug}) を削除します。この操作は取り消せません。`,
                            `Delete custom template "${t.name}" (${t.slug})? This action cannot be undone.`
                          ),
                          confirmLabel: tr(lang, '削除する', 'Delete Template'),
                          color: 'red',
                          onConfirm: async () => {
                            try {
                              await apiFetch(`/api/v1/admin/templates/${t.id}`, {
                                method: 'DELETE',
                              });
                              load();
                              notify(
                                tr(lang, 'テンプレートを削除しました', 'Custom template deleted')
                              );
                            } catch (ex: any) {
                              notify(ex.message, true);
                            }
                          },
                        })
                      }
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
      {confirmModal}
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
