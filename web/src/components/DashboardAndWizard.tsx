import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  CopyButton,
  Group,
  Modal,
  NumberInput,
  Paper,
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
} from '@mantine/core';
import {
  AlertTriangle,
  Check,
  Copy,
  Play,
  Plus,
  RotateCw,
  Square,
} from 'lucide-react';
import { apiFetch } from '../api';
import { GameTemplate, ProxlaneOverview, Server, User } from '../types';
import { dict, formatBytes, Lang, tr } from '../i18n';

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
      {/* Proxlane Telemetry Strip */}
      {proxlane && (
        <Paper p="sm">
          {proxlane.configured ? (
            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
              <Box>
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t.plan}
                </Text>
                <Group gap={6} mt={4}>
                  <Text className="mono-num" fw={700} size="sm" tt="uppercase">
                    {proxlane.plan_name}
                  </Text>
                  <Badge size="xs" color={proxlane.udp_allowed ? 'teal' : 'gray'} variant="outline">
                    {proxlane.udp_allowed ? 'TCP + UDP' : tr(lang, 'TCPのみ', 'TCP ONLY')}
                  </Badge>
                  {proxlane.sync_status === 'degraded' && (
                    <Badge size="xs" color="yellow" variant="outline">
                      {tr(lang, 'キャッシュ', 'CACHED')}
                    </Badge>
                  )}
                </Group>
              </Box>

              <Box>
                <Group justify="space-between" mb={4}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                    {t.tunnelUsage}
                  </Text>
                  <Text className="mono-num" size="xs" fw={600}>
                    {proxlane.used_tunnels_total} / {proxlane.max_tunnels} ({t.availableSlots}:{' '}
                    {proxlane.available_tunnels})
                  </Text>
                </Group>
                <Progress
                  value={slotPct}
                  size="sm"
                  color={proxlane.available_tunnels === 0 ? 'yellow' : 'teal'}
                />
              </Box>

              <Box>
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t.reservedSlots}
                </Text>
                <Text className="mono-num" fw={600} size="xs" mt={6}>
                  HTTP {proxlane.assigned_reserved_http}/{proxlane.max_reserved_http} · TCP{' '}
                  {proxlane.assigned_reserved_tcp}/{proxlane.max_reserved_tcp} · UDP{' '}
                  {proxlane.assigned_reserved_udp}/{proxlane.max_reserved_udp}
                </Text>
              </Box>

              <Box>
                <Group justify="space-between" mb={4}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                    {t.bandwidth}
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
            <Group justify="space-between">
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
              {user.global_role === 'admin' && (
                <Anchor component="button" size="xs" fw={600} onClick={onOpenProxlaneAdmin}>
                  {tr(lang, 'Proxlane 連携設定を開く →', 'Configure Proxlane →')}
                </Anchor>
              )}
            </Group>
          )}
        </Paper>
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

        {user.global_role === 'admin' && (
          <Button leftSection={<Plus size={14} />} onClick={onOpenCreate}>
            {t.newServer}
          </Button>
        )}
      </Group>

      {/* Dense Operator Server Table */}
      {servers.length === 0 ? (
        <Paper p="xl" ta="center">
          <Text size="xs" c="dimmed" mb="sm">
            {tr(lang, '登録されているゲームサーバーがありません。', 'No game servers have been created yet.')}
          </Text>
          {user.global_role === 'admin' && (
            <Button leftSection={<Plus size={14} />} onClick={onOpenCreate}>
              {t.newServer}
            </Button>
          )}
        </Paper>
      ) : (
        <Paper p={0} style={{ overflow: 'hidden' }}>
          <Table.ScrollContainer minWidth={780}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{tr(lang, 'サーバー', 'INSTANCE')}</Table.Th>
                  <Table.Th>{tr(lang, '状態', 'STATE')}</Table.Th>
                  <Table.Th>{tr(lang, 'Proxlane 公開アドレス', 'PROXLANE ENDPOINT')}</Table.Th>
                  <Table.Th w={140}>CPU</Table.Th>
                  <Table.Th w={160}>{tr(lang, 'メモリ', 'MEMORY')}</Table.Th>
                  <Table.Th ta="right" w={120}>
                    {tr(lang, '電源操作', 'POWER')}
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {servers.map((srv) => {
                  const p = srv.ports.find((x) => x.is_primary) || srv.ports[0];
                  const cpu = srv.status === 'running' ? srv.stats?.cpu_percent || 0 : 0;
                  const cpuBar = Math.min(100, (cpu / Math.max(100, srv.cpu_limit_percent)) * 100);
                  const memBytes = srv.status === 'running' ? srv.stats?.memory_bytes || 0 : 0;
                  const memLimitBytes = srv.memory_limit_mb * 1024 * 1024;
                  const memBar = memLimitBytes > 0 ? Math.min(100, (memBytes / memLimitBytes) * 100) : 0;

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
                        <Text size="xs" c="dimmed" className="mono-num">
                          {srv.template_slug}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        <StatusIndicator status={srv.status} suspended={srv.is_suspended} lang={lang} />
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
                                <Text size="xs" className="mono-num" fw={500}>
                                  {p.public_address ||
                                    tr(lang, '起動時に割当...', 'allocating on boot...')}
                                </Text>
                                {p.public_address && (
                                  <CopyButton value={p.public_address} timeout={1400}>
                                    {({ copied, copy }) => (
                                      <Tooltip label={copied ? t.copied : t.copy} withArrow>
                                        <ActionIcon size="xs" variant="subtle" onClick={copy}>
                                          {copied ? <Check size={12} /> : <Copy size={12} />}
                                        </ActionIcon>
                                      </Tooltip>
                                    )}
                                  </CopyButton>
                                )}
                                <TunnelStatusTag status={p.tunnel_status} lang={lang} />
                              </>
                            ) : (
                              <Text size="xs" c="dimmed">
                                {tr(lang, '公開 OFF', 'Tunnel OFF')}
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
                          {cpu.toFixed(1)}% / {srv.cpu_limit_percent}%
                        </Text>
                        <Progress value={cpuBar} size={4} color="teal" />
                      </Table.Td>

                      <Table.Td>
                        <Text size="xs" className="mono-num" mb={3}>
                          {formatBytes(memBytes)} / {srv.memory_limit_mb}M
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

export function CreateServerModal({
  lang,
  proxlane,
  onClose,
  onCreated,
}: {
  lang: Lang;
  proxlane: ProxlaneOverview | null;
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
  const [vars, setVars] = useState<Record<string, string>>({});
  const [tunnelEnabled, setTunnelEnabled] = useState(true);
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
  const primaryProto = currentTmpl?.spec?.ports.find((p) => p.primary)?.protocol || 'tcp';
  const freeReserved = (proxlane?.reserved_endpoints || []).filter(
    (ep) => ep.protocol === primaryProto && !ep.assigned_server_id
  );

  const onSelectTemplate = (slug: string | null) => {
    if (!slug) return;
    setSelectedSlug(slug);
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
          variables: vars,
          tunnel_enabled: tunnelEnabled,
          assignment_mode: assignMode,
          reserved_endpoint_id: assignMode === 'reserved' && reservedEpId ? reservedEpId : undefined,
          start_on_completion: Boolean(proxlane?.configured || !tunnelEnabled),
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

            <Paper p="sm">
              <Group justify="space-between" mb={tunnelEnabled ? 'sm' : 0}>
                <Box>
                  <Text size="xs" fw={600}>
                    {tr(lang, 'Proxlane 外部公開トンネル', 'Proxlane Public Tunnel')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {tr(lang, '利用可能枠', 'Available Slots')}: {proxlane?.available_tunnels ?? 0} /{' '}
                    {proxlane?.max_tunnels ?? 0}
                  </Text>
                </Box>
                <Switch
                  label={tr(lang, '公開 ON', 'Publish ON')}
                  checked={tunnelEnabled}
                  onChange={(e) => setTunnelEnabled(e.currentTarget.checked)}
                />
              </Group>

              {tunnelEnabled && (
                <Stack gap="xs">
                  <SegmentedControl
                    size="xs"
                    fullWidth
                    value={assignMode}
                    onChange={(v) => setAssignMode(v as 'dynamic' | 'reserved')}
                    data={[
                      {
                        value: 'dynamic',
                        label: tr(lang, '動的ポート (自動割当)', 'Dynamic Port (Auto)'),
                      },
                      {
                        value: 'reserved',
                        label: tr(lang, '予約固定エンドポイント', 'Reserved Endpoint'),
                      },
                    ]}
                  />
                  {assignMode === 'reserved' && (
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
              )}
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
                v.type === 'boolean' ? (
                  <Select
                    key={v.key}
                    label={lang === 'ja' ? `${v.name} (${v.key})` : v.key}
                    value={vars[v.key] ?? v.default}
                    onChange={(val) => val && setVars({ ...vars, [v.key]: val })}
                    data={[
                      { value: 'true', label: 'true' },
                      { value: 'false', label: 'false' },
                    ]}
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
          <Button onClick={() => setStep(step + 1)}>{tr(lang, '次へ', 'Next')}</Button>
        ) : (
          <Button loading={loading} onClick={submitCreate}>
            {tr(lang, 'プロビジョニング開始', 'Start Provisioning')}
          </Button>
        )}
      </Group>
    </Modal>
  );
}
