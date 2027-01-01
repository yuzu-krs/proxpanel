import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Checkbox,
  Code,
  CopyButton,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  PasswordInput,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  Switch,
  Table,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  AlertTriangle,
  Check,
  Copy,
  Globe,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Settings,
  Square,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  GameTemplate,
  ProxlaneOverview,
  Server,
  User,
} from '../types';
import { dict, formatBytes, Lang, tr } from '../i18n';
import { useConfirmDialog } from './ConfirmModal';
import { gamePublicationPort, PublicationAddress } from './PublishingView';
import { navigationHref } from '../navigation';

export function StatusIndicator({
  status,
  suspended,
  lang = 'ja',
}: {
  status: string;
  suspended?: boolean;
  lang?: Lang;
}) {
  if (suspended) {
    return (
      <Badge color="yellow" variant="outline">
        {tr(lang, '一時停止中', 'SUSPENDED')}
      </Badge>
    );
  }
  const cfg: Record<string, { color: string; ja: string; en: string }> = {
    running: { color: 'teal', ja: '稼働中', en: 'RUNNING' },
    starting: { color: 'cyan', ja: '起動中', en: 'STARTING' },
    installing: { color: 'blue', ja: '導入中', en: 'INSTALLING' },
    stopping: { color: 'yellow', ja: '停止処理中', en: 'STOPPING' },
    crashed: { color: 'red', ja: '異常終了', en: 'CRASHED' },
    install_failed: { color: 'red', ja: '導入失敗', en: 'FAILED' },
    stopped: { color: 'gray', ja: '停止中', en: 'STOPPED' },
  };
  const item = cfg[status] || cfg.stopped;
  return (
    <Badge color={item.color} variant={status === 'running' ? 'light' : 'outline'}>
      {lang === 'ja' ? item.ja : item.en}
    </Badge>
  );
}

export function TunnelStatusTag({ status, lang = 'ja' }: { status: string; lang?: Lang }) {
  const cfg: Record<string, { color: string; ja: string; en: string }> = {
    connected: { color: 'teal', ja: '接続済み', en: 'CONNECTED' },
    starting: { color: 'cyan', ja: '接続中', en: 'DIALING' },
    reconnecting: { color: 'yellow', ja: '再接続中', en: 'RETRYING' },
    error: { color: 'red', ja: 'エラー', en: 'ERROR' },
    stopped: { color: 'gray', ja: '待機中', en: 'IDLE' },
  };
  const item = cfg[status] || cfg.stopped;
  return (
    <Badge size="xs" color={item.color} variant="outline">
      {lang === 'ja' ? item.ja : item.en}
    </Badge>
  );
}

export function DashboardView({
  lang,
  user,
  proxlane,
  servers,
  onSelectServer,
  onOpenCreate,
  onOpenProxlaneSettings,
  onRefresh,
  notify,
}: {
  lang: Lang;
  user: User;
  proxlane: ProxlaneOverview | null;
  servers: Server[];
  onSelectServer: (id: string) => void;
  onOpenCreate: () => void;
  onOpenProxlaneSettings: () => void;
  onRefresh: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const t = dict[lang];
  const endpointLabel = tr(lang, 'Proxlane 公開アドレス', 'PROXLANE ENDPOINT');
  const memoryLabel = tr(lang, 'メモリ', 'MEMORY');
  const powerLabel = tr(lang, '電源操作', 'POWER');
  const isAdmin = user.global_role === 'admin';
  const [syncing, setSyncing] = useState(false);
  const { askConfirm, confirmModal } = useConfirmDialog(lang);

  const execPower = async (srvId: string, action: string) => {
    try {
      await apiFetch(`/api/v1/servers/${srvId}/power`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onRefresh();
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const quickPower = (e: React.MouseEvent, srv: Server, action: string) => {
    e.stopPropagation();
    if (action === 'stop' && srv.status === 'running') {
      askConfirm({
        title: tr(lang, 'サーバーを停止しますか？', 'Stop Server?'),
        message: tr(
          lang,
          `稼働中のサーバー「${srv.name}」を停止します。現在参加中のプレイヤーは切断されます。`,
          `Stop running server "${srv.name}"? Connected players will be disconnected.`
        ),
        confirmLabel: tr(lang, '停止する', 'Stop Server'),
        color: 'yellow',
        onConfirm: () => execPower(srv.id, 'stop'),
      });
      return;
    }
    if (action === 'restart' && srv.status === 'running') {
      askConfirm({
        title: tr(lang, 'サーバーを再起動しますか？', 'Restart Server?'),
        message: tr(
          lang,
          `稼働中のサーバー「${srv.name}」を再起動します。現在参加中のプレイヤーは一時切断されます。`,
          `Restart running server "${srv.name}"? Connected players will be disconnected.`
        ),
        confirmLabel: tr(lang, '再起動する', 'Restart'),
        color: 'yellow',
        onConfirm: () => execPower(srv.id, 'restart'),
      });
      return;
    }
    execPower(srv.id, action);
  };

  const syncProxlane = async () => {
    setSyncing(true);
    try {
      await apiFetch('/api/v1/admin/proxlane/sync', { method: 'POST' });
      onRefresh();
      notify(tr(lang, 'Proxlane の枠情報を同期しました', 'Synchronized Proxlane quota & endpoints'));
    } catch (ex: any) {
      notify(ex.message, true);
    } finally {
      setSyncing(false);
    }
  };

  const bwPct =
    proxlane && proxlane.bandwidth_limit_bytes > 0
      ? Math.min(100, Math.round((proxlane.bandwidth_used_bytes / proxlane.bandwidth_limit_bytes) * 100))
      : 0;

  const slotPct =
    proxlane && proxlane.max_tunnels > 0
      ? Math.min(100, Math.round((proxlane.used_tunnels_total / proxlane.max_tunnels) * 100))
      : 0;

  const resTotalMax = proxlane
    ? proxlane.max_reserved_http + proxlane.max_reserved_tcp + proxlane.max_reserved_udp
    : 0;
  const resTotalUsed = proxlane
    ? proxlane.assigned_reserved_http + proxlane.assigned_reserved_tcp + proxlane.assigned_reserved_udp
    : 0;
  const resPct = resTotalMax > 0 ? Math.min(100, Math.round((resTotalUsed / resTotalMax) * 100)) : 0;

  return (
    <Stack gap="md">
      {/* Unified Proxlane Telemetry & Settings Strip */}
      {proxlane && (
        <Paper px="md" py="sm">
          {proxlane.configured ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="md">
              <SimpleGrid
                className="dashboard-metrics"
                minColWidth="min(100%, 9rem)"
                autoFlow="auto-fit"
                spacing="md"
                style={{ flex: '1 1 38rem', minWidth: 0 }}
              >
                {/* Col 1: Plan */}
                <Stack gap={6}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600} lh={1.2}>
                    Proxlane {t.plan}
                  </Text>
                  <Group gap={6}>
                    <Text className="mono-num" fw={700} size="sm" tt="uppercase">
                      {proxlane.plan_name}
                    </Text>
                    <Badge
                      size="xs"
                      color={proxlane.udp_allowed ? 'teal' : 'gray'}
                      variant="outline"
                    >
                      {proxlane.udp_allowed ? 'TCP + UDP' : tr(lang, 'TCPのみ', 'TCP ONLY')}
                    </Badge>
                    {proxlane.sync_status === 'degraded' && (
                      <Badge size="xs" color="yellow" variant="outline">
                        {tr(lang, 'キャッシュ', 'CACHED')}
                      </Badge>
                    )}
                  </Group>
                  <Progress value={100} size={4} mt="auto" color="teal" />
                </Stack>

                {/* Col 2: Tunnel Usage */}
                <Stack gap={6}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600} lh={1.2}>
                    {t.tunnelUsage}
                  </Text>
                  <Group gap={6} align="baseline">
                    <Text className="mono-num" size="sm" fw={700} style={{ whiteSpace: 'nowrap' }}>
                      {proxlane.used_tunnels_total} / {proxlane.max_tunnels}
                    </Text>
                    <Text className="mono-num" size="xs" c="dimmed">
                      {t.availableSlots} {proxlane.available_tunnels}
                    </Text>
                    {proxlane.external_active_tunnels > 0 && (
                      <Text className="mono-num" size="xs" c="dimmed">
                        {tr(lang, '外部', 'External')} {proxlane.external_active_tunnels}
                      </Text>
                    )}
                  </Group>
                  <Progress
                    value={slotPct}
                    size={4}
                    mt="auto"
                    color={proxlane.available_tunnels === 0 ? 'yellow' : 'teal'}
                  />
                </Stack>

                {/* Col 3: Reserved Slots */}
                <Stack gap={6}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600} lh={1.2}>
                    {t.reservedSlots}
                  </Text>
                  <Group gap="xs">
                    {[
                      ['HTTP', proxlane.assigned_reserved_http, proxlane.max_reserved_http],
                      ['TCP', proxlane.assigned_reserved_tcp, proxlane.max_reserved_tcp],
                      ['UDP', proxlane.assigned_reserved_udp, proxlane.max_reserved_udp],
                    ].map(([protocol, used, limit]) => (
                      <Text key={protocol} className="mono-num" fw={700} size="xs" style={{ whiteSpace: 'nowrap' }}>
                        {protocol} {used}/{limit}
                      </Text>
                    ))}
                  </Group>
                  <Progress value={resPct} size={4} mt="auto" color="teal" />
                </Stack>

                {/* Col 4: Monthly Bandwidth */}
                <Stack gap={6}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600} lh={1.2}>
                    {t.bandwidth}
                  </Text>
                  <Group gap={6}>
                    <Text className="mono-num" size="sm" fw={700} style={{ whiteSpace: 'nowrap' }}>
                      {formatBytes(proxlane.bandwidth_used_bytes)}
                    </Text>
                    <Text className="mono-num" size="sm" fw={700} style={{ whiteSpace: 'nowrap' }}>
                      / {formatBytes(proxlane.bandwidth_limit_bytes)}
                    </Text>
                  </Group>
                  <Progress
                    value={bwPct}
                    size={4}
                    mt="auto"
                    color={bwPct >= 80 ? 'yellow' : 'teal'}
                  />
                </Stack>
              </SimpleGrid>

              {isAdmin && (
                <Group gap={6} justify="flex-end" ml="auto">
                  {proxlane.external_api_tunnel?.enabled && (
                    <Group gap={4} wrap="nowrap" visibleFrom="lg">
                      <Badge
                        size="sm"
                        h={30}
                        color={
                          proxlane.external_api_tunnel.target_surface === 'full_panel'
                            ? 'cyan'
                            : 'teal'
                        }
                        variant="light"
                        styles={{ root: { display: 'flex', alignItems: 'center' } }}
                      >
                        {proxlane.external_api_tunnel.target_surface === 'full_panel'
                          ? tr(lang, 'パネル公開中', 'PANEL PUBLIC')
                          : tr(lang, 'API公開中', 'API PUBLIC')}
                      </Badge>
                      {proxlane.external_api_tunnel.public_url && (
                        <CopyButton
                          value={
                            proxlane.external_api_tunnel.target_surface === 'full_panel'
                              ? proxlane.external_api_tunnel.public_url
                              : `${proxlane.external_api_tunnel.public_url}/api/external/v1`
                          }
                        >
                          {({ copied, copy }) => (
                            <Tooltip
                              label={
                                copied
                                  ? t.copied
                                  : proxlane.external_api_tunnel?.target_surface === 'full_panel'
                                    ? tr(lang, 'パネル公開URLをコピー', 'Copy Panel URL')
                                    : tr(lang, '外部API URLをコピー', 'Copy API URL')
                              }
                            >
                              <ActionIcon variant="default" size={30} onClick={copy}>
                                {copied ? <Check size={13} /> : <Copy size={13} />}
                              </ActionIcon>
                            </Tooltip>
                          )}
                        </CopyButton>
                      )}
                    </Group>
                  )}
                  <Tooltip label={tr(lang, '枠・予約ポートを同期', 'Sync Quota & Endpoints')}>
                    <ActionIcon
                      variant="default"
                      size={30}
                      loading={syncing}
                      onClick={syncProxlane}
                    >
                      <RefreshCw size={13} />
                    </ActionIcon>
                  </Tooltip>
                  <Button
                    component="a"
                    size="xs"
                    h={30}
                    variant="default"
                    leftSection={<Settings size={13} />}
                    href={navigationHref({ page: 'publishing', tab: 'games' })}
                  >
                    {t.publishing}
                  </Button>
                </Group>
              )}
            </Group>
          ) : (
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Group gap="xs">
                <Badge color="gray" variant="outline">
                  {t.unconfigured}
                </Badge>
                <Text size="xs" c="dimmed">
                  {tr(
                    lang,
                    '外部公開を行うには Proxlane Automation Token を設定してください。',
                    'Configure a Proxlane Automation Token to publish game servers externally.'
                  )}
                </Text>
              </Group>
              {isAdmin && (
                <Button
                  size="compact-xs"
                  leftSection={<Settings size={12} />}
                  onClick={onOpenProxlaneSettings}
                >
                  {tr(lang, 'Proxlane トークンを設定', 'Configure Proxlane Token')}
                </Button>
              )}
            </Group>
          )}
        </Paper>
      )}

      {proxlane?.configured &&
        (proxlane.account_status === 'suspended' || proxlane.sync_status === 'auth_error') && (
          <Alert color="red" variant="light" icon={<AlertTriangle size={16} />} py="xs">
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Text size="xs">
                {proxlane.account_status === 'suspended'
                  ? tr(
                      lang,
                      'Proxlane アカウントが停止中 (ACCOUNT_SUSPENDED) です。契約状態を確認してください。',
                      'Your Proxlane account is suspended (ACCOUNT_SUSPENDED). Check your subscription.'
                    )
                  : tr(
                      lang,
                      'Proxlane Automation Token が無効または失効しています。新しいトークンを再登録してください。',
                      'Proxlane Automation Token is invalid or revoked. Please update your token.'
                    )}
              </Text>
              {isAdmin && (
                <Button
                  size="compact-xs"
                  color="red"
                  variant="outline"
                  onClick={onOpenProxlaneSettings}
                >
                  {tr(lang, 'トークンを再設定', 'Update Token')}
                </Button>
              )}
            </Group>
          </Alert>
        )}

      {proxlane?.configured && bwPct >= 80 && (
        <Alert color="yellow" variant="light" icon={<AlertTriangle size={16} />} py="xs">
          <Text size="xs">
            {tr(
              lang,
              `Proxlane 月間転送量の ${bwPct}% を消費しています。上限到達時は新規トンネル通信が制限されます。`,
              `${bwPct}% of your monthly Proxlane bandwidth has been used. Tunnel traffic will pause at 100%.`
            )}
          </Text>
        </Alert>
      )}

      {/* Section Header */}
      <Group justify="space-between">
        <Group gap="xs">
          <Text fw={700} size="md">
            {t.dashboard}
          </Text>
          <Badge color="gray" variant="outline" className="mono-num">
            {servers.length}
          </Badge>
        </Group>

        {isAdmin && (
          <Button leftSection={<Plus size={14} />} onClick={onOpenCreate}>
            {t.newServer}
          </Button>
        )}
      </Group>

      {/* Dense Operator Server Table */}
      {servers.length === 0 ? (
        <Paper p="xl" ta="center">
          <Text size="xs" c="dimmed" mb="sm">
            {tr(
              lang,
              '登録されているゲームサーバーがありません。',
              'No game servers have been created yet.'
            )}
          </Text>
          {isAdmin && (
            <Button leftSection={<Plus size={14} />} onClick={onOpenCreate}>
              {t.newServer}
            </Button>
          )}
        </Paper>
      ) : (
        <Paper p={0} className="dashboard-server-list">
          <Table role="table" className="dashboard-server-table">
            <Table.Thead role="rowgroup">
              <Table.Tr role="row">
                <Table.Th scope="col" role="columnheader">{tr(lang, 'サーバー', 'INSTANCE')}</Table.Th>
                <Table.Th scope="col" role="columnheader">{tr(lang, '状態', 'STATE')}</Table.Th>
                <Table.Th scope="col" role="columnheader">{endpointLabel}</Table.Th>
                <Table.Th scope="col" role="columnheader" w="14%">CPU</Table.Th>
                <Table.Th scope="col" role="columnheader" w="15%">{memoryLabel}</Table.Th>
                <Table.Th scope="col" role="columnheader" ta="right" w="1%" style={{ whiteSpace: 'nowrap' }}>
                  {powerLabel}
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody role="rowgroup">
              {servers.map((srv) => {
                const p = gamePublicationPort(srv.ports);
                const cpu = srv.status === 'running' ? srv.stats?.cpu_percent || 0 : 0;
                const cpuBar = Math.min(100, (cpu / Math.max(100, srv.cpu_limit_percent)) * 100);
                const memBytes = srv.status === 'running' ? srv.stats?.memory_bytes || 0 : 0;
                const memLimitBytes = srv.memory_limit_mb * 1024 * 1024;
                const memBar =
                  memLimitBytes > 0 ? Math.min(100, (memBytes / memLimitBytes) * 100) : 0;

                return (
                  <Table.Tr
                    role="row"
                    key={srv.id}
                    onClick={() => onSelectServer(srv.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <Table.Td role="cell">
                      <UnstyledButton
                        type="button"
                        w="100%"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectServer(srv.id);
                        }}
                      >
                        <Text component="span" display="block" fw={600} size="sm" style={{ overflowWrap: 'anywhere' }}>
                          {srv.name}
                        </Text>
                      </UnstyledButton>
                      <Text size="xs" c="dimmed" className="mono-num" style={{ overflowWrap: 'anywhere' }}>
                        {srv.template_slug}
                      </Text>
                    </Table.Td>

                    <Table.Td role="cell" className="dashboard-server-status">
                      <StatusIndicator
                        status={srv.status}
                        suspended={srv.is_suspended}
                        lang={lang}
                      />
                    </Table.Td>

                    <Table.Td role="cell" className="dashboard-server-endpoint" onClick={(e) => e.stopPropagation()}>
                      <Text className="dashboard-server-field-label" aria-hidden="true" size="xs" c="dimmed" mb={4}>
                        {endpointLabel}
                      </Text>
                      <Group gap={6}>
                        <PublicationAddress lang={lang} enabled={p?.tunnel_enabled ?? false} status={p?.tunnel_status} address={p?.public_address} />
                        <Button size="compact-xs" variant="subtle" component="a"
                          href={navigationHref({ page: 'server-detail', serverId: srv.id, tab: 'publishing' })}>
                          {t.publishing}
                        </Button>
                      </Group>
                    </Table.Td>

                    <Table.Td role="cell">
                      <Text className="dashboard-server-field-label" aria-hidden="true" size="xs" c="dimmed" mb={4}>
                        CPU
                      </Text>
                      <Text size="xs" className="mono-num dashboard-server-resource-value" mb={3}>
                        {cpu.toFixed(1)}% / {srv.cpu_limit_percent}%
                      </Text>
                      <Progress value={cpuBar} size={4} color="teal" />
                    </Table.Td>

                    <Table.Td role="cell">
                      <Text className="dashboard-server-field-label" aria-hidden="true" size="xs" c="dimmed" mb={4}>
                        {memoryLabel}
                      </Text>
                      <Text size="xs" className="mono-num dashboard-server-resource-value" mb={3}>
                        {formatBytes(memBytes)} / {srv.memory_limit_mb}M
                      </Text>
                      <Progress value={memBar} size={4} color="teal" />
                    </Table.Td>

                    <Table.Td role="cell" className="dashboard-server-power" ta="right" onClick={(e) => e.stopPropagation()}>
                      <Text className="dashboard-server-field-label" aria-hidden="true" size="xs" c="dimmed">
                        {powerLabel}
                      </Text>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        <Tooltip label={t.start}>
                          <ActionIcon
                            aria-label={t.start}
                            size="sm"
                            color="teal"
                            variant="light"
                            disabled={
                              srv.is_suspended ||
                              srv.status === 'running' ||
                              srv.status === 'starting'
                            }
                            onClick={(e) => quickPower(e, srv, 'start')}
                          >
                            <Play size={13} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label={t.restart}>
                          <ActionIcon
                            aria-label={t.restart}
                            size="sm"
                            variant="default"
                            disabled={srv.is_suspended || srv.status === 'stopped'}
                            onClick={(e) => quickPower(e, srv, 'restart')}
                          >
                            <RotateCw size={13} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label={t.stop}>
                          <ActionIcon
                            aria-label={t.stop}
                            size="sm"
                            color="red"
                            variant="light"
                            disabled={srv.status === 'stopped'}
                            onClick={(e) => quickPower(e, srv, 'stop')}
                          >
                            <Square size={13} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Paper>
      )}
      {confirmModal}
    </Stack>
  );
}

export function ProxlaneSettingsModal({
  lang,
  proxlane,
  onClose,
  onRefresh,
  notify,
}: {
  lang: Lang;
  proxlane: ProxlaneOverview | null;
  onClose: () => void;
  onRefresh: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [tokenInput, setTokenInput] = useState('');
  const [resProto, setResProto] = useState<'http' | 'tcp' | 'udp'>('tcp');
  const [resSub, setResSub] = useState('');
  const [saving, setSaving] = useState(false);
  const { askConfirm, confirmModal } = useConfirmDialog(lang);

  const execSaveToken = async () => {
    setSaving(true);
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
      setSaving(false);
    }
  };

  const saveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    if (proxlane?.configured) {
      askConfirm({
        title: tr(
          lang,
          'Automation Token を上書き更新しますか？',
          'Replace Proxlane Automation Token?'
        ),
        message: tr(
          lang,
          '現在登録されている Proxlane Automation Token を新しいトークンへ差し替えます。別アカウントのトークンに変更した場合、稼働中のトンネル設定に影響する場合があります。',
          'Replace the existing Proxlane Automation Token? Switching accounts may affect currently active tunnels and reserved endpoints.'
        ),
        confirmLabel: tr(lang, '上書き更新する', 'Replace Token'),
        color: 'yellow',
        onConfirm: execSaveToken,
      });
      return;
    }
    await execSaveToken();
  };

  return (
    <Modal
      opened
      onClose={onClose}
      title={tr(lang, 'Proxlane 設定・予約エンドポイント管理', 'Proxlane Settings & Reserved Endpoints')}
      size="xl"
    >
      <Stack gap="md">
        <Anchor href={navigationHref({ page: 'publishing', tab: 'games' })} onClick={onClose} size="sm">
          {tr(lang, 'パネル・API・ゲームサーバーの公開設定へ', 'Open panel, API and game server publishing settings')}
        </Anchor>
        {/* 1. Automation Token */}
        <Paper p="sm">
          <Group justify="space-between" mb="xs" wrap="wrap">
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
              <Button
                size="compact-xs"
                color="red"
                variant="outline"
                onClick={() =>
                  askConfirm({
                    title: tr(lang, 'Proxlane 連携を解除しますか？', 'Unlink Proxlane Account?'),
                    message: tr(
                      lang,
                      '登録済みの Automation Token を削除し、稼働中の Proxlane トンネルを停止します。',
                      'Remove the registered Automation Token and stop active Proxlane tunnels?'
                    ),
                    confirmLabel: tr(lang, '連携を解除する', 'Unlink Token'),
                    color: 'red',
                    onConfirm: async () => {
                      await apiFetch('/api/v1/admin/proxlane/token', { method: 'DELETE' });
                      onRefresh();
                      notify(tr(lang, '連携を解除しました', 'Unlinked Proxlane token'));
                    },
                  })
                }
              >
                {tr(lang, '連携解除', 'Unlink')}
              </Button>
            )}
          </Group>

          <form onSubmit={saveToken}>
            <Group gap="xs">
              <PasswordInput
                style={{ flex: 1 }}
                placeholder={
                  proxlane?.configured
                    ? tr(lang, '新しい PROXLANE_AGENT_TOKEN で上書き', 'Replace PROXLANE_AGENT_TOKEN')
                    : 'PROXLANE_AGENT_TOKEN'
                }
                value={tokenInput}
                onChange={(e) => setTokenInput(e.currentTarget.value)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <Button type="submit" loading={saving}>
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

        {/* 3. Reserved Endpoints (Unique non-duplicated config) */}
        {proxlane?.configured && (
          <Paper p="sm">
            <Group justify="space-between" mb="xs" wrap="wrap" gap="xs">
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
                      '固定ポートの予約・解除は Proxlane 側で行い、「同期」でパネルに反映します。',
                      'Manage reserved ports on Proxlane, then click Sync to update.'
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
                      notify(tr(lang, '固定枠を予約しました (Mock)', 'Reserved mock endpoint'));
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  <Group gap={6}>
                    <Select
                      w={90}
                      size="xs"
                      value={resProto}
                      onChange={(v) => v && setResProto(v as 'http' | 'tcp' | 'udp')}
                      data={[
                        { value: 'http', label: 'HTTP' },
                        { value: 'tcp', label: 'TCP' },
                        { value: 'udp', label: 'UDP' },
                      ]}
                    />
                    <TextInput
                      size="xs"
                      placeholder="subdomain"
                      disabled={resProto === 'udp'}
                      value={resProto === 'udp' ? '' : resSub}
                      onChange={(e) => setResSub(e.currentTarget.value)}
                      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                    />
                    <Button size="xs" type="submit" leftSection={<Plus size={12} />}>
                      {tr(lang, 'Mock 予約', 'Reserve')}
                    </Button>
                  </Group>
                </form>
              ) : (
                <Group gap={6}>
                  <Button
                    size="xs"
                    component="a"
                    href="https://proxlane.com/app/endpoints"
                    target="_blank"
                    rel="noreferrer"
                    variant="default"
                    leftSection={<Globe size={13} />}
                  >
                    {tr(lang, 'Proxlane で固定枠を管理', 'Open Proxlane Endpoints')}
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<RefreshCw size={13} />}
                    onClick={async () => {
                      await apiFetch('/api/v1/admin/proxlane/sync', { method: 'POST' });
                      onRefresh();
                      notify(
                        tr(lang, '予約エンドポイントを同期しました', 'Synchronized endpoints')
                      );
                    }}
                  >
                    {tr(lang, '同期', 'Sync')}
                  </Button>
                </Group>
              )}
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={90}>{tr(lang, '種別', 'PROTOCOL')}</Table.Th>
                  <Table.Th>{tr(lang, 'エンドポイント', 'PUBLIC ENDPOINT')}</Table.Th>
                  <Table.Th>{tr(lang, '割当先', 'ASSIGNED TO')}</Table.Th>
                  {proxlane.mock_mode && (
                    <Table.Th ta="right" w={70}>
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
                        <Code className="mono-num">
                          {ep.protocol === 'http'
                            ? `https://${ep.public_host}`
                            : `${ep.public_host}:${ep.remote_port}`}
                        </Code>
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
                              onClick={() =>
                                askConfirm({
                                  title: tr(
                                    lang,
                                    '固定エンドポイントを解放しますか？',
                                    'Release Reserved Endpoint?'
                                  ),
                                  message: tr(
                                    lang,
                                    `エンドポイント「${ep.public_host}」の予約を解放しますか？`,
                                    `Release reserved endpoint "${ep.public_host}"?`
                                  ),
                                  confirmLabel: tr(lang, '解放する', 'Release'),
                                  color: 'red',
                                  onConfirm: async () => {
                                    await apiFetch(`/api/v1/admin/proxlane/endpoints/${ep.id}`, {
                                      method: 'DELETE',
                                    });
                                    onRefresh();
                                  },
                                })
                              }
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
        )}

        <Divider />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {tr(lang, '閉じる', 'Close')}
          </Button>
        </Group>
      </Stack>
      {confirmModal}
    </Modal>
  );
}

export function CreateServerModal({
  lang,
  proxlane,
  runtimeName,
  onClose,
  onCreated,
}: {
  lang: Lang;
  proxlane: ProxlaneOverview | null;
  runtimeName: string;
  onClose: () => void;
  onCreated: (srv: Server) => void;
}) {
  const [step, setStep] = useState(0);
  const [templates, setTemplates] = useState<GameTemplate[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [selectedSlug, setSelectedSlug] = useState('minecraft-java-paper');
  const [name, setName] = useState('mc-paper-01');
  const [ownerId, setOwnerId] = useState('');
  const [memoryMB, setMemoryMB] = useState<number>(4096);
  const [cpuPercent, setCpuPercent] = useState<number>(200);
  const [diskMB, setDiskMB] = useState<number>(10240);
  const [autoStart, setAutoStart] = useState(true);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [assignMode, setAssignMode] = useState<'dynamic' | 'reserved'>('dynamic');
  const [reservedEpId, setReservedEpId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    apiFetch<{ data: GameTemplate[] }>('/api/v1/templates').then((res) => {
      setTemplates(res.data);
      const paper = res.data.find((x) => x.slug === 'minecraft-java-paper') || res.data[0];
      if (paper) {
        setSelectedSlug(paper.slug);
        const initVars: Record<string, string> = {};
        paper.spec?.variables.forEach((v) => {
          initVars[v.key] = v.default;
        });
        setVars(initVars);
      }
    });
    apiFetch<{ data: User[] }>('/api/v1/admin/users')
      .then((res) => {
        setUsers(res.data);
        if (res.data[0]) setOwnerId(res.data[0].id);
      })
      .catch(() => {});
  }, []);

  const currentTmpl = templates.find((t) => t.slug === selectedSlug);
  const primaryPort = currentTmpl?.spec?.ports.find((p) => p.primary);
  const primaryProto = primaryPort?.protocol || 'tcp';
  const canPublish = Boolean(proxlane?.configured && (primaryProto !== 'udp' || proxlane.udp_allowed));
  const dockerOnly = currentTmpl?.spec?.runtime?.docker_only;
  const runtimeUnavailable = dockerOnly && runtimeName !== 'docker-engine' && runtimeName !== 'mock-container-runtime';
  const bedrockEulaRequired = selectedSlug === 'minecraft-bedrock' && vars.EULA !== 'true';
  const freeReserved = (proxlane?.reserved_endpoints || []).filter(
    (ep) => ep.protocol === primaryProto && !ep.assigned_server_id
  );
  let publishError = '';
  if (tunnelEnabled) {
    if (!canPublish) {
      publishError = tr(lang, 'このサーバーは現在の設定では外部公開できません。「外部公開しない」を選んでください。', 'Publishing is unavailable with the current settings. Select “Do not publish”.');
    } else if (assignMode === 'reserved' && freeReserved.length === 0) {
      publishError = tr(lang, 'このプロトコルで使える固定ポートがありません。動的ポートを選んでください。', 'No fixed ports are available for this protocol. Choose a dynamic port.');
    } else if (assignMode === 'reserved' && reservedEpId && !freeReserved.some((ep) => ep.id === reservedEpId)) {
      publishError = tr(lang, '選んだ固定ポートが利用できなくなりました。選び直してください。', 'The selected fixed port is no longer available. Choose another port.');
    }
  }

  const onSelectTemplate = (slug: string | null) => {
    if (!slug) return;
    const previousDefault = selectedSlug === 'minecraft-java-paper' ? 'mc-paper-01' : `${selectedSlug}-01`;
    if (name === previousDefault) setName(slug === 'minecraft-java-paper' ? 'mc-paper-01' : `${slug}-01`);
    setSelectedSlug(slug);
    setTunnelEnabled(false);
    setAssignMode('dynamic');
    setReservedEpId('');
    const found = templates.find((x) => x.slug === slug);
    if (found?.spec) {
      const next: Record<string, string> = {};
      found.spec.variables.forEach((v) => {
        next[v.key] = v.default;
      });
      setVars(next);
    }
  };

  const submitCreate = async () => {
    if (runtimeUnavailable || bedrockEulaRequired || publishError) return;
    setErr('');
    setLoading(true);
    try {
      const srv = await apiFetch<Server>('/api/v1/servers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          owner_user_id: ownerId,
          template_slug: selectedSlug,
          node_id: 'auto',
          cpu_limit_percent: cpuPercent,
          memory_limit_mb: memoryMB,
          disk_limit_mb: diskMB,
          auto_start: autoStart,
          variables: vars,
          tunnel_enabled: tunnelEnabled,
          assignment_mode: tunnelEnabled ? assignMode : 'dynamic',
          reserved_endpoint_id: tunnelEnabled && assignMode === 'reserved' && reservedEpId ? reservedEpId : undefined,
          start_on_completion: true,
        }),
      });
      onCreated(srv);
    } catch (ex: any) {
      setErr(ex.message || tr(lang, 'サーバー作成に失敗しました', 'Failed to create server'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      opened
      onClose={onClose}
      title={tr(lang, '新規ゲームサーバー作成', 'Create Game Server')}
      size="lg"
    >
      {err && (
        <Alert color="red" variant="light" mb="sm" py="xs">
          <Text size="xs">{err}</Text>
        </Alert>
      )}
      {step > 0 && publishError && (
        <Alert color="orange" variant="light" mb="sm" py="xs">
          <Text size="xs">{publishError}</Text>
        </Alert>
      )}

      <Stepper active={step} onStepClick={setStep} size="xs" mb="md">
        <Stepper.Step
          label={tr(lang, 'テンプレート', 'Template')}
          description={tr(lang, 'ゲーム種別・所有者', 'Game & Owner')}
        >
          <Stack gap="sm" mt="xs">
            <Select
              label={tr(lang, 'ゲームテンプレート', 'Game Template')}
              data={templates.map((t) => ({ value: t.slug, label: `${t.name} (${t.slug})` }))}
              value={selectedSlug}
              onChange={onSelectTemplate}
            />
            {dockerOnly && (
              <Text size="xs" c={runtimeUnavailable ? 'orange' : 'dimmed'}>
                {tr(lang, 'Linux の Docker ノードが必要です。', 'Requires a Linux Docker node.')}
                {primaryPort && ` ${primaryPort.protocol.toUpperCase()} ${primaryPort.container_port}`}
              </Text>
            )}
            <TextInput
              label={tr(lang, 'サーバー名', 'Server Name')}
              required
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            {users.length > 0 && (
              <Select
                label={tr(lang, 'オーナーユーザー', 'Owner User')}
                data={users.map((u) => ({
                  value: u.id,
                  label: `${u.display_name} (@${u.username} / ${u.email})`,
                }))}
                value={ownerId}
                onChange={(v) => v && setOwnerId(v)}
              />
            )}
          </Stack>
        </Stepper.Step>

        <Stepper.Step
          label={tr(lang, 'リソース・公開', 'Resources & Tunnel')}
          description={tr(lang, 'CPU/RAM・Proxlane', 'CPU/RAM & Proxlane')}
        >
          <Stack gap="sm" mt="xs">
            <SimpleGrid cols={3} spacing="sm">
              <NumberInput
                label={tr(lang, 'メモリ上限 (MB)', 'MEMORY (MB)')}
                min={512}
                step={512}
                value={memoryMB}
                onChange={(v) => setMemoryMB(Number(v) || 2048)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <NumberInput
                label={tr(lang, 'CPU 上限 (% / 100=1コア)', 'CPU (% / 100=1 Core)')}
                min={50}
                step={50}
                value={cpuPercent}
                onChange={(v) => setCpuPercent(Number(v) || 100)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <NumberInput
                label={tr(lang, 'ディスク上限 (MB)', 'DISK (MB)')}
                min={1024}
                step={1024}
                value={diskMB}
                onChange={(v) => setDiskMB(Number(v) || 10240)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
            </SimpleGrid>

            <Switch
              label={dict[lang].autoStartServer}
              checked={autoStart}
              onChange={(e) => setAutoStart(e.currentTarget.checked)}
            />

            <Paper p="sm">
              <Stack gap="xs">
                <Text size="sm" fw={600}>{tr(lang, '外部公開', 'Internet access')}</Text>
                <SegmentedControl
                  aria-label={tr(lang, '新規サーバーの外部公開', 'Internet access for the new server')}
                  fullWidth
                  value={tunnelEnabled ? 'public' : 'local'}
                  onChange={(value) => setTunnelEnabled(value === 'public')}
                  data={[
                    { value: 'local', label: tr(lang, '外部公開しない', 'Do not publish') },
                    { value: 'public', label: tr(lang, '外部公開する', 'Publish'), disabled: !canPublish },
                  ]}
                />
                {tunnelEnabled && (
                  <Text size="xs" c="dimmed">
                    {tr(lang, '外部から接続できるアドレスを作ります。接続先は作成後に「公開設定」で確認できます。', 'A public address will be created. Find it under Publishing after creating the server.')}
                  </Text>
                )}
                {!tunnelEnabled && <Text size="xs" c="dimmed">
                  {canPublish
                    ? tr(lang, '作成後に「公開設定」から外部公開できます。', 'You can publish later under Publishing.')
                    : proxlane?.configured
                      ? tr(lang, '現在の Proxlane プランでは UDP を公開できません。', 'The current Proxlane plan does not support UDP publishing.')
                      : tr(lang, '外部公開には Proxlane の連携が必要です。', 'Link a Proxlane account to publish externally.')}
                </Text>}
                {tunnelEnabled && <details className="publication-advanced">
                  <summary>{tr(lang, '固定アドレス', 'Fixed address')}</summary>
                  <Stack gap="xs" mt="xs">
                  {primaryPort && (
                    <Group gap="xs">
                      <Text size="xs" fw={600}>{tr(lang, 'ゲーム側のポート', 'Game port')}</Text>
                      <Code>{primaryPort.protocol.toUpperCase()} {primaryPort.container_port}</Code>
                    </Group>
                  )}
                  <SegmentedControl
                    size="xs"
                    fullWidth
                    value={assignMode}
                    onChange={(v) => setAssignMode(v as 'dynamic' | 'reserved')}
                    data={[
                      {
                        value: 'dynamic',
                        label: tr(lang, '動的ポート', 'Dynamic Public Port'),
                      },
                      {
                        value: 'reserved',
                        label: freeReserved.length
                          ? tr(lang, '予約済みの固定ポート', 'Reserved Fixed Port')
                          : tr(lang, '固定ポート（空きなし）', 'Fixed Port (Unavailable)'),
                        disabled: freeReserved.length === 0,
                      },
                    ]}
                  />
                  {assignMode === 'dynamic' ? (
                    <Text size="xs" c="dimmed">
                      {tr(lang, '公開ポートは自動で割り当てられます。接続先はサーバー詳細に表示されます。', 'The public port is assigned automatically. Find the connection address on the server details page.')}
                    </Text>
                  ) : (
                    <Select
                      label={tr(lang, '使用する固定エンドポイント', 'Reserved Endpoint')}
                      placeholder={tr(
                        lang,
                        `空き枠から自動選択 (${freeReserved.length} 枠利用可)`,
                        `Auto-select from free endpoints (${freeReserved.length} available)`
                      )}
                      clearable
                      value={reservedEpId}
                      onChange={(v) => setReservedEpId(v || '')}
                      data={freeReserved.map((ep) => ({
                        value: ep.id,
                        label: `${ep.public_host}:${ep.remote_port} (${ep.protocol.toUpperCase()})`,
                      }))}
                    />
                  )}
                  </Stack>
                </details>}
              </Stack>
            </Paper>
          </Stack>
        </Stepper.Step>

        <Stepper.Step
          label={tr(lang, '起動変数', 'Variables')}
          description={tr(lang, 'バージョン・EULA', 'Version & EULA')}
        >
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt="xs">
            {(currentTmpl?.spec?.variables || [])
              .filter((v) => v.user_viewable)
              .map((v) =>
                selectedSlug === 'minecraft-bedrock' && v.key === 'EULA' ? (
                  <Checkbox
                    key={v.key}
                    checked={vars[v.key] === 'true'}
                    onChange={(event) =>
                      setVars({ ...vars, [v.key]: String(event.currentTarget.checked) })
                    }
                    label={tr(lang, 'Minecraft EULA に同意する', 'I accept the Minecraft EULA')}
                    description={
                      <Anchor size="xs" href="https://www.minecraft.net/eula" target="_blank" rel="noreferrer">
                        {tr(lang, 'Minecraft EULA を読む', 'Read the Minecraft EULA')}
                      </Anchor>
                    }
                  />
                ) : v.type === 'boolean' || v.type === 'enum' ? (
                  <Select
                    key={v.key}
                    label={lang === 'ja' ? `${v.name} (${v.key})` : v.key}
                    value={vars[v.key] ?? v.default}
                    onChange={(val) => val && setVars({ ...vars, [v.key]: val })}
                    disabled={!v.user_editable}
                    data={v.type === 'boolean' ? ['true', 'false'] : (v.options || [])}
                  />
                ) : (
                  <TextInput
                    key={v.key}
                    label={lang === 'ja' ? `${v.name} (${v.key})` : v.key}
                    disabled={!v.user_editable}
                    value={vars[v.key] ?? v.default}
                    onChange={(e) => setVars({ ...vars, [v.key]: e.currentTarget.value })}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                  />
                )
              )}
          </SimpleGrid>
        </Stepper.Step>
      </Stepper>

      <Group justify="space-between" mt="md">
        <Button variant="default" onClick={step === 0 ? onClose : () => setStep(step - 1)}>
          {step === 0 ? tr(lang, 'キャンセル', 'Cancel') : tr(lang, '戻る', 'Back')}
        </Button>
        {step < 2 ? (
          <Button disabled={runtimeUnavailable || (step === 1 && Boolean(publishError))} onClick={() => setStep(step + 1)}>
            {tr(lang, '次へ', 'Next')}
          </Button>
        ) : (
          <Button disabled={runtimeUnavailable || bedrockEulaRequired || Boolean(publishError)} loading={loading} onClick={submitCreate}>
            {tr(lang, 'プロビジョニング開始', 'Start Provisioning')}
          </Button>
        )}
      </Group>
    </Modal>
  );
}
