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
import { dict, formatBytes, Lang } from '../i18n';

export function StatusIndicator({ status, suspended }: { status: string; suspended?: boolean }) {
  if (suspended) {
    return (
      <Badge color="yellow" variant="outline">
        SUSPENDED
      </Badge>
    );
  }
  const cfg: Record<string, { color: string; label: string }> = {
    running: { color: 'teal', label: 'RUNNING' },
    starting: { color: 'cyan', label: 'STARTING' },
    installing: { color: 'blue', label: 'INSTALLING' },
    stopping: { color: 'yellow', label: 'STOPPING' },
    crashed: { color: 'red', label: 'CRASHED' },
    install_failed: { color: 'red', label: 'FAILED' },
    stopped: { color: 'gray', label: 'STOPPED' },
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
    connected: { color: 'teal', label: 'CONNECTED' },
    starting: { color: 'cyan', label: 'DIALING' },
    reconnecting: { color: 'yellow', label: 'RETRYING' },
    error: { color: 'red', label: 'ERROR' },
    stopped: { color: 'gray', label: 'IDLE' },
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
                    {proxlane.udp_allowed ? 'TCP + UDP' : 'TCP ONLY'}
                  </Badge>
                  {proxlane.sync_status === 'degraded' && (
                    <Badge size="xs" color="yellow" variant="outline">
                      CACHED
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
                  PROXLANE UNLINKED
                </Badge>
                <Text size="xs" c="dimmed">
                  外部公開を行うには Proxlane Automation Token を設定してください。
                </Text>
              </Group>
              {user.global_role === 'admin' && (
                <Anchor component="button" size="xs" fw={600} onClick={onOpenProxlaneAdmin}>
                  Proxlane 連携設定を開く →
                </Anchor>
              )}
            </Group>
          )}
        </Paper>
      )}

      {proxlane?.configured && bwPct >= 80 && (
        <Alert color="yellow" variant="light" icon={<AlertTriangle size={16} />} py="xs">
          <Text size="xs">
            Proxlane 月間転送量の {bwPct}% を消費しています。上限到達時は新規トンネル通信が制限されます。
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
            登録されているゲームサーバーがありません。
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
                  <Table.Th>INSTANCE</Table.Th>
                  <Table.Th>STATE</Table.Th>
                  <Table.Th>PROXLANE ENDPOINT</Table.Th>
                  <Table.Th w={140}>CPU</Table.Th>
                  <Table.Th w={160}>MEMORY</Table.Th>
                  <Table.Th ta="right" w={120}>
                    POWER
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
                          {srv.template_slug} · {srv.node_name || 'local-node'}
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
                                <Text size="xs" className="mono-num" fw={500}>
                                  {p.public_address || 'allocating on boot...'}
                                </Text>
                                {p.public_address && (
                                  <CopyButton value={p.public_address} timeout={1400}>
                                    {({ copied, copy }) => (
                                      <Tooltip label={copied ? t.copied : 'Copy'} withArrow>
                                        <ActionIcon size="xs" variant="subtle" onClick={copy}>
                                          {copied ? <Check size={12} /> : <Copy size={12} />}
                                        </ActionIcon>
                                      </Tooltip>
                                    )}
                                  </CopyButton>
                                )}
                                <TunnelStatusTag status={p.tunnel_status} />
                              </>
                            ) : (
                              <Text size="xs" c="dimmed">
                                Tunnel OFF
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
  proxlane,
  onClose,
  onCreated,
}: {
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
      setErr(ex.message || 'サーバー作成に失敗しました');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="新規ゲームサーバー作成" size="lg">
      {err && (
        <Alert color="red" variant="light" mb="sm" py="xs">
          <Text size="xs">{err}</Text>
        </Alert>
      )}

      <Stepper active={step} onStepClick={setStep} size="xs" mb="md">
        <Stepper.Step label="テンプレート" description="ゲーム種別・所有者">
          <Stack gap="sm" mt="xs">
            <Select
              label="ゲームテンプレート"
              data={templates.map((t) => ({ value: t.slug, label: `${t.name} (${t.slug})` }))}
              value={selectedSlug}
              onChange={onSelectTemplate}
            />
            <TextInput
              label="サーバー名"
              required
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            {users.length > 0 && (
              <Select
                label="オーナーユーザー"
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

        <Stepper.Step label="リソース・公開" description="CPU/RAM・Proxlane">
          <Stack gap="sm" mt="xs">
            <SimpleGrid cols={3} spacing="sm">
              <NumberInput
                label="MEMORY (MB)"
                min={512}
                step={512}
                value={memoryMB}
                onChange={(v) => setMemoryMB(Number(v) || 2048)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <NumberInput
                label="CPU (% / 100=1Core)"
                min={50}
                step={50}
                value={cpuPercent}
                onChange={(v) => setCpuPercent(Number(v) || 100)}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
              />
              <NumberInput
                label="DISK (MB)"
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
                    Proxlane 外部公開トンネル
                  </Text>
                  <Text size="xs" c="dimmed">
                    利用可能枠: {proxlane?.available_tunnels ?? 0} / {proxlane?.max_tunnels ?? 0}
                  </Text>
                </Box>
                <Switch
                  label="公開 ON"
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
                      { value: 'dynamic', label: '動的ポート (自動割当)' },
                      { value: 'reserved', label: '予約固定エンドポイント' },
                    ]}
                  />
                  {assignMode === 'reserved' && (
                    <Select
                      label="使用する固定エンドポイント"
                      placeholder={`空き枠から自動選択 (${freeReserved.length} 枠利用可)`}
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

        <Stepper.Step label="起動変数" description="バージョン・EULA">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt="xs">
            {(currentTmpl?.spec?.variables || [])
              .filter((v) => v.user_viewable)
              .map((v) =>
                v.type === 'boolean' ? (
                  <Select
                    key={v.key}
                    label={`${v.name} (${v.key})`}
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
                    label={`${v.name} (${v.key})`}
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
          {step === 0 ? 'キャンセル' : '戻る'}
        </Button>
        {step < 2 ? (
          <Button onClick={() => setStep(step + 1)}>次へ</Button>
        ) : (
          <Button loading={loading} onClick={submitCreate}>
            プロビジョニング開始
          </Button>
        )}
      </Group>
    </Modal>
  );
}
