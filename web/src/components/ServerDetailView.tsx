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
import { dict, formatBytes, formatDateTime, Lang, tr } from '../i18n';
import { StatusIndicator, TunnelStatusTag } from './DashboardAndWizard';
import { useConfirmDialog } from './ConfirmModal';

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
  const [createItemKind, setCreateItemKind] = useState<'file' | 'dir' | null>(null);
  const [createItemName, setCreateItemName] = useState('');
  const { askConfirm, confirmModal } = useConfirmDialog(lang);

  const [backups, setBackups] = useState<Backup[]>([]);
  const [backupName, setBackupName] = useState('');
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [schedName, setSchedName] = useState(() =>
    lang === 'ja' ? '毎日バックアップ' : 'Daily Backup'
  );
  const [schedCron, setSchedCron] = useState('0 4 * * *');
  const [schedOnlineOnly, setSchedOnlineOnly] = useState(false);
  const [schedTaskType, setSchedTaskType] = useState<'backup' | 'command' | 'power'>('backup');
  const [schedTaskArg, setSchedTaskArg] = useState('Daily Backup');
  const [members, setMembers] = useState<ServerMember[]>([]);
  const [inviteIdent, setInviteIdent] = useState('');
  const [inviteRole, setInviteRole] = useState('operator');

  // Keep local edits separate from live server updates, and PATCH only changed fields.
  const [settings, setSettings] = useState<{
    name?: string;
    auto_start?: boolean;
    auto_restart_on_crash?: boolean;
    variables?: Record<string, string>;
  }>({});
  const [savingSettings, setSavingSettings] = useState(false);

  const loadServer = async () => {
    try {
      const data = await apiFetch<Server>(`/api/v1/servers/${serverId}`);
      setSrv(data);
      if (data.stats) setStats(data.stats);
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
          {tr(lang, 'サーバー情報を読み込んでいます...', 'Loading instance telemetry...')}
        </Text>
      </Paper>
    );
  }

  const primaryPort = srv.ports.find((p) => p.is_primary) || srv.ports[0];

  const execPower = async (action: string) => {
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

  const handlePower = (action: string) => {
    if (action === 'kill') {
      askConfirm({
        title: tr(lang, 'サーバーを強制終了 (Kill) しますか？', 'Force Kill Server?'),
        message: tr(
          lang,
          `サーバー「${srv.name}」のプロセスを即座に強制終了します。未保存のワールドデータが破損・消失する恐れがあります。`,
          `Immediately terminate "${srv.name}" (SIGKILL)? Unsaved world data may be lost or corrupted.`
        ),
        confirmLabel: tr(lang, '強制終了する', 'Force Kill'),
        color: 'red',
        onConfirm: () => execPower('kill'),
      });
      return;
    }
    if (action === 'stop' && srv.status === 'running') {
      askConfirm({
        title: tr(lang, 'サーバーを停止しますか？', 'Stop Server?'),
        message: tr(
          lang,
          `稼働中のサーバー「${srv.name}」を安全に停止します。参加中のプレイヤーは切断されます。`,
          `Gracefully stop running server "${srv.name}"? Connected players will be disconnected.`
        ),
        confirmLabel: tr(lang, '停止する', 'Stop Server'),
        color: 'yellow',
        onConfirm: () => execPower('stop'),
      });
      return;
    }
    if (action === 'restart' && srv.status === 'running') {
      askConfirm({
        title: tr(lang, 'サーバーを再起動しますか？', 'Restart Server?'),
        message: tr(
          lang,
          `稼働中のサーバー「${srv.name}」を再起動します。参加中のプレイヤーは一時切断されます。`,
          `Restart running server "${srv.name}"? Connected players will be disconnected.`
        ),
        confirmLabel: tr(lang, '再起動する', 'Restart'),
        color: 'yellow',
        onConfirm: () => execPower('restart'),
      });
      return;
    }
    execPower(action);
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

  const execUpdatePortTunnel = async (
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
      notify(tr(lang, 'Proxlane 公開設定を更新しました', 'Updated Proxlane tunnel settings'));
    } catch (ex: any) {
      notify(ex.message, true);
    }
  };

  const updatePortTunnel = (
    portId: string,
    enabled: boolean,
    mode: 'dynamic' | 'reserved',
    resId?: string,
    expiresIn?: string
  ) => {
    const prevPort = srv.ports.find((p) => p.id === portId);
    if (srv.status === 'running') {
      if (prevPort?.tunnel_enabled && !enabled) {
        askConfirm({
          title: tr(lang, '外部公開トンネルを停止しますか？', 'Disable Public Tunnel?'),
          message: tr(
            lang,
            `稼働中のサーバー「${srv.name}」の外部公開を OFF にします。外部から接続中のプレイヤーは切断されます。`,
            `Disable public tunnel for running server "${srv.name}"? External players will be disconnected.`
          ),
          confirmLabel: tr(lang, '公開を停止する', 'Disable Tunnel'),
          color: 'yellow',
          onConfirm: () => execUpdatePortTunnel(portId, false, mode, resId, expiresIn),
        });
        return;
      }
      if (!prevPort?.tunnel_enabled && enabled) {
        askConfirm({
          title: tr(lang, '外部公開トンネルを開始しますか？', 'Enable Public Tunnel?'),
          message: tr(
            lang,
            `稼働中のサーバー「${srv.name}」のポートを Proxlane 経由で外部公開します（同時トンネル枠を消費します）。`,
            `Publish this port on running server "${srv.name}" via Proxlane? This will consume a concurrent tunnel slot.`
          ),
          confirmLabel: tr(lang, '公開を開始する', 'Enable Tunnel'),
          color: 'teal',
          onConfirm: () => execUpdatePortTunnel(portId, true, mode, resId, expiresIn),
        });
        return;
      }
      if (prevPort?.tunnel_enabled && enabled && prevPort.assignment_mode !== mode) {
        askConfirm({
          title: tr(lang, '公開アドレス割当方式を切り替えますか？', 'Switch Tunnel Assignment Mode?'),
          message: tr(
            lang,
            '稼働中に割当方式（自動動的 ⇄ 予約固定枠）を変更すると、トンネルが再接続され公開アドレスが変わります。',
            'Switching assignment mode while running will reconnect the tunnel and change its public address.'
          ),
          confirmLabel: tr(lang, '切り替える', 'Switch Mode'),
          color: 'yellow',
          onConfirm: () => execUpdatePortTunnel(portId, enabled, mode, resId, expiresIn),
        });
        return;
      }
    }
    execUpdatePortTunnel(portId, enabled, mode, resId, expiresIn);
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
      notify(tr(lang, '保存しました', 'File saved'));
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
                <StatusIndicator status={srv.status} suspended={srv.is_suspended} lang={lang} />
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
                      {primaryPort.public_address ||
                        tr(lang, '起動時に割当...', 'allocating on boot...')}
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
                            {copied ? t.copied : t.copy}
                          </Button>
                        )}
                      </CopyButton>
                    )}
                    <TunnelStatusTag status={primaryPort.tunnel_status} lang={lang} />
                    {primaryPort.last_error_message && (
                      <Text size="xs" c="red">
                        {primaryPort.last_error_message}
                      </Text>
                    )}
                  </>
                ) : (
                  <Badge color="gray" variant="outline">
                    {tr(lang, '公開無効', 'TUNNEL DISABLED')}
                  </Badge>
                )}
              </Group>

              <Group gap="xs">
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  leftSection={<Sliders size={11} />}
                  onClick={() => setTab('settings')}
                >
                  {tr(lang, '固定枠・期限設定', 'Port & Expiry')}
                </Button>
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
                      {tr(
                        lang,
                        'コンソール出力を待機しています...',
                        'Waiting for container stdout stream...'
                      )}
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
                          ? tr(
                              lang,
                              '> コマンドを入力 (list, say, whitelist, stop...)',
                              '> Type server command (list, say, whitelist, stop...)'
                            )
                          : tr(lang, 'サーバー停止中', 'Instance offline')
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
                      {tr(lang, '送信', 'SEND')}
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
                        {tr(lang, 'CPU 使用率', 'CPU LOAD')}
                      </Text>
                      <Text className="mono-num" fw={700} size="lg" mt={2}>
                        {cpuVal.toFixed(1)}%
                      </Text>
                      <Text size="xs" c="dimmed" className="mono-num">
                        {tr(lang, '上限', 'LIMIT')}: {srv.cpu_limit_percent}%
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
                        {tr(lang, 'メモリ使用量', 'MEMORY')}
                      </Text>
                      <Text className="mono-num" fw={700} size="lg" mt={2}>
                        {formatBytes(memBytes)}
                      </Text>
                      <Text size="xs" c="dimmed" className="mono-num">
                        {tr(lang, '上限', 'LIMIT')}: {srv.memory_limit_mb} MB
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
                      {tr(lang, 'ディスク使用量', 'VOLUME STORAGE')}
                    </Text>
                    <Text size="xs" className="mono-num" fw={600}>
                      {formatBytes(diskBytes)} / {srv.disk_limit_mb} MB
                    </Text>
                  </Group>
                  <Progress value={diskGauge} size="sm" color="teal" />
                </Paper>

                <Paper p="sm">
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                    {tr(lang, '通信量・稼働時間', 'NETWORK I/O & UPTIME')}
                  </Text>
                  <Text className="mono-num" size="sm" fw={600} mt={4}>
                    RX {formatBytes(stats?.net_rx_bytes || 0)} · TX{' '}
                    {formatBytes(stats?.net_tx_bytes || 0)}
                  </Text>
                  <Text size="xs" c="dimmed" className="mono-num" mt={2}>
                    {tr(lang, '稼働時間', 'UPTIME')}:{' '}
                    {stats?.uptime_seconds
                      ? `${stats.uptime_seconds}s`
                      : tr(lang, '停止中', 'OFFLINE')}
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
                    setCreateItemKind('file');
                    setCreateItemName('');
                  }}
                >
                  {tr(lang, '新規ファイル', 'New File')}
                </Button>
                <Button
                  variant="default"
                  leftSection={<FolderPlus size={13} />}
                  onClick={() => {
                    setCreateItemKind('dir');
                    setCreateItemName('');
                  }}
                >
                  {tr(lang, '新規フォルダ', 'New Folder')}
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
                      notify(tr(lang, 'アップロード完了', 'Upload complete'));
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  {(props) => (
                    <Button {...props} leftSection={<Upload size={13} />}>
                      {tr(lang, 'アップロード', 'Upload')}
                    </Button>
                  )}
                </FileButton>
              </Group>
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={75}>{tr(lang, '種別', 'TYPE')}</Table.Th>
                  <Table.Th>{tr(lang, '名前', 'NAME')}</Table.Th>
                  <Table.Th w={110}>{tr(lang, 'サイズ', 'SIZE')}</Table.Th>
                  <Table.Th w={180}>{tr(lang, '更新日時', 'MODIFIED')}</Table.Th>
                  <Table.Th ta="right" w={120}>
                    {tr(lang, '操作', 'ACTIONS')}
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
                        {formatDateTime(ent.mod_time, lang)}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Group gap={4} justify="flex-end">
                        {!ent.is_dir &&
                          (ent.name.endsWith('.zip') || ent.name.endsWith('.tar.gz')) && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              onClick={() =>
                                askConfirm({
                                  title: tr(
                                    lang,
                                    'アーカイブを展開しますか？',
                                    'Extract Archive Here?'
                                  ),
                                  message: tr(
                                    lang,
                                    `「${ent.name}」を現在のディレクトリ (${curDir}) に展開します。同名のファイルが存在する場合は上書きされます。`,
                                    `Extract "${ent.name}" into ${curDir}? Existing files with matching names will be overwritten.`
                                  ),
                                  confirmLabel: tr(lang, '展開する', 'Extract'),
                                  color: 'yellow',
                                  onConfirm: async () => {
                                    try {
                                      await apiFetch(`/api/v1/servers/${srv.id}/files/decompress`, {
                                        method: 'POST',
                                        body: JSON.stringify({
                                          archive_path: ent.path,
                                          destination: curDir,
                                        }),
                                      });
                                      loadFiles(curDir);
                                      notify(tr(lang, '展開しました', 'Archive extracted'));
                                    } catch (ex: any) {
                                      notify(ex.message, true);
                                    }
                                  },
                                })
                              }
                            >
                              {tr(lang, '展開', 'Extract')}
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
                          onClick={() =>
                            askConfirm({
                              title: tr(
                                lang,
                                ent.is_dir ? 'フォルダを削除しますか？' : 'ファイルを削除しますか？',
                                ent.is_dir ? 'Delete Folder?' : 'Delete File?'
                              ),
                              message: tr(
                                lang,
                                `「${ent.name}」を削除します。この操作は元に戻せません。`,
                                `Permanently delete "${ent.name}"? This cannot be undone.`
                              ),
                              confirmLabel: tr(lang, '削除する', 'Delete'),
                              color: 'red',
                              onConfirm: async () => {
                                await apiFetch(`/api/v1/servers/${srv.id}/files/mutate`, {
                                  method: 'POST',
                                  body: JSON.stringify({ op: 'delete', path: ent.path }),
                                });
                                loadFiles(curDir);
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

          <Modal
            opened={Boolean(createItemKind)}
            onClose={() => setCreateItemKind(null)}
            centered
            size="xs"
            title={
              createItemKind === 'dir'
                ? tr(lang, '新規フォルダ作成', 'Create New Folder')
                : tr(lang, '新規ファイル作成', 'Create New File')
            }
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const trimmed = createItemName.trim();
                if (!trimmed) return;
                const p = curDir === '/' ? `/${trimmed}` : `${curDir}/${trimmed}`;
                if (createItemKind === 'dir') {
                  try {
                    await apiFetch(`/api/v1/servers/${srv.id}/files/mutate`, {
                      method: 'POST',
                      body: JSON.stringify({ op: 'mkdir', path: p }),
                    });
                    setCreateItemKind(null);
                    loadFiles(curDir);
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                } else {
                  setCreateItemKind(null);
                  setEditingPath(p);
                  setEditingContent('');
                }
              }}
            >
              <Stack gap="sm">
                <TextInput
                  autoFocus
                  required
                  placeholder={
                    createItemKind === 'dir'
                      ? tr(lang, 'フォルダ名 (例: plugins)', 'Folder name')
                      : tr(lang, 'ファイル名 (例: ops.json)', 'File name (e.g. ops.json)')
                  }
                  value={createItemName}
                  onChange={(e) => setCreateItemName(e.currentTarget.value)}
                  styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                />
                <Group justify="flex-end" gap="xs">
                  <Button size="xs" variant="default" onClick={() => setCreateItemKind(null)}>
                    {tr(lang, 'キャンセル', 'Cancel')}
                  </Button>
                  <Button size="xs" type="submit">
                    {tr(lang, '作成', 'Create')}
                  </Button>
                </Group>
              </Stack>
            </form>
          </Modal>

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
                {tr(lang, 'キャンセル', 'Cancel')}
              </Button>
              <Button onClick={saveEditor}>{tr(lang, '保存する', 'Save')}</Button>
            </Group>
          </Modal>
        </Tabs.Panel>

        {/* Tab 3: Backups */}
        <Tabs.Panel value="backups" pt="md">
          <Paper p="sm">
            <Group justify="space-between" mb="sm">
              <Text size="xs" c="dimmed">
                {tr(
                  lang,
                  `世代ローテーション上限: ${srv.max_backups} 世代（保護ロック済みを除く）`,
                  `Max backup retention: ${srv.max_backups} snapshots (excluding locked)`
                )}
              </Text>
              <Group gap="xs">
                <TextInput
                  placeholder={tr(lang, 'バックアップ名 (任意)', 'Backup name (optional)')}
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
                      notify(tr(lang, 'バックアップを作成しました', 'Backup created'));
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  {tr(lang, 'スナップショット作成', 'Create Backup')}
                </Button>
              </Group>
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{tr(lang, '名前', 'NAME')}</Table.Th>
                  <Table.Th w={110}>{tr(lang, 'サイズ', 'SIZE')}</Table.Th>
                  <Table.Th w={160}>SHA-256</Table.Th>
                  <Table.Th w={180}>{tr(lang, '作成日時', 'CREATED')}</Table.Th>
                  <Table.Th ta="right" w={190}>
                    {tr(lang, '操作', 'ACTIONS')}
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {backups.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={5} ta="center">
                      <Text size="xs" c="dimmed" py="sm">
                        {tr(lang, 'バックアップがありません', 'No backups created yet')}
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
                              {tr(lang, '保護中', 'LOCKED')}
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
                          {formatDateTime(bk.created_at, lang)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Group gap={6} justify="flex-end">
                          <ActionIcon
                            size="sm"
                            onClick={async () => {
                              const toggleLock = async () => {
                                try {
                                  await apiFetch(`/api/v1/servers/${srv.id}/backups/${bk.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ is_locked: !bk.is_locked }),
                                  });
                                  loadBackups();
                                } catch (ex: any) {
                                  notify(ex.message, true);
                                }
                              };
                              if (bk.is_locked) {
                                askConfirm({
                                  title: tr(
                                    lang,
                                    'バックアップの保護ロックを解除しますか？',
                                    'Unlock Backup?'
                                  ),
                                  message: tr(
                                    lang,
                                    `バックアップ「${bk.name}」のロックを解除すると、手動削除や世代管理による自動削除の対象になります。`,
                                    `Unlocking "${bk.name}" allows it to be deleted manually or rotated out by retention limits.`
                                  ),
                                  confirmLabel: tr(lang, 'ロックを解除', 'Unlock'),
                                  color: 'yellow',
                                  onConfirm: toggleLock,
                                });
                              } else {
                                await toggleLock();
                              }
                            }}
                          >
                            {bk.is_locked ? <Unlock size={13} /> : <Lock size={13} />}
                          </ActionIcon>
                          <Button
                            size="compact-xs"
                            color="yellow"
                            variant="light"
                            onClick={() =>
                              askConfirm({
                                title: tr(
                                  lang,
                                  'バックアップから復元しますか？',
                                  'Restore from Backup?'
                                ),
                                message: tr(
                                  lang,
                                  `バックアップ「${bk.name}」の時点へサーバーデータを復元します。現在のファイルは上書きされます。`,
                                  `Restore server files from backup "${bk.name}"? Current files will be overwritten.`
                                ),
                                confirmLabel: tr(lang, '復元する', 'Restore'),
                                color: 'yellow',
                                onConfirm: async () => {
                                  try {
                                    await apiFetch(
                                      `/api/v1/servers/${srv.id}/backups/${bk.id}/restore`,
                                      { method: 'POST' }
                                    );
                                    notify(tr(lang, '復元しました', 'Backup restored'));
                                  } catch (ex: any) {
                                    notify(ex.message, true);
                                  }
                                },
                              })
                            }
                          >
                            {tr(lang, '復元', 'Restore')}
                          </Button>
                          <ActionIcon
                            size="sm"
                            color="red"
                            variant="subtle"
                            onClick={() =>
                              askConfirm({
                                title: tr(
                                  lang,
                                  'バックアップを削除しますか？',
                                  'Delete Backup?'
                                ),
                                message: tr(
                                  lang,
                                  `バックアップ「${bk.name}」を削除します。この操作は元に戻せません。`,
                                  `Delete backup "${bk.name}"? This cannot be undone.`
                                ),
                                confirmLabel: tr(lang, '削除する', 'Delete'),
                                color: 'red',
                                onConfirm: async () => {
                                  try {
                                    await apiFetch(`/api/v1/servers/${srv.id}/backups/${bk.id}`, {
                                      method: 'DELETE',
                                    });
                                    loadBackups();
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
                  ))
                )}
              </Table.Tbody>
            </Table>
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
                  notify(tr(lang, 'サブユーザーを設定しました', 'Sub-user updated'));
                } catch (ex: any) {
                  notify(ex.message, true);
                }
              }}
            >
              <Group gap="xs" mb="sm">
                <TextInput
                  style={{ flex: 1 }}
                  required
                  placeholder={tr(
                    lang,
                    'ユーザー名 または メールアドレス',
                    'Username or email address'
                  )}
                  value={inviteIdent}
                  onChange={(e) => setInviteIdent(e.currentTarget.value)}
                />
                <Select
                  w={220}
                  value={inviteRole}
                  onChange={(v) => v && setInviteRole(v)}
                  data={[
                    {
                      value: 'operator',
                      label: tr(lang, 'Operator (操作・公開)', 'Operator (Power & Tunnel)'),
                    },
                    {
                      value: 'developer',
                      label: tr(lang, 'Developer (開発・ファイル)', 'Developer (Files & Config)'),
                    },
                    {
                      value: 'viewer',
                      label: tr(lang, 'Viewer (閲覧のみ)', 'Viewer (Read-only)'),
                    },
                  ]}
                />
                <Button type="submit">{tr(lang, '招待 / 更新', 'Invite / Update')}</Button>
              </Group>
            </form>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{tr(lang, 'ユーザー', 'USER')}</Table.Th>
                  <Table.Th>{tr(lang, 'メールアドレス', 'EMAIL')}</Table.Th>
                  <Table.Th w={140}>{tr(lang, '権限', 'ROLE')}</Table.Th>
                  <Table.Th ta="right" w={80}>
                    {tr(lang, '解除', 'REMOVE')}
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {members.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={4} ta="center">
                      <Text size="xs" c="dimmed" py="sm">
                        {tr(lang, 'サブユーザーは登録されていません', 'No sub-users assigned')}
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
                          onClick={() =>
                            askConfirm({
                              title: tr(lang, 'サブユーザーを解除しますか？', 'Remove Sub-user?'),
                              message: tr(
                                lang,
                                `ユーザー @${m.username} のこのサーバーへのアクセス権限を解除します。`,
                                `Remove @${m.username}'s access to this server?`
                              ),
                              confirmLabel: tr(lang, '解除する', 'Remove'),
                              color: 'red',
                              onConfirm: async () => {
                                await apiFetch(`/api/v1/servers/${srv.id}/members/${m.user_id}`, {
                                  method: 'DELETE',
                                });
                                loadMembers();
                              },
                            })
                          }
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
                  {tr(lang, '定期スケジュール登録 (Cron)', 'Create Cron Schedule')}
                </Text>
                <Group gap={6}>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName(tr(lang, '毎日AM4:00バックアップ', 'Daily 04:00 Backup'));
                      setSchedCron('0 4 * * *');
                      setSchedTaskType('backup');
                      setSchedTaskArg('Daily Auto Backup');
                    }}
                  >
                    {tr(lang, '毎日バックアップ', 'Daily Backup')}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName(tr(lang, '1時間ごとワールド保存', 'Hourly save-all'));
                      setSchedCron('0 * * * *');
                      setSchedTaskType('command');
                      setSchedTaskArg('save-all');
                      setSchedOnlineOnly(true);
                    }}
                  >
                    {tr(lang, '毎時 save-all', 'Hourly save-all')}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName(tr(lang, '毎日AM5:00定期再起動', 'Daily 05:00 Restart'));
                      setSchedCron('0 5 * * *');
                      setSchedTaskType('power');
                      setSchedTaskArg('restart');
                      setSchedOnlineOnly(true);
                    }}
                  >
                    {tr(lang, '毎日再起動', 'Daily Restart')}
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
                    notify(tr(lang, 'スケジュールを登録しました', 'Schedule created'));
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                }}
              >
                <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="xs">
                  <TextInput
                    label={tr(lang, 'スケジュール名', 'Schedule Name')}
                    required
                    value={schedName}
                    onChange={(e) => setSchedName(e.currentTarget.value)}
                  />
                  <TextInput
                    label={tr(lang, 'Cron 式 (UTC)', 'Cron Expression (UTC)')}
                    required
                    placeholder="0 4 * * *"
                    value={schedCron}
                    onChange={(e) => setSchedCron(e.currentTarget.value)}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                  />
                  <Select
                    label={tr(lang, 'アクション種別', 'Action Type')}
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
                      { value: 'backup', label: tr(lang, 'バックアップ作成', 'Create Backup') },
                      {
                        value: 'command',
                        label: tr(lang, 'コンソールコマンド送信', 'Send Console Command'),
                      },
                      {
                        value: 'power',
                        label: tr(
                          lang,
                          '電源操作 (restart / stop / start)',
                          'Power Action (restart / stop / start)'
                        ),
                      },
                    ]}
                  />
                  <TextInput
                    label={
                      schedTaskType === 'command'
                        ? tr(lang, '実行コマンド', 'Command')
                        : schedTaskType === 'power'
                          ? tr(lang, '電源アクション', 'Power Action')
                          : tr(lang, 'バックアップ名', 'Backup Name')
                    }
                    value={schedTaskArg}
                    onChange={(e) => setSchedTaskArg(e.currentTarget.value)}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                  />
                </SimpleGrid>
                <Group justify="space-between" mt="sm">
                  <Switch
                    size="xs"
                    label={tr(
                      lang,
                      'サーバー稼働中 (running) のみ実行',
                      'Run only when server is online'
                    )}
                    checked={schedOnlineOnly}
                    onChange={(e) => setSchedOnlineOnly(e.currentTarget.checked)}
                  />
                  <Button type="submit" leftSection={<Plus size={13} />}>
                    {tr(lang, 'スケジュール追加', 'Add Schedule')}
                  </Button>
                </Group>
              </form>
            </Paper>

            <Paper p={0}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{tr(lang, 'スケジュール名', 'SCHEDULE')}</Table.Th>
                    <Table.Th w={130}>CRON</Table.Th>
                    <Table.Th>{tr(lang, 'アクション', 'ACTION')}</Table.Th>
                    <Table.Th w={175}>{tr(lang, '次回実行日時', 'NEXT RUN')}</Table.Th>
                    <Table.Th ta="right" w={150}>
                      {tr(lang, '操作', 'CONTROLS')}
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {schedules.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={5} ta="center">
                        <Text size="xs" c="dimmed" py="sm">
                          {tr(
                            lang,
                            '登録された定期スケジュールはありません',
                            'No schedules configured'
                          )}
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
                                  {tr(lang, '稼働中のみ', 'ONLINE ONLY')}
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
                              {sc.next_run_at
                                ? formatDateTime(sc.next_run_at, lang)
                                : tr(lang, '一時停止', 'PAUSED')}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Group gap={6} justify="flex-end">
                              <Button
                                size="compact-xs"
                                variant="default"
                                leftSection={<Play size={11} />}
                                onClick={() => {
                                  const runNow = async () => {
                                    try {
                                      await apiFetch(
                                        `/api/v1/servers/${srv.id}/schedules/${sc.id}/run`,
                                        { method: 'POST' }
                                      );
                                      loadSchedules();
                                      notify(
                                        tr(
                                          lang,
                                          'スケジュールを即時実行しました',
                                          'Schedule triggered immediately'
                                        )
                                      );
                                    } catch (ex: any) {
                                      notify(ex.message, true);
                                    }
                                  };
                                  askConfirm({
                                    title: tr(
                                      lang,
                                      'スケジュールを今すぐ実行しますか？',
                                      'Run Schedule Immediately?'
                                    ),
                                    message: tr(
                                      lang,
                                      `スケジュール「${sc.name}」のタスクを今すぐ実行します。`,
                                      `Trigger schedule "${sc.name}" immediately?`
                                    ),
                                    confirmLabel: tr(lang, '今すぐ実行', 'Run Now'),
                                    color: firstTask?.action_type === 'power' ? 'yellow' : 'teal',
                                    onConfirm: runNow,
                                  });
                                }}
                              >
                                {tr(lang, '実行', 'Run Now')}
                              </Button>
                              <ActionIcon
                                size="sm"
                                color="red"
                                variant="subtle"
                                onClick={() =>
                                  askConfirm({
                                    title: tr(
                                      lang,
                                      'スケジュールを削除しますか？',
                                      'Delete Schedule?'
                                    ),
                                    message: tr(
                                      lang,
                                      `定期スケジュール「${sc.name}」を削除します。`,
                                      `Delete schedule "${sc.name}"?`
                                    ),
                                    confirmLabel: tr(lang, '削除する', 'Delete'),
                                    color: 'red',
                                    onConfirm: async () => {
                                      await apiFetch(
                                        `/api/v1/servers/${srv.id}/schedules/${sc.id}`,
                                        { method: 'DELETE' }
                                      );
                                      loadSchedules();
                                    },
                                  })
                                }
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

        {/* Tab 6: Unified Settings (Proxlane Ports, Startup Vars, Lifecycle) */}
        <Tabs.Panel value="settings" pt="md">
          <Stack gap="md">
            {/* 1. Proxlane Port & Tunnel Settings */}
            <Paper p="sm">
              <Group gap={6} mb="xs" px={4}>
                <Globe size={15} color="var(--mantine-color-teal-5)" />
                <Text fw={600} size="sm">
                  {tr(
                    lang,
                    'Proxlane 公開・ポート割当設定',
                    'Proxlane Tunnel & Port Configuration'
                  )}
                </Text>
              </Group>
              <Table.ScrollContainer minWidth={760}>
                <Table>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{tr(lang, 'ポート名', 'PORT NAME')}</Table.Th>
                      <Table.Th w={110}>{tr(lang, '内部ポート', 'CONTAINER')}</Table.Th>
                      <Table.Th>{tr(lang, '公開アドレス', 'PUBLIC ADDRESS')}</Table.Th>
                      <Table.Th w={145}>{tr(lang, '割当モード', 'MODE')}</Table.Th>
                      <Table.Th w={200}>{tr(lang, '固定エンドポイント', 'RESERVED ENDPOINT')}</Table.Th>
                      <Table.Th w={140}>{tr(lang, '公開期限', 'EXPIRY')}</Table.Th>
                      <Table.Th ta="right" w={90}>
                        {tr(lang, '公開', 'PUBLISH')}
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
                              <TunnelStatusTag status={p.tunnel_status} lang={lang} />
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
                                { value: 'dynamic', label: tr(lang, '動的ポート', 'Dynamic') },
                                { value: 'reserved', label: tr(lang, '予約固定枠', 'Reserved') },
                              ]}
                            />
                          </Table.Td>
                          <Table.Td>
                            {p.assignment_mode === 'reserved' ? (
                              <Select
                                placeholder={tr(lang, '自動割当', 'Auto-select')}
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
                                {tr(lang, '起動ごとに自動割当', 'Random Ephemeral')}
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
                                { value: '', label: tr(lang, '無期限', 'Unlimited') },
                                { value: '1h', label: tr(lang, '1時間 (1h)', '1 hour (1h)') },
                                { value: '3h', label: tr(lang, '3時間 (3h)', '3 hours (3h)') },
                                { value: '6h', label: tr(lang, '6時間 (6h)', '6 hours (6h)') },
                                { value: '24h', label: tr(lang, '24時間 (24h)', '24 hours (24h)') },
                                { value: '7d', label: tr(lang, '7日間 (7d)', '7 days (7d)') },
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

            {/* 2. Startup Parameters & Auto-Recovery */}
            <Paper p="md">
              <Text fw={600} size="sm" mb="sm">
                {tr(lang, '起動パラメータ・自動復旧設定', 'Startup Parameters & Auto-Recovery')}
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mb="sm">
                <TextInput
                  label={tr(lang, 'サーバー名', 'Server Name')}
                  value={settings.name ?? srv.name}
                  disabled={savingSettings}
                  onChange={(e) => setSettings({ ...settings, name: e.currentTarget.value })}
                />
                <Group gap="lg" align="flex-end" pb={4}>
                  <Switch
                    size="xs"
                    label={t.autoStartServer}
                    checked={settings.auto_start ?? srv.auto_start}
                    disabled={savingSettings}
                    onChange={(e) => setSettings({ ...settings, auto_start: e.currentTarget.checked })}
                  />
                  <Switch
                    size="xs"
                    label={tr(lang, 'クラッシュ時に自動再起動', 'Auto-restart on crash')}
                    checked={settings.auto_restart_on_crash ?? srv.auto_restart_on_crash}
                    disabled={savingSettings}
                    onChange={(e) =>
                      setSettings({ ...settings, auto_restart_on_crash: e.currentTarget.checked })
                    }
                  />
                </Group>
              </SimpleGrid>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                {Object.entries(srv.env_vars || {}).map(([k, val]) => (
                  <TextInput
                    key={k}
                    label={k}
                    value={settings.variables?.[k] ?? val}
                    disabled={savingSettings}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        variables: { ...settings.variables, [k]: e.currentTarget.value },
                      })
                    }
                    styles={{
                      label: { fontFamily: 'var(--mantine-font-family-monospace)' },
                      input: { fontFamily: 'var(--mantine-font-family-monospace)' },
                    }}
                  />
                ))}
              </SimpleGrid>

              <Group justify="flex-end" mt="md">
                <Button
                  loading={savingSettings}
                  disabled={Object.keys(settings).length === 0}
                  onClick={async () => {
                    setSavingSettings(true);
                    try {
                      const updated = await apiFetch<Server>(`/api/v1/servers/${srv.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify(settings),
                      });
                      setSrv(updated);
                      setSettings({});
                      onGlobalRefresh();
                      notify(tr(lang, '設定を保存しました', 'Settings saved'));
                    } catch (ex: any) {
                      notify(ex.message, true);
                    } finally {
                      setSavingSettings(false);
                    }
                  }}
                >
                  {tr(lang, '設定を保存', 'Save Settings')}
                </Button>
              </Group>
            </Paper>

            {user.global_role === 'admin' && (
              <Paper p="md" style={{ borderColor: 'var(--mantine-color-red-8)' }}>
                <Group justify="space-between" wrap="wrap">
                  <Box>
                    <Text fw={600} size="sm" c="red">
                      {tr(lang, '管理者ライフサイクル操作', 'Administrator Lifecycle Controls')}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {tr(
                        lang,
                        '一時停止 (Suspend) 実行時はサーバーと Proxlane トンネルを即時停止し、同時接続枠を解放します。',
                        'Suspending immediately stops the server and releases its active Proxlane tunnel slot.'
                      )}
                    </Text>
                  </Box>
                  <Group gap="xs">
                    {srv.is_suspended ? (
                      <Button
                        color="teal"
                        onClick={() =>
                          askConfirm({
                            title: tr(
                              lang,
                              'サーバーの一時停止 (Suspend) を解除しますか？',
                              'Unsuspend Server?'
                            ),
                            message: tr(
                              lang,
                              `サーバー「${srv.name}」の凍結状態を解除し、再び起動・操作できるようにします。`,
                              `Unsuspend "${srv.name}" so it can be started and operated again?`
                            ),
                            confirmLabel: tr(lang, '解除する', 'Unsuspend'),
                            color: 'teal',
                            onConfirm: async () => {
                              try {
                                const updated = await apiFetch<Server>(
                                  `/api/v1/servers/${srv.id}/unsuspend`,
                                  {
                                    method: 'POST',
                                    body: JSON.stringify({ auto_start: false }),
                                  }
                                );
                                setSrv(updated);
                                onGlobalRefresh();
                                notify(tr(lang, '一時停止を解除しました', 'Server unsuspended'));
                              } catch (ex: any) {
                                notify(ex.message, true);
                              }
                            },
                          })
                        }
                      >
                        {tr(lang, '一時停止解除', 'Unsuspend')}
                      </Button>
                    ) : (
                      <Button
                        color="yellow"
                        variant="outline"
                        onClick={() =>
                          askConfirm({
                            title: tr(
                              lang,
                              'サーバーを一時停止 (Suspend) しますか？',
                              'Suspend Server?'
                            ),
                            message: tr(
                              lang,
                              `サーバー「${srv.name}」と公開トンネルを即時停止し、Proxlane の枠を解放します。`,
                              `Immediately stop "${srv.name}" and release its Proxlane tunnel slot?`
                            ),
                            confirmLabel: tr(lang, '一時停止する', 'Suspend'),
                            color: 'yellow',
                            onConfirm: async () => {
                              const updated = await apiFetch<Server>(
                                `/api/v1/servers/${srv.id}/suspend`,
                                {
                                  method: 'POST',
                                  body: JSON.stringify({ reason: 'manual_admin_suspend' }),
                                }
                              );
                              setSrv(updated);
                              onGlobalRefresh();
                              notify(tr(lang, '一時停止しました', 'Server suspended'));
                            },
                          })
                        }
                      >
                        {tr(lang, '一時停止 (Suspend)', 'Suspend')}
                      </Button>
                    )}

                    <Button
                      variant="default"
                      leftSection={<RefreshCw size={13} />}
                      onClick={() =>
                        askConfirm({
                          title: tr(
                            lang,
                            'インストーラーを再実行しますか？',
                            'Reinstall Server?'
                          ),
                          message: tr(
                            lang,
                            `サーバー「${srv.name}」の本体インストーラーを再実行します。一部のファイルが上書きされる場合があります。`,
                            `Re-run the installer for "${srv.name}"? Server binaries may be overwritten.`
                          ),
                          confirmLabel: tr(lang, '再インストールする', 'Reinstall'),
                          color: 'yellow',
                          onConfirm: async () => {
                            await apiFetch(`/api/v1/servers/${srv.id}/reinstall`, {
                              method: 'POST',
                            });
                            loadServer();
                            notify(tr(lang, '再インストールを開始しました', 'Reinstall started'));
                          },
                        })
                      }
                    >
                      {tr(lang, '再インストール', 'Reinstall')}
                    </Button>

                    <Button
                      color="red"
                      onClick={() =>
                        askConfirm({
                          title: tr(lang, 'サーバーを完全に削除しますか？', 'Delete Server?'),
                          message: tr(
                            lang,
                            `サーバー「${srv.name}」とワールド・バックアップ等の全データを完全に消去します。この操作は元に戻せません。`,
                            `Permanently delete server "${srv.name}" and all of its world and backup files? This cannot be undone.`
                          ),
                          confirmLabel: tr(lang, '完全に削除する', 'Delete Permanently'),
                          color: 'red',
                          onConfirm: async () => {
                            await apiFetch(`/api/v1/servers/${srv.id}`, { method: 'DELETE' });
                            onServerDeleted();
                          },
                        })
                      }
                    >
                      {tr(lang, 'サーバー削除', 'Delete Server')}
                    </Button>
                  </Group>
                </Group>
              </Paper>
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>
      {confirmModal}
    </Stack>
  );
}
