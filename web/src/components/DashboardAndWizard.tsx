import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  CopyButton,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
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
  ChevronDown,
  ChevronRight,
  Copy,
  Play,
  Plus,
  RotateCw,
  Square,
} from 'lucide-react';
import { apiFetch } from '../api';
import { GameTemplate, ProxlaneOverview, Server, User } from '../types';
import { dict, formatBytes, Lang } from '../i18n';

export function StatusIndicator({ status, suspended }: { status: string; suspended?: boolean }) {
  if (suspended) {
    return (
      <Badge color="yellow" variant="outline">
        一時停止中
      </Badge>
    );
  }
  const cfg: Record<string, { color: string; label: string }> = {
    running: { color: 'teal', label: '稼働中' },
    starting: { color: 'cyan', label: '起動中...' },
    installing: { color: 'blue', label: '準備中...' },
    stopping: { color: 'yellow', label: '停止処理中' },
    crashed: { color: 'red', label: 'エラー停止' },
    install_failed: { color: 'red', label: '導入失敗' },
    stopped: { color: 'gray', label: '停止中' },
  };
  const item = cfg[status] || cfg.stopped;
  return (
    <Badge color={item.color} variant={status === 'running' ? 'light' : 'outline'}>
      {item.label}
    </Badge>
  );
}

export function TunnelStatusTag({ status }: { status: string }) {
  const cfg: Record<string, { color: string; label: string }> = {
    connected: { color: 'teal', label: '公開中' },
    starting: { color: 'cyan', label: '接続準備中' },
    reconnecting: { color: 'yellow', label: '再接続中' },
    error: { color: 'red', label: '公開エラー' },
    stopped: { color: 'gray', label: '非公開' },
  };
  const item = cfg[status] || cfg.stopped;
  return (
    <Badge size="xs" color={item.color} variant="outline">
      {item.label}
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
  onOpenProxlaneAdmin,
  onRefresh,
  notify,
}: {
  lang: Lang;
  user: User;
  proxlane: ProxlaneOverview | null;
  servers: Server[];
  onSelectServer: (id: string) => void;
  onOpenCreate: () => void;
  onOpenProxlaneAdmin: () => void;
  onRefresh: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const t = dict[lang];

  const quickPower = async (e: React.MouseEvent, srvId: string, action: string) => {
    e.stopPropagation();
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

  const togglePrimaryTunnel = async (srv: Server, checked: boolean) => {
    const p = srv.ports.find((x) => x.is_primary) || srv.ports[0];
    if (!p) return;
    try {
      await apiFetch(`/api/v1/servers/${srv.id}/ports/${p.id}/tunnel`, {
        method: 'PUT',
        body: JSON.stringify({
          tunnel_enabled: checked,
          assignment_mode: p.assignment_mode,
          reserved_endpoint_id: p.reserved_endpoint_id,
        }),
      });
      onRefresh();
    } catch (ex: any) {
      notify(ex.message, true);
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

  return (
    <Stack gap="md">
      {/* Proxlane Status Summary */}
      {proxlane && (
        <Paper p="sm">
          {proxlane.configured ? (
            <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="md">
              <Box>
                <Text size="xs" c="dimmed" fw={600}>
                  Proxlane プラン
                </Text>
                <Group gap={6} mt={4}>
                  <Text className="mono-num" fw={700} size="sm" tt="uppercase">
                    {proxlane.plan_name}
                  </Text>
                  <Badge size="xs" color="teal" variant="outline">
                    ポート開放不要で公開OK
                  </Badge>
                </Group>
              </Box>

              <Box>
                <Group justify="space-between" mb={4}>
                  <Text size="xs" c="dimmed" fw={600}>
                    同時公開枠
                  </Text>
                  <Text className="mono-num" size="xs" fw={600}>
                    {proxlane.used_tunnels_total} / {proxlane.max_tunnels} 使用中（残り{' '}
                    {proxlane.available_tunnels}）
                  </Text>
                </Group>
                <Progress
                  value={slotPct}
                  size="sm"
                  color={proxlane.available_tunnels === 0 ? 'yellow' : 'teal'}
                />
              </Box>

              <Box>
                <Group justify="space-between" mb={4}>
                  <Text size="xs" c="dimmed" fw={600}>
                    今月の通信量
                  </Text>
                  <Text className="mono-num" size="xs" fw={600}>
                    {formatBytes(proxlane.bandwidth_used_bytes)} /{' '}
                    {formatBytes(proxlane.bandwidth_limit_bytes)}
                  </Text>
                </Group>
                <Progress value={bwPct} size="sm" color={bwPct >= 80 ? 'yellow' : 'teal'} />
              </Box>
            </SimpleGrid>
          ) : (
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Group gap="xs">
                <Badge color="yellow" variant="outline">
                  トークン未設定
                </Badge>
                <Text size="xs">
                  友達にサーバーを公開するには、Proxlane のトークンを登録してください。
                </Text>
              </Group>
              {user.global_role === 'admin' && (
                <Button size="compact-xs" onClick={onOpenProxlaneAdmin}>
                  Proxlane トークンを設定する →
                </Button>
              )}
            </Group>
          )}
        </Paper>
      )}

      {proxlane?.configured && bwPct >= 80 && (
        <Alert color="yellow" variant="light" icon={<AlertTriangle size={16} />} py="xs">
          <Text size="xs">
            Proxlane の今月の通信量を {bwPct}% 使用しています。上限に達すると通信が一時停止します。
          </Text>
        </Alert>
      )}

      {/* Header */}
      <Group justify="space-between">
        <Group gap="xs">
          <Text fw={700} size="md">
            {t.dashboard}
          </Text>
          <Badge color="gray" variant="outline" className="mono-num">
            {servers.length}
          </Badge>
        </Group>

        {user.global_role === 'admin' && (
          <Button leftSection={<Plus size={14} />} onClick={onOpenCreate}>
            {t.newServer}
          </Button>
        )}
      </Group>

      {/* Server List */}
      {servers.length === 0 ? (
        <Paper p="xl" ta="center">
          <Text fw={600} size="sm" mb={4}>
            まだサーバーがありません
          </Text>
          <Text size="xs" c="dimmed" mb="md">
            「新規サーバー作成」を押して、種類と名前を選ぶだけですぐにマイクラサーバーを立ち上げられます。
          </Text>
          {user.global_role === 'admin' && (
            <Button size="sm" leftSection={<Plus size={15} />} onClick={onOpenCreate}>
              最初のサーバーを作成する
            </Button>
          )}
        </Paper>
      ) : (
        <Paper p={0} style={{ overflow: 'hidden' }}>
          <Table.ScrollContainer minWidth={720}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>サーバー名</Table.Th>
                  <Table.Th w={110}>状態</Table.Th>
                  <Table.Th>友達に送る公開アドレス (Proxlane)</Table.Th>
                  <Table.Th w={150}>メモリ使用量</Table.Th>
                  <Table.Th ta="right" w={120}>
                    電源操作
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {servers.map((srv) => {
                  const p = srv.ports.find((x) => x.is_primary) || srv.ports[0];
                  const memBytes = srv.status === 'running' ? srv.stats?.memory_bytes || 0 : 0;
                  const memLimitBytes = srv.memory_limit_mb * 1024 * 1024;
                  const memBar =
                    memLimitBytes > 0 ? Math.min(100, (memBytes / memLimitBytes) * 100) : 0;

                  return (
                    <Table.Tr
                      key={srv.id}
                      onClick={() => onSelectServer(srv.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <Table.Td>
                        <Text fw={600} size="sm">
                          {srv.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {srv.template_name || srv.template_slug}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        <StatusIndicator status={srv.status} suspended={srv.is_suspended} />
                      </Table.Td>

                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        {p ? (
                          <Group gap="xs" wrap="nowrap">
                            <Switch
                              size="xs"
                              checked={p.tunnel_enabled}
                              onChange={(ev) => togglePrimaryTunnel(srv, ev.currentTarget.checked)}
                            />
                            {p.tunnel_enabled ? (
                              <>
                                <Text size="xs" className="mono-num" fw={600}>
                                  {p.public_address ||
                                    (srv.status === 'running'
                                      ? 'アドレス取得中...'
                                      : '起動すると発行されます')}
                                </Text>
                                {p.public_address && (
                                  <CopyButton value={p.public_address} timeout={1400}>
                                    {({ copied, copy }) => (
                                      <Button
                                        size="compact-xs"
                                        variant="default"
                                        leftSection={copied ? <Check size={11} /> : <Copy size={11} />}
                                        onClick={copy}
                                      >
                                        {copied ? 'コピー完了' : 'コピー'}
                                      </Button>
                                    )}
                                  </CopyButton>
                                )}
                                <TunnelStatusTag status={p.tunnel_status} />
                              </>
                            ) : (
                              <Text size="xs" c="dimmed">
                                外部公開 OFF
                              </Text>
                            )}
                          </Group>
                        ) : (
                          <Text size="xs" c="dimmed">
                            -
                          </Text>
                        )}
                      </Table.Td>

                      <Table.Td>
                        <Text size="xs" className="mono-num" mb={3}>
                          {formatBytes(memBytes)} / {Math.round((srv.memory_limit_mb / 1024) * 10) / 10} GB
                        </Text>
                        <Progress value={memBar} size={4} color="teal" />
                      </Table.Td>

                      <Table.Td ta="right" onClick={(e) => e.stopPropagation()}>
                        <Group gap={4} justify="flex-end" wrap="nowrap">
                          <Tooltip label={t.start}>
                            <ActionIcon
                              size="sm"
                              color="teal"
                              variant="light"
                              disabled={
                                srv.is_suspended ||
                                srv.status === 'running' ||
                                srv.status === 'starting'
                              }
                              onClick={(e) => quickPower(e, srv.id, 'start')}
                            >
                              <Play size={13} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t.restart}>
                            <ActionIcon
                              size="sm"
                              variant="default"
                              disabled={srv.is_suspended || srv.status === 'stopped'}
                              onClick={(e) => quickPower(e, srv.id, 'restart')}
                            >
                              <RotateCw size={13} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t.stop}>
                            <ActionIcon
                              size="sm"
                              color="red"
                              variant="light"
                              disabled={srv.status === 'stopped'}
                              onClick={(e) => quickPower(e, srv.id, 'stop')}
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
          </Table.ScrollContainer>
        </Paper>
      )}
    </Stack>
  );
}

const FRIENDLY_TEMPLATE_META: Record<string, { short: string; badge?: string; hint: string }> = {
  'minecraft-java-paper': {
    short: 'Paper',
    badge: '一番おすすめ',
    hint: '動作が軽くて快適・プラグイン対応の定番サーバー',
  },
  'minecraft-java-vanilla': {
    short: 'Vanilla (公式)',
    hint: 'Mojang 公式そのままの標準バニラサーバー',
  },
  'minecraft-java-fabric': {
    short: 'Fabric',
    hint: '軽量 Mod を入れて遊びたい方向け',
  },
  'minecraft-java-forge': {
    short: 'Forge',
    hint: '定番の Mod パック・大型 Mod 向け (1.20.1 等)',
  },
  'minecraft-java-neoforge': {
    short: 'NeoForge',
    hint: '1.20.2+ 以降の新しい Mod 環境向け',
  },
};

const POPULAR_MC_VERSIONS = [
  { value: 'latest', label: '最新版 (自動取得)' },
  { value: '1.21.4', label: '1.21.4 (定番・安定)' },
  { value: '1.21.1', label: '1.21.1' },
  { value: '1.20.4', label: '1.20.4' },
  { value: '1.20.1', label: '1.20.1 (Mod定番)' },
  { value: 'custom', label: 'その他のバージョンを直接入力...' },
];

export function CreateServerModal({
  proxlane,
  onClose,
  onCreated,
}: {
  proxlane: ProxlaneOverview | null;
  onClose: () => void;
  onCreated: (srv: Server) => void;
}) {
  const [templates, setTemplates] = useState<GameTemplate[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [selectedSlug, setSelectedSlug] = useState('minecraft-java-paper');
  const [name, setName] = useState('みんなでマイクラ');
  const [ownerId, setOwnerId] = useState('');

  const [memoryMB, setMemoryMB] = useState<number>(4096);
  const [cpuPercent, setCpuPercent] = useState<number>(200);
  const [diskMB, setDiskMB] = useState<number>(10240);

  const [versionPreset, setVersionPreset] = useState<string>('1.21.4');
  const [vars, setVars] = useState<Record<string, string>>({});
  const [eulaAgreed, setEulaAgreed] = useState(true);

  const [tunnelEnabled, setTunnelEnabled] = useState(true);
  const [assignMode, setAssignMode] = useState<'dynamic' | 'reserved'>('dynamic');
  const [reservedEpId, setReservedEpId] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    apiFetch<{ data: GameTemplate[] }>('/api/v1/templates').then((res) => {
      // Put Paper first so beginners see the recommended choice immediately
      const sorted = [...res.data].sort((a, b) => {
        if (a.slug === 'minecraft-java-paper') return -1;
        if (b.slug === 'minecraft-java-paper') return 1;
        return 0;
      });
      setTemplates(sorted);
      const paper = sorted.find((x) => x.slug === 'minecraft-java-paper') || sorted[0];
      if (paper) {
        applyTemplateDefaults(paper);
      }
    });
    apiFetch<{ data: User[] }>('/api/v1/admin/users')
      .then((res) => {
        setUsers(res.data);
        if (res.data[0]) setOwnerId(res.data[0].id);
      })
      .catch(() => {});
  }, []);

  const applyTemplateDefaults = (tmpl: GameTemplate) => {
    setSelectedSlug(tmpl.slug);
    const initVars: Record<string, string> = {};
    tmpl.spec?.variables.forEach((v) => {
      initVars[v.key] = v.default;
    });
    setVars(initVars);
    const defVer = initVars.MC_VERSION || '1.21.4';
    if (POPULAR_MC_VERSIONS.some((p) => p.value === defVer)) {
      setVersionPreset(defVer);
    } else {
      setVersionPreset('custom');
    }
  };

  const currentTmpl = templates.find((t) => t.slug === selectedSlug);
  const hasMcVersion = Boolean(currentTmpl?.spec?.variables.some((v) => v.key === 'MC_VERSION'));
  const primaryProto = currentTmpl?.spec?.ports.find((p) => p.primary)?.protocol || 'tcp';
  const freeReserved = (proxlane?.reserved_endpoints || []).filter(
    (ep) => ep.protocol === primaryProto && !ep.assigned_server_id
  );

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eulaAgreed) {
      setErr('サーバーを作成するには Minecraft EULA（利用規約）への同意にチェックを入れてください。');
      return;
    }
    setErr('');
    setLoading(true);
    try {
      const finalVars = { ...vars };
      if ('EULA' in finalVars) {
        finalVars.EULA = 'true';
      }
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
          variables: finalVars,
          tunnel_enabled: tunnelEnabled,
          assignment_mode: assignMode,
          reserved_endpoint_id: assignMode === 'reserved' && reservedEpId ? reservedEpId : undefined,
          start_on_completion: Boolean(proxlane?.configured || !tunnelEnabled),
        }),
      });
      onCreated(srv);
    } catch (ex: any) {
      setErr(ex.message || 'サーバー作成に失敗しました');
    } finally {
      setLoading(false);
    }
  };

  // Advanced variables (exclude MC_VERSION, EULA, and non-editable internal filenames)
  const advancedVariables = (currentTmpl?.spec?.variables || []).filter(
    (v) => v.user_viewable && v.user_editable && v.key !== 'MC_VERSION' && v.key !== 'EULA'
  );

  return (
    <Modal opened onClose={onClose} title="あたらしいサーバーを作成" size="lg">
      {err && (
        <Alert color="red" variant="light" mb="sm" py="xs">
          <Text size="xs">{err}</Text>
        </Alert>
      )}

      <form onSubmit={submitCreate}>
        <Stack gap="md">
          {/* 1. サーバーの種類 */}
          <Box>
            <Text size="xs" fw={600} mb={6}>
              1. サーバーの種類を選ぶ
            </Text>
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
              {templates.map((tmpl) => {
                const meta = FRIENDLY_TEMPLATE_META[tmpl.slug];
                const selected = tmpl.slug === selectedSlug;
                return (
                  <UnstyledButton
                    key={tmpl.slug}
                    onClick={() => applyTemplateDefaults(tmpl)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 3,
                      border: `1px solid ${
                        selected ? 'var(--mantine-color-teal-6)' : 'var(--mantine-color-default-border)'
                      }`,
                      backgroundColor: selected ? 'rgba(18, 184, 134, 0.08)' : 'transparent',
                    }}
                  >
                    <Group justify="space-between" mb={2}>
                      <Text size="xs" fw={700}>
                        {meta ? meta.short : tmpl.name}
                      </Text>
                      {meta?.badge && (
                        <Badge size="xs" color="teal" variant="light">
                          {meta.badge}
                        </Badge>
                      )}
                    </Group>
                    <Text size="xs" c="dimmed" lineClamp={1}>
                      {meta ? meta.hint : tmpl.description}
                    </Text>
                  </UnstyledButton>
                );
              })}
            </SimpleGrid>
          </Box>

          {/* 2. サーバー名とバージョン */}
          <SimpleGrid cols={{ base: 1, xs: hasMcVersion ? 2 : 1 }} spacing="sm">
            <TextInput
              label="2. サーバーの名前"
              placeholder="例: みんなでマイクラ"
              required
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />

            {hasMcVersion && (
              <Stack gap={6}>
                <Select
                  label="3. Minecraft のバージョン"
                  data={POPULAR_MC_VERSIONS}
                  value={versionPreset}
                  onChange={(val) => {
                    if (!val) return;
                    setVersionPreset(val);
                    if (val !== 'custom') {
                      setVars({ ...vars, MC_VERSION: val });
                    }
                  }}
                />
                {versionPreset === 'custom' && (
                  <TextInput
                    placeholder="例: 1.21.3 / 1.16.5"
                    value={vars.MC_VERSION || ''}
                    onChange={(e) => setVars({ ...vars, MC_VERSION: e.currentTarget.value })}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                  />
                )}
              </Stack>
            )}
          </SimpleGrid>

          {/* 4. メモリ容量（わかりやすいGB表記） */}
          <Box>
            <Text size="xs" fw={600} mb={6}>
              4. メモリの割り当て（参加人数の目安）
            </Text>
            <SegmentedControl
              fullWidth
              size="xs"
              value={String(memoryMB)}
              onChange={(v) => setMemoryMB(Number(v))}
              data={[
                { value: '2048', label: '2 GB (少人数)' },
                { value: '4096', label: '4 GB (おすすめ)' },
                { value: '8192', label: '8 GB (大人数/Mod)' },
                { value: '12288', label: '12 GB (大型Mod)' },
              ]}
            />
          </Box>

          {/* 5. インターネット公開設定 */}
          <Paper p="sm">
            <Group justify="space-between" mb={tunnelEnabled && freeReserved.length > 0 ? 'xs' : 0}>
              <Box>
                <Text size="xs" fw={600}>
                  インターネットへ公開する（ポート開放不要）
                </Text>
                <Text size="xs" c="dimmed">
                  {proxlane?.configured
                    ? `公開アドレスが自動発行され、友達がすぐ参加できます（残り枠: ${proxlane.available_tunnels}）`
                    : '※ あとから Proxlane トークンを設定すると外部公開できます'}
                </Text>
              </Box>
              <Switch
                checked={tunnelEnabled}
                onChange={(e) => setTunnelEnabled(e.currentTarget.checked)}
              />
            </Group>

            {tunnelEnabled && freeReserved.length > 0 && (
              <Stack gap="xs" mt="xs">
                <SegmentedControl
                  size="xs"
                  fullWidth
                  value={assignMode}
                  onChange={(v) => setAssignMode(v as 'dynamic' | 'reserved')}
                  data={[
                    { value: 'dynamic', label: 'おまかせ（自動で空きポートを使う）' },
                    { value: 'reserved', label: '予約済みの固定アドレスを使う' },
                  ]}
                />
                {assignMode === 'reserved' && (
                  <Select
                    size="xs"
                    placeholder="固定アドレスを選択（未選択なら自動割当）"
                    clearable
                    value={reservedEpId}
                    onChange={(v) => setReservedEpId(v || '')}
                    data={freeReserved.map((ep) => ({
                      value: ep.id,
                      label: `${ep.public_host}:${ep.remote_port}`,
                    }))}
                  />
                )}
              </Stack>
            )}
          </Paper>

          {/* EULA 同意チェックボックス */}
          <Checkbox
            size="xs"
            checked={eulaAgreed}
            onChange={(e) => setEulaAgreed(e.currentTarget.checked)}
            label={
              <Text size="xs">
                Minecraft の利用規約（
                <Anchor
                  href="https://www.minecraft.net/ja-jp/eula"
                  target="_blank"
                  rel="noreferrer"
                  size="xs"
                >
                  Mojang EULA
                </Anchor>
                ）に同意します
              </Text>
            }
          />

          {/* 6. 上級者向け詳細設定（普段は非表示！） */}
          <Box>
            <UnstyledButton
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              style={{ display: 'flex', alignItems: 'center', gap: 4 }}
            >
              {showAdvanced ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <Text size="xs" c="dimmed">
                上級者向けの詳細設定（最大人数・CPU上限・ディスク・JVM引数など）
              </Text>
            </UnstyledButton>

            <Collapse expanded={showAdvanced}>
              <Paper p="sm" mt="xs">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  {users.length > 1 && (
                    <Select
                      size="xs"
                      label="所有者ユーザー"
                      data={users.map((u) => ({
                        value: u.id,
                        label: `${u.display_name} (@${u.username})`,
                      }))}
                      value={ownerId}
                      onChange={(v) => v && setOwnerId(v)}
                    />
                  )}
                  <NumberInput
                    size="xs"
                    label="CPU 上限 (% / 100=1コア)"
                    min={50}
                    step={50}
                    value={cpuPercent}
                    onChange={(v) => setCpuPercent(Number(v) || 200)}
                  />
                  <NumberInput
                    size="xs"
                    label="ディスク容量上限 (MB)"
                    min={1024}
                    step={1024}
                    value={diskMB}
                    onChange={(v) => setDiskMB(Number(v) || 10240)}
                  />
                  {advancedVariables.map((v) => (
                    <TextInput
                      key={v.key}
                      size="xs"
                      label={v.name}
                      value={vars[v.key] ?? v.default}
                      onChange={(e) => setVars({ ...vars, [v.key]: e.currentTarget.value })}
                      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                    />
                  ))}
                </SimpleGrid>
              </Paper>
            </Collapse>
          </Box>

          <Divider />

          <Group justify="space-between">
            <Button variant="default" onClick={onClose}>
              キャンセル
            </Button>
            <Button type="submit" loading={loading}>
              サーバーを作成して起動する
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
