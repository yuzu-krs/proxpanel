import React, { useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Anchor,
  Badge,
  Box,
  Button,
  Code,
  CopyButton,
  Divider,
  FileButton,
  Grid,
  Group,
  Modal,
  Paper,
  Progress,
  RingProgress,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  Archive,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Download,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Globe,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Unlock,
  Upload,
  Users,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  Backup,
  FileEntry,
  ProxlaneOverview,
  Schedule,
  ScheduleTask,
  Server,
  ServerMember,
  ServerStats,
  User,
} from '../types';
import { dict, formatBytes, formatDateTime, Lang } from '../i18n';
import { StatusIndicator, TunnelStatusTag } from './DashboardAndWizard';

export function ServerDetailView({
  lang,
  user,
  serverId,
  proxlane,
  onBack,
  onServerDeleted,
  onGlobalRefresh,
  notify,
}: {
  lang: Lang;
  user: User;
  serverId: string;
  proxlane: ProxlaneOverview | null;
  onBack: () => void;
  onServerDeleted: () => void;
  onGlobalRefresh: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const t = dict[lang];
  const [srv, setSrv] = useState<Server | null>(null);
  const [tab, setTab] = useState<string>('console');
  const [logs, setLogs] = useState<string[]>([]);
  const [stats, setStats] = useState<ServerStats | null>(null);
  const [cmdInput, setCmdInput] = useState('');
  const logEndRef = useRef<HTMLDivElement>(null);

  const [curDir, setCurDir] = useState('/');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState('');

  const [backups, setBackups] = useState<Backup[]>([]);
  const [backupName, setBackupName] = useState('');
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [schedName, setSchedName] = useState('毎日バックアップ');
  const [schedCron, setSchedCron] = useState('0 4 * * *');
  const [schedOnlineOnly, setSchedOnlineOnly] = useState(false);
  const [schedTaskType, setSchedTaskType] = useState<'backup' | 'command' | 'power'>('backup');
  const [schedTaskArg, setSchedTaskArg] = useState('Daily Backup');
  const [members, setMembers] = useState<ServerMember[]>([]);
  const [inviteIdent, setInviteIdent] = useState('');
  const [inviteRole, setInviteRole] = useState('operator');

  const [editName, setEditName] = useState('');
  const [editAutoStart, setEditAutoStart] = useState(false);
  const [editAutoRestart, setEditAutoRestart] = useState(true);
  const [editVars, setEditVars] = useState<Record<string, string>>({});

  const loadServer = async () => {
    try {
      const data = await apiFetch<Server>(`/api/v1/servers/${serverId}`);
      setSrv(data);
      if (data.stats) setStats(data.stats);
      setEditName(data.name);
      setEditAutoStart(data.auto_start);
      setEditAutoRestart(data.auto_restart_on_crash);
      setEditVars(data.env_vars || {});
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  useEffect(() => {
    loadServer();
  }, [serverId]);

  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/api/v1/servers/${serverId}/ws`;
    const sock = new WebSocket(wsUrl);

    sock.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'console.output' && Array.isArray(msg.lines)) {
          setLogs((prev) => [...prev.slice(-450), ...msg.lines]);
        } else if (msg.type === 'server.stats') {
          setStats(msg);
        } else if (msg.type === 'server.state') {
          setSrv((prev) => (prev ? { ...prev, status: msg.status } : prev));
          onGlobalRefresh();
        } else if (msg.type === 'tunnel.state') {
          loadServer();
          onGlobalRefresh();
        }
      } catch {
        // ignore frame error
      }
    };
    return () => sock.close();
  }, [serverId]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const loadFiles = async (dir = curDir) => {
    try {
      const res = await apiFetch<{ path: string; entries: FileEntry[] }>(
        `/api/v1/servers/${serverId}/files/list?path=${encodeURIComponent(dir)}`
      );
      setCurDir(res.path);
      setEntries(res.entries);
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const loadBackups = async () => {
    try {
      const res = await apiFetch<{ data: Backup[] }>(`/api/v1/servers/${serverId}/backups`);
      setBackups(res.data);
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const loadMembers = async () => {
    try {
      const res = await apiFetch<{ data: ServerMember[] }>(`/api/v1/servers/${serverId}/members`);
      setMembers(res.data);
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const loadSchedules = async () => {
    try {
      const res = await apiFetch<{ data: Schedule[] }>(`/api/v1/servers/${serverId}/schedules`);
      setSchedules(res.data);
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  useEffect(() => {
    if (tab === 'files') loadFiles('/');
    if (tab === 'backups') loadBackups();
    if (tab === 'schedules') loadSchedules();
    if (tab === 'members') loadMembers();
  }, [tab, serverId]);

  if (!srv) {
    return (
      <Paper p="lg">
        <Text size="xs" c="dimmed">
          Loading instance telemetry...
        </Text>
      </Paper>
    );
  }

  const primaryPort = srv.ports.find((p) => p.is_primary) || srv.ports[0];

  const handlePower = async (action: string) => {
    try {
      await apiFetch(`/api/v1/servers/${srv.id}/power`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      loadServer();
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const handleSendCmd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim()) return;
    try {
      await apiFetch(`/api/v1/servers/${srv.id}/command`, {
        method: 'POST',
        body: JSON.stringify({ command: cmdInput }),
      });
      setCmdInput('');
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const updatePortTunnel = async (
    portId: string,
    enabled: boolean,
    mode: 'dynamic' | 'reserved',
    resId?: string,
    expiresIn?: string
  ) => {
    try {
      const updated = await apiFetch<Server>(`/api/v1/servers/${srv.id}/ports/${portId}/tunnel`, {
        method: 'PUT',
        body: JSON.stringify({
          tunnel_enabled: enabled,
          assignment_mode: mode,
          reserved_endpoint_id: mode === 'reserved' ? resId : undefined,
          expires_in: expiresIn,
        }),
      });
      setSrv(updated);
      onGlobalRefresh();
      notify('Proxlane 公開設定を更新しました');
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const openEditor = async (entry: FileEntry) => {
    if (entry.is_dir) {
      loadFiles(entry.path);
      return;
    }
    try {
      const res = await apiFetch<{ path: string; content: string }>(
        `/api/v1/servers/${srv.id}/files/content?path=${encodeURIComponent(entry.path)}`
      );
      setEditingPath(res.path);
      setEditingContent(res.content);
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const saveEditor = async () => {
    if (!editingPath) return;
    try {
      await apiFetch(`/api/v1/servers/${srv.id}/files/content`, {
        method: 'PUT',
        body: JSON.stringify({ path: editingPath, content: editingContent }),
      });
      notify('保存しました');
      setEditingPath(null);
      loadFiles(curDir);
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const cpuVal = srv.status === 'running' && stats ? stats.cpu_percent : 0;
  const cpuGauge = Math.min(100, Math.round((cpuVal / Math.max(100, srv.cpu_limit_percent)) * 100));
  const memBytes = srv.status === 'running' && stats ? stats.memory_bytes : 0;
  const memLimitBytes = srv.memory_limit_mb * 1024 * 1024;
  const memGauge = memLimitBytes > 0 ? Math.min(100, Math.round((memBytes / memLimitBytes) * 100)) : 0;
  const diskBytes = stats ? stats.disk_bytes : 0;
  const diskLimitBytes = srv.disk_limit_mb * 1024 * 1024;
  const diskGauge = diskLimitBytes > 0 ? Math.min(100, Math.round((diskBytes / diskLimitBytes) * 100)) : 0;

  return (
    <Stack gap="md">
      {/* Instance Control Header */}
      <Paper p="sm">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Group gap="sm">
            <ActionIcon size="md" onClick={onBack}>
              <ArrowLeft size={15} />
            </ActionIcon>
            <Box>
              <Group gap="xs">
                <Text fw={700} size="md">
                  {srv.name}
                </Text>
                <StatusIndicator status={srv.status} suspended={srv.is_suspended} />
              </Group>
              <Text size="xs" c="dimmed" className="mono-num">
                {srv.template_slug} · {srv.docker_image} · ID:{srv.id.slice(-8)}
              </Text>
            </Box>
          </Group>

          <Group gap={6}>
            <Button
              color="teal"
              leftSection={<Play size={13} />}
              disabled={srv.is_suspended || srv.status === 'running' || srv.status === 'starting'}
              onClick={() => handlePower('start')}
            >
              {t.start}
            </Button>
            <Button
              variant="default"
              leftSection={<RotateCw size={13} />}
              disabled={srv.is_suspended || srv.status === 'stopped'}
              onClick={() => handlePower('restart')}
            >
              {t.restart}
            </Button>
            <Button
              color="yellow"
              variant="light"
              leftSection={<Square size={13} />}
              disabled={srv.status === 'stopped'}
              onClick={() => handlePower('stop')}
            >
              {t.stop}
            </Button>
            <Button
              color="red"
              variant="outline"
              leftSection={<Zap size={13} />}
              disabled={srv.status === 'stopped'}
              onClick={() => handlePower('kill')}
            >
              {t.kill}
            </Button>
          </Group>
        </Group>

        {primaryPort && (
          <>
            <Divider my="sm" />
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Group gap="xs">
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t.publicAddress}:
                </Text>
                {primaryPort.tunnel_enabled ? (
                  <>
                    <Code className="mono-num" fw={600}>
                      {primaryPort.public_address || 'allocating on boot...'}
                    </Code>
                    {primaryPort.public_address && (
                      <CopyButton value={primaryPort.public_address} timeout={1500}>
                        {({ copied, copy }) => (
                          <Button
                            size="compact-xs"
                            variant="light"
                            leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                            onClick={copy}
                          >
                            {copied ? t.copied : 'COPY'}
                          </Button>
                        )}
                      </CopyButton>
                    )}
                    <TunnelStatusTag status={primaryPort.tunnel_status} />
                    {primaryPort.last_error_message && (
                      <Text size="xs" c="red">
                        {primaryPort.last_error_message}
                      </Text>
                    )}
                  </>
                ) : (
                  <Badge color="gray" variant="outline">
                    TUNNEL DISABLED
                  </Badge>
                )}
              </Group>

              <Switch
                size="xs"
                label={`${t.externalPublish} (${primaryPort.protocol.toUpperCase()}:${primaryPort.container_port})`}
                checked={primaryPort.tunnel_enabled}
                onChange={(ev) =>
                  updatePortTunnel(
                    primaryPort.id,
                    ev.currentTarget.checked,
                    primaryPort.assignment_mode,
                    primaryPort.reserved_endpoint_id
                  )
                }
              />
            </Group>
          </>
        )}
      </Paper>

      {/* Sub-navigation Tabs */}
      <Tabs value={tab} onChange={(v) => v && setTab(v)}>
        <Tabs.List>
          <Tabs.Tab value="console" leftSection={<Terminal size={14} />}>
            {t.console}
          </Tabs.Tab>
          <Tabs.Tab value="files" leftSection={<FolderOpen size={14} />}>
            {t.files}
          </Tabs.Tab>
          <Tabs.Tab value="backups" leftSection={<Archive size={14} />}>
            {t.backups}
          </Tabs.Tab>
          <Tabs.Tab value="tunnel" leftSection={<Globe size={14} />}>
            {t.tunnelSettings}
          </Tabs.Tab>
          <Tabs.Tab value="schedules" leftSection={<Clock size={14} />}>
            {t.schedules}
          </Tabs.Tab>
          <Tabs.Tab value="members" leftSection={<Users size={14} />}>
            {t.subusers}
          </Tabs.Tab>
          <Tabs.Tab value="settings" leftSection={<Sliders size={14} />}>
            {t.settings}
          </Tabs.Tab>
        </Tabs.List>

        {/* Tab 1: Console & Live Telemetry */}
        <Tabs.Panel value="console" pt="md">
          <Grid>
            <Grid.Col span={{ base: 12, md: 8 }}>
              <Paper p="xs" style={{ backgroundColor: '#0b0c0e', borderColor: '#23262d' }}>
                <Box
                  className="console-viewport"
                  p="sm"
                  h={420}
                  style={{ overflowY: 'auto', border: 'none' }}
                >
                  {logs.length === 0 ? (
                    <Text size="xs" c="dimmed" ff="monospace">
                      Waiting for container stdout stream...
                    </Text>
                  ) : (
                    logs.map((line, i) => (
                      <div key={i} style={{ wordBreak: 'break-all' }}>
                        {line}
                      </div>
                    ))
                  )}
                  <div ref={logEndRef} />
                </Box>

                <form onSubmit={handleSendCmd}>
                  <Group gap="xs" mt="xs">
                    <TextInput
                      style={{ flex: 1 }}
                      placeholder={
                        srv.status === 'running'
                          ? '> Type server command (list, say, whitelist, stop...)'
                          : 'Instance offline'
                      }
                      disabled={srv.status !== 'running'}
                      value={cmdInput}
                      onChange={(e) => setCmdInput(e.currentTarget.value)}
                      styles={{
                        input: {
                          backgroundColor: '#111317',
                          borderColor: '#282c34',
                          color: '#e5e7eb',
                          fontFamily: 'var(--mantine-font-family-monospace)',
                        },
                      }}
                    />
                    <Button type="submit" disabled={srv.status !== 'running'}>
                      SEND
                    </Button>
                  </Group>
                </form>
              </Paper>
            </Grid.Col>

            <Grid.Col span={{ base: 12, md: 4 }}>
              <Stack gap="sm">
                <Paper p="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <Box>
                      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                        CPU LOAD
                      </Text>
                      <Text className="mono-num" fw={700} size="lg" mt={2}>
                        {cpuVal.toFixed(1)}%
                      </Text>
                      <Text size="xs" c="dimmed" className="mono-num">
                        LIMIT: {srv.cpu_limit_percent}%
                      </Text>
                    </Box>
                    <RingProgress
                      size={68}
                      thickness={6}
                      sections={[{ value: cpuGauge, color: 'teal' }]}
                      label={
                        <Text ta="center" size="xs" className="mono-num" fw={600}>
                          {cpuGauge}%
                        </Text>
                      }
                    />
                  </Group>
                </Paper>

                <Paper p="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <Box>
                      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                        MEMORY
                      </Text>
                      <Text className="mono-num" fw={700} size="lg" mt={2}>
                        {formatBytes(memBytes)}
                      </Text>
                      <Text size="xs" c="dimmed" className="mono-num">
                        LIMIT: {srv.memory_limit_mb} MB
                      </Text>
                    </Box>
                    <RingProgress
                      size={68}
                      thickness={6}
                      sections={[{ value: memGauge, color: memGauge > 85 ? 'yellow' : 'teal' }]}
                      label={
                        <Text ta="center" size="xs" className="mono-num" fw={600}>
                          {memGauge}%
                        </Text>
                      }
                    />
                  </Group>
                </Paper>

                <Paper p="sm">
                  <Group justify="space-between" mb={4}>
                    <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                      VOLUME STORAGE
                    </Text>
                    <Text size="xs" className="mono-num" fw={600}>
                      {formatBytes(diskBytes)} / {srv.disk_limit_mb} MB
                    </Text>
                  </Group>
                  <Progress value={diskGauge} size="sm" color="teal" />
                </Paper>

                <Paper p="sm">
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                    NETWORK I/O & UPTIME
                  </Text>
                  <Text className="mono-num" size="sm" fw={600} mt={4}>
                    RX {formatBytes(stats?.net_rx_bytes || 0)} · TX{' '}
                    {formatBytes(stats?.net_tx_bytes || 0)}
                  </Text>
                  <Text size="xs" c="dimmed" className="mono-num" mt={2}>
                    UPTIME: {stats?.uptime_seconds ? `${stats.uptime_seconds}s` : 'OFFLINE'}
                  </Text>
                </Paper>
              </Stack>
            </Grid.Col>
          </Grid>
        </Tabs.Panel>

        {/* Tab 2: File Manager */}
        <Tabs.Panel value="files" pt="md">
          <Paper p="sm">
            <Group justify="space-between" mb="sm">
              <Group gap={6}>
                <Anchor
                  component="button"
                  size="xs"
                  ff="monospace"
                  fw={600}
                  onClick={() => loadFiles('/')}
                >
                  /data
                </Anchor>
                {curDir !== '/' && (
                  <Text size="xs" ff="monospace" c="dimmed">
                    {curDir}
                  </Text>
                )}
              </Group>

              <Group gap={6}>
                <Button
                  variant="default"
                  leftSection={<FilePlus size={13} />}
                  onClick={() => {
                    const fname = window.prompt('新規ファイル名 (例: ops.json)');
                    if (!fname) return;
                    const p = curDir === '/' ? `/${fname}` : `${curDir}/${fname}`;
                    setEditingPath(p);
                    setEditingContent('');
                  }}
                >
                  新規ファイル
                </Button>
                <Button
                  variant="default"
                  leftSection={<FolderPlus size={13} />}
                  onClick={async () => {
                    const dname = window.prompt('新規ディレクトリ名');
                    if (!dname) return;
                    const p = curDir === '/' ? `/${dname}` : `${curDir}/${dname}`;
                    await apiFetch(`/api/v1/servers/${srv.id}/files/mutate`, {
                      method: 'POST',
                      body: JSON.stringify({ op: 'mkdir', path: p }),
                    });
                    loadFiles(curDir);
                  }}
                >
                  新規フォルダ
                </Button>
                <FileButton
                  onChange={async (file) => {
                    if (!file) return;
                    const fd = new FormData();
                    fd.append('file', file);
                    try {
                      await apiFetch(
                        `/api/v1/servers/${srv.id}/files/upload?dir=${encodeURIComponent(curDir)}`,
                        { method: 'POST', body: fd }
                      );
                      loadFiles(curDir);
                      notify('アップロード完了');
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  {(props) => (
                    <Button {...props} leftSection={<Upload size={13} />}>
                      アップロード
                    </Button>
                  )}
                </FileButton>
              </Group>
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={70}>TYPE</Table.Th>
                  <Table.Th>NAME</Table.Th>
                  <Table.Th w={110}>SIZE</Table.Th>
                  <Table.Th w={180}>MODIFIED</Table.Th>
                  <Table.Th ta="right" w={120}>
                    ACTIONS
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {curDir !== '/' && (
                  <Table.Tr
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      const parts = curDir.split('/').filter(Boolean);
                      parts.pop();
                      loadFiles('/' + parts.join('/'));
                    }}
                  >
                    <Table.Td>
                      <Badge size="xs" color="gray" variant="outline">
                        DIR
                      </Badge>
                    </Table.Td>
                    <Table.Td colSpan={4}>
                      <Text size="xs" ff="monospace">
                        ..
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                )}
                {entries.map((ent) => (
                  <Table.Tr key={ent.path}>
                    <Table.Td>
                      <Badge size="xs" color={ent.is_dir ? 'teal' : 'gray'} variant="outline">
                        {ent.is_dir ? 'DIR' : 'FILE'}
                      </Badge>
                    </Table.Td>
                    <Table.Td style={{ cursor: 'pointer' }} onClick={() => openEditor(ent)}>
                      <Text size="xs" ff="monospace" fw={500}>
                        {ent.name}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" className="mono-num" c="dimmed">
                        {ent.is_dir ? '-' : formatBytes(ent.size_bytes)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" className="mono-num" c="dimmed">
                        {formatDateTime(ent.mod_time)}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Group gap={4} justify="flex-end">
                        {!ent.is_dir &&
                          (ent.name.endsWith('.zip') || ent.name.endsWith('.tar.gz')) && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              onClick={async () => {
                                await apiFetch(`/api/v1/servers/${srv.id}/files/decompress`, {
                                  method: 'POST',
                                  body: JSON.stringify({
                                    archive_path: ent.path,
                                    destination: curDir,
                                  }),
                                });
                                loadFiles(curDir);
                                notify('展開しました');
                              }}
                            >
                              展開
                            </Button>
                          )}
                        {!ent.is_dir && (
                          <ActionIcon
                            size="sm"
                            component="a"
                            href={`/api/v1/servers/${srv.id}/files/download?path=${encodeURIComponent(ent.path)}`}
                          >
                            <Download size={13} />
                          </ActionIcon>
                        )}
                        <ActionIcon
                          size="sm"
                          color="red"
                          variant="subtle"
                          onClick={async () => {
                            if (!window.confirm(`${ent.name} を削除しますか？`)) return;
                            await apiFetch(`/api/v1/servers/${srv.id}/files/mutate`, {
                              method: 'POST',
                              body: JSON.stringify({ op: 'delete', path: ent.path }),
                            });
                            loadFiles(curDir);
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

          <Modal
            opened={Boolean(editingPath)}
            onClose={() => setEditingPath(null)}
            title={<Code>{editingPath}</Code>}
            size="xl"
          >
            <Textarea
              rows={18}
              value={editingContent}
              onChange={(e) => setEditingContent(e.currentTarget.value)}
              styles={{
                input: {
                  fontFamily: 'var(--mantine-font-family-monospace)',
                  fontSize: 12,
                  backgroundColor: '#0b0c0e',
                  color: '#e5e7eb',
                },
              }}
            />
            <Group justify="flex-end" mt="sm">
              <Button variant="default" onClick={() => setEditingPath(null)}>
                キャンセル
              </Button>
              <Button onClick={saveEditor}>保存する</Button>
            </Group>
          </Modal>
        </Tabs.Panel>

        {/* Tab 3: Backups */}
        <Tabs.Panel value="backups" pt="md">
          <Paper p="sm">
            <Group justify="space-between" mb="sm">
              <Text size="xs" c="dimmed">
                世代ローテーション上限: <span className="mono-num">{srv.max_backups}</span>{' '}
                世代（保護ロック済みを除く）
              </Text>
              <Group gap="xs">
                <TextInput
                  placeholder="バックアップ名 (任意)"
                  value={backupName}
                  onChange={(e) => setBackupName(e.currentTarget.value)}
                />
                <Button
                  onClick={async () => {
                    try {
                      await apiFetch(`/api/v1/servers/${srv.id}/backups`, {
                        method: 'POST',
                        body: JSON.stringify({ name: backupName }),
                      });
                      setBackupName('');
                      loadBackups();
                      notify('バックアップを作成しました');
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  スナップショット作成
                </Button>
              </Group>
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>NAME</Table.Th>
                  <Table.Th w={110}>SIZE</Table.Th>
                  <Table.Th w={160}>SHA-256</Table.Th>
                  <Table.Th w={180}>CREATED</Table.Th>
                  <Table.Th ta="right" w={190}>
                    ACTIONS
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {backups.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={5} ta="center">
                      <Text size="xs" c="dimmed" py="sm">
                        バックアップがありません
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  backups.map((bk) => (
                    <Table.Tr key={bk.id}>
                      <Table.Td>
                        <Group gap={6}>
                          <Text size="xs" fw={600}>
                            {bk.name}
                          </Text>
                          {bk.is_locked && (
                            <Badge size="xs" color="yellow" variant="outline">
                              LOCKED
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" className="mono-num">
                          {formatBytes(bk.size_bytes)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Code className="mono-num">{bk.checksum_sha256.slice(0, 12)}</Code>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" className="mono-num" c="dimmed">
                          {formatDateTime(bk.created_at)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Group gap={6} justify="flex-end">
                          <ActionIcon
                            size="sm"
                            onClick={async () => {
                              await apiFetch(`/api/v1/servers/${srv.id}/backups/${bk.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ is_locked: !bk.is_locked }),
                              });
                              loadBackups();
                            }}
                          >
                            {bk.is_locked ? <Unlock size={13} /> : <Lock size={13} />}
                          </ActionIcon>
                          <Button
                            size="compact-xs"
                            color="yellow"
                            variant="light"
                            onClick={async () => {
                              if (!window.confirm('このバックアップで復元しますか？')) return;
                              try {
                                await apiFetch(
                                  `/api/v1/servers/${srv.id}/backups/${bk.id}/restore`,
                                  { method: 'POST' }
                                );
                                notify('復元しました');
                              } catch (ex: any) {
                                notify(ex.message, true);
                              }
                            }}
                          >
                            復元
                          </Button>
                          <ActionIcon
                            size="sm"
                            color="red"
                            variant="subtle"
                            onClick={async () => {
                              try {
                                await apiFetch(`/api/v1/servers/${srv.id}/backups/${bk.id}`, {
                                  method: 'DELETE',
                                });
                                loadBackups();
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
                  ))
                )}
              </Table.Tbody>
            </Table>
          </Paper>
        </Tabs.Panel>

        {/* Tab 4: Proxlane Tunnel Matrix */}
        <Tabs.Panel value="tunnel" pt="md">
          <Paper p={0}>
            <Table.ScrollContainer minWidth={780}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>PORT NAME</Table.Th>
                    <Table.Th w={110}>CONTAINER</Table.Th>
                    <Table.Th>PUBLIC ADDRESS</Table.Th>
                    <Table.Th w={135}>MODE</Table.Th>
                    <Table.Th w={200}>RESERVED ENDPOINT</Table.Th>
                    <Table.Th w={140}>EXPIRY (期限)</Table.Th>
                    <Table.Th ta="right" w={90}>
                      PUBLISH
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {srv.ports.map((p) => {
                    const matchingEps = (proxlane?.reserved_endpoints || []).filter(
                      (ep) =>
                        ep.protocol === p.protocol &&
                        (!ep.assigned_server_id || ep.assigned_server_id === srv.id)
                    );
                    return (
                      <Table.Tr key={p.id}>
                        <Table.Td>
                          <Text size="xs" fw={600}>
                            {p.name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Code className="mono-num">
                            {p.protocol.toUpperCase()}:{p.container_port}
                          </Code>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={6} wrap="nowrap">
                            <Text size="xs" className="mono-num">
                              {p.public_address || '-'}
                            </Text>
                            <TunnelStatusTag status={p.tunnel_status} />
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Select
                            value={p.assignment_mode}
                            onChange={(v) =>
                              v &&
                              updatePortTunnel(
                                p.id,
                                p.tunnel_enabled,
                                v as 'dynamic' | 'reserved',
                                p.reserved_endpoint_id,
                                p.expires_in
                              )
                            }
                            data={[
                              { value: 'dynamic', label: 'Dynamic' },
                              { value: 'reserved', label: 'Reserved' },
                            ]}
                          />
                        </Table.Td>
                        <Table.Td>
                          {p.assignment_mode === 'reserved' ? (
                            <Select
                              placeholder="自動割当"
                              value={p.reserved_endpoint_id || ''}
                              onChange={(v) =>
                                updatePortTunnel(
                                  p.id,
                                  p.tunnel_enabled,
                                  'reserved',
                                  v || undefined,
                                  p.expires_in
                                )
                              }
                              data={matchingEps.map((ep) => ({
                                value: ep.id,
                                label: `${ep.public_host}:${ep.remote_port}`,
                              }))}
                            />
                          ) : (
                            <Text size="xs" c="dimmed">
                              Random Ephemeral
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Select
                            value={p.expires_in || ''}
                            onChange={(v) =>
                              updatePortTunnel(
                                p.id,
                                p.tunnel_enabled,
                                p.assignment_mode,
                                p.reserved_endpoint_id,
                                v || ''
                              )
                            }
                            data={[
                              { value: '', label: '無期限' },
                              { value: '1h', label: '1時間 (1h)' },
                              { value: '3h', label: '3時間 (3h)' },
                              { value: '6h', label: '6時間 (6h)' },
                              { value: '24h', label: '24時間 (24h)' },
                              { value: '7d', label: '7日間 (7d)' },
                            ]}
                          />
                        </Table.Td>
                        <Table.Td ta="right">
                          <Switch
                            size="xs"
                            checked={p.tunnel_enabled}
                            onChange={(ev) =>
                              updatePortTunnel(
                                p.id,
                                ev.currentTarget.checked,
                                p.assignment_mode,
                                p.reserved_endpoint_id,
                                p.expires_in
                              )
                            }
                          />
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Paper>
        </Tabs.Panel>

        {/* Tab 5: Sub-users */}
        <Tabs.Panel value="members" pt="md">
          <Paper p="sm">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await apiFetch<{ data: ServerMember[] }>(
                    `/api/v1/servers/${srv.id}/members`,
                    {
                      method: 'POST',
                      body: JSON.stringify({ identifier: inviteIdent, role_preset: inviteRole }),
                    }
                  );
                  setMembers(res.data);
                  setInviteIdent('');
                  notify('サブユーザーを設定しました');
                } catch (ex: any) {
                  notify(ex.message, true);
                }
              }}
            >
              <Group gap="xs" mb="sm">
                <TextInput
                  style={{ flex: 1 }}
                  required
                  placeholder="ユーザー名 または メールアドレス"
                  value={inviteIdent}
                  onChange={(e) => setInviteIdent(e.currentTarget.value)}
                />
                <Select
                  w={220}
                  value={inviteRole}
                  onChange={(v) => v && setInviteRole(v)}
                  data={[
                    { value: 'operator', label: 'Operator (操作・公開)' },
                    { value: 'developer', label: 'Developer (開発・ファイル)' },
                    { value: 'viewer', label: 'Viewer (閲覧のみ)' },
                  ]}
                />
                <Button type="submit">招待 / 更新</Button>
              </Group>
            </form>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>USER</Table.Th>
                  <Table.Th>EMAIL</Table.Th>
                  <Table.Th w={140}>ROLE</Table.Th>
                  <Table.Th ta="right" w={80}>
                    REMOVE
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {members.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={4} ta="center">
                      <Text size="xs" c="dimmed" py="sm">
                        サブユーザーは登録されていません
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  members.map((m) => (
                    <Table.Tr key={m.id}>
                      <Table.Td>
                        <Text size="xs" ff="monospace" fw={600}>
                          @{m.username}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" ff="monospace" c="dimmed">
                          {m.email}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge size="xs" variant="outline">
                          {m.role_preset}
                        </Badge>
                      </Table.Td>
                      <Table.Td ta="right">
                        <ActionIcon
                          size="sm"
                          color="red"
                          variant="subtle"
                          onClick={async () => {
                            await apiFetch(`/api/v1/servers/${srv.id}/members/${m.user_id}`, {
                              method: 'DELETE',
                            });
                            loadMembers();
                          }}
                        >
                          <Trash2 size={13} />
                        </ActionIcon>
                      </Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </Paper>
        </Tabs.Panel>

        {/* Tab: Schedules (Cron Automation) */}
        <Tabs.Panel value="schedules" pt="md">
          <Stack gap="md">
            <Paper p="md">
              <Group justify="space-between" mb="xs">
                <Text fw={600} size="sm">
                  定期スケジュール登録 (Cron)
                </Text>
                <Group gap={6}>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName('毎日AM4:00バックアップ');
                      setSchedCron('0 4 * * *');
                      setSchedTaskType('backup');
                      setSchedTaskArg('Daily Auto Backup');
                    }}
                  >
                    毎日バックアップ
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName('1時間ごとワールド保存');
                      setSchedCron('0 * * * *');
                      setSchedTaskType('command');
                      setSchedTaskArg('save-all');
                      setSchedOnlineOnly(true);
                    }}
                  >
                    毎時 save-all
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName('毎日AM5:00定期再起動');
                      setSchedCron('0 5 * * *');
                      setSchedTaskType('power');
                      setSchedTaskArg('restart');
                      setSchedOnlineOnly(true);
                    }}
                  >
                    毎日再起動
                  </Button>
                </Group>
              </Group>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const taskPayload: ScheduleTask['payload'] =
                    schedTaskType === 'command'
                      ? { command: schedTaskArg }
                      : schedTaskType === 'power'
                        ? { action: schedTaskArg || 'restart' }
                        : { name: schedTaskArg || 'Scheduled Backup' };
                  try {
                    await apiFetch(`/api/v1/servers/${srv.id}/schedules`, {
                      method: 'POST',
                      body: JSON.stringify({
                        name: schedName,
                        cron_expr: schedCron,
                        only_when_online: schedOnlineOnly,
                        is_active: true,
                        tasks: [
                          {
                            action_type: schedTaskType,
                            payload: taskPayload,
                            delay_seconds: 0,
                          },
                        ],
                      }),
                    });
                    loadSchedules();
                    notify('スケジュールを登録しました');
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                }}
              >
                <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="xs">
                  <TextInput
                    label="スケジュール名"
                    required
                    value={schedName}
                    onChange={(e) => setSchedName(e.currentTarget.value)}
                  />
                  <TextInput
                    label="Cron 式 (UTC)"
                    required
                    placeholder="0 4 * * *"
                    value={schedCron}
                    onChange={(e) => setSchedCron(e.currentTarget.value)}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                  />
                  <Select
                    label="アクション種別"
                    value={schedTaskType}
                    onChange={(v) => {
                      if (!v) return;
                      const next = v as 'backup' | 'command' | 'power';
                      setSchedTaskType(next);
                      setSchedTaskArg(
                        next === 'command' ? 'save-all' : next === 'power' ? 'restart' : 'Auto Backup'
                      );
                    }}
                    data={[
                      { value: 'backup', label: 'バックアップ作成' },
                      { value: 'command', label: 'コンソールコマンド送信' },
                      { value: 'power', label: '電源操作 (restart / stop / start)' },
                    ]}
                  />
                  <TextInput
                    label={
                      schedTaskType === 'command'
                        ? '実行コマンド'
                        : schedTaskType === 'power'
                          ? '電源アクション'
                          : 'バックアップ名'
                    }
                    value={schedTaskArg}
                    onChange={(e) => setSchedTaskArg(e.currentTarget.value)}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                  />
                </SimpleGrid>
                <Group justify="space-between" mt="sm">
                  <Switch
                    size="xs"
                    label="サーバー稼働中 (running) のみ実行"
                    checked={schedOnlineOnly}
                    onChange={(e) => setSchedOnlineOnly(e.currentTarget.checked)}
                  />
                  <Button type="submit" leftSection={<Plus size={13} />}>
                    スケジュール追加
                  </Button>
                </Group>
              </form>
            </Paper>

            <Paper p={0}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>SCHEDULE</Table.Th>
                    <Table.Th w={130}>CRON</Table.Th>
                    <Table.Th>ACTION</Table.Th>
                    <Table.Th w={175}>NEXT RUN</Table.Th>
                    <Table.Th ta="right" w={150}>
                      CONTROLS
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {schedules.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={5} ta="center">
                        <Text size="xs" c="dimmed" py="sm">
                          登録された定期スケジュールはありません
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    schedules.map((sc) => {
                      const firstTask = sc.tasks?.[0];
                      return (
                        <Table.Tr key={sc.id}>
                          <Table.Td>
                            <Group gap={6}>
                              <Text size="xs" fw={600}>
                                {sc.name}
                              </Text>
                              {sc.only_when_online && (
                                <Badge size="xs" color="gray" variant="outline">
                                  ONLINE ONLY
                                </Badge>
                              )}
                            </Group>
                          </Table.Td>
                          <Table.Td>
                            <Code className="mono-num">{sc.cron_expr}</Code>
                          </Table.Td>
                          <Table.Td>
                            {firstTask && (
                              <Text size="xs" className="mono-num" c="dimmed">
                                {firstTask.action_type.toUpperCase()}:{' '}
                                {String(
                                  firstTask.payload?.command ||
                                    firstTask.payload?.action ||
                                    firstTask.payload?.name ||
                                    ''
                                )}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" className="mono-num" c="dimmed">
                              {sc.next_run_at ? formatDateTime(sc.next_run_at) : 'PAUSED'}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Group gap={6} justify="flex-end">
                              <Button
                                size="compact-xs"
                                variant="default"
                                leftSection={<Play size={11} />}
                                onClick={async () => {
                                  try {
                                    await apiFetch(
                                      `/api/v1/servers/${srv.id}/schedules/${sc.id}/run`,
                                      { method: 'POST' }
                                    );
                                    loadSchedules();
                                    notify('スケジュールを即時実行しました');
                                  } catch (ex: any) {
                                    notify(ex.message, true);
                                  }
                                }}
                              >
                                実行
                              </Button>
                              <ActionIcon
                                size="sm"
                                color="red"
                                variant="subtle"
                                onClick={async () => {
                                  await apiFetch(`/api/v1/servers/${srv.id}/schedules/${sc.id}`, {
                                    method: 'DELETE',
                                  });
                                  loadSchedules();
                                }}
                              >
                                <Trash2 size={13} />
                              </ActionIcon>
                            </Group>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })
                  )}
                </Table.Tbody>
              </Table>
            </Paper>
          </Stack>
        </Tabs.Panel>

        {/* Tab 6: Settings & Admin Controls */}
        <Tabs.Panel value="settings" pt="md">
          <Stack gap="md">
            <Paper p="md">
              <Text fw={600} size="sm" mb="sm">
                起動パラメータ・自動復旧設定
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mb="sm">
                <TextInput
                  label="サーバー名"
                  value={editName}
                  onChange={(e) => setEditName(e.currentTarget.value)}
                />
                <Group gap="lg" align="flex-end" pb={4}>
                  <Switch
                    size="xs"
                    label="ホスト起動時に自動起動"
                    checked={editAutoStart}
                    onChange={(e) => setEditAutoStart(e.currentTarget.checked)}
                  />
                  <Switch
                    size="xs"
                    label="クラッシュ時に自動再起動"
                    checked={editAutoRestart}
                    onChange={(e) => setEditAutoRestart(e.currentTarget.checked)}
                  />
                </Group>
              </SimpleGrid>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                {Object.entries(editVars).map(([k, val]) => (
                  <TextInput
                    key={k}
                    label={k}
                    value={val}
                    onChange={(e) => setEditVars({ ...editVars, [k]: e.currentTarget.value })}
                    styles={{
                      label: { fontFamily: 'var(--mantine-font-family-monospace)' },
                      input: { fontFamily: 'var(--mantine-font-family-monospace)' },
                    }}
                  />
                ))}
              </SimpleGrid>

              <Group justify="flex-end" mt="md">
                <Button
                  onClick={async () => {
                    try {
                      const updated = await apiFetch<Server>(`/api/v1/servers/${srv.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({
                          name: editName,
                          auto_start: editAutoStart,
                          auto_restart_on_crash: editAutoRestart,
                          variables: editVars,
                        }),
                      });
                      setSrv(updated);
                      notify('設定を保存しました');
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  設定を保存
                </Button>
              </Group>
            </Paper>

            {user.global_role === 'admin' && (
              <Paper p="md" style={{ borderColor: 'var(--mantine-color-red-8)' }}>
                <Group justify="space-between" wrap="wrap">
                  <Box>
                    <Text fw={600} size="sm" c="red">
                      管理者ライフサイクル操作
                    </Text>
                    <Text size="xs" c="dimmed">
                      Suspend 実行時はコンテナと Proxlane トンネルを即時停止し、同時接続枠を解放します。
                    </Text>
                  </Box>
                  <Group gap="xs">
                    {srv.is_suspended ? (
                      <Button
                        color="teal"
                        onClick={async () => {
                          const updated = await apiFetch<Server>(
                            `/api/v1/servers/${srv.id}/unsuspend`,
                            {
                              method: 'POST',
                              body: JSON.stringify({ auto_start: false }),
                            }
                          );
                          setSrv(updated);
                          onGlobalRefresh();
                          notify('サスペンドを解除しました');
                        }}
                      >
                        Unsuspend
                      </Button>
                    ) : (
                      <Button
                        color="yellow"
                        variant="outline"
                        onClick={async () => {
                          const updated = await apiFetch<Server>(
                            `/api/v1/servers/${srv.id}/suspend`,
                            {
                              method: 'POST',
                              body: JSON.stringify({ reason: 'manual_admin_suspend' }),
                            }
                          );
                          setSrv(updated);
                          onGlobalRefresh();
                          notify('サスペンドしました');
                        }}
                      >
                        Suspend (一時停止)
                      </Button>
                    )}

                    <Button
                      variant="default"
                      leftSection={<RefreshCw size={13} />}
                      onClick={async () => {
                        if (!window.confirm('インストーラーを再実行しますか？')) return;
                        await apiFetch(`/api/v1/servers/${srv.id}/reinstall`, { method: 'POST' });
                        loadServer();
                        notify('再インストールを開始しました');
                      }}
                    >
                      再インストール
                    </Button>

                    <Button
                      color="red"
                      onClick={async () => {
                        if (
                          !window.confirm(`サーバー「${srv.name}」と全データを完全に削除しますか？`)
                        )
                          return;
                        await apiFetch(`/api/v1/servers/${srv.id}`, { method: 'DELETE' });
                        onServerDeleted();
                      }}
                    >
                      サーバー削除
                    </Button>
                  </Group>
                </Group>
              </Paper>
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
