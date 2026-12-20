import React, { useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Anchor,
  Badge,
  Box,
  Button,
  Code,
  Collapse,
  CopyButton,
  Divider,
  FileButton,
  Grid,
  Group,
  Modal,
  NumberInput,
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
  UnstyledButton,
} from '@mantine/core';
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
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
  Save,
  Shield,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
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
  const [schedName, setSchedName] = useState('毎日朝4:00 自動バックアップ');
  const [schedTimingPreset, setSchedTimingPreset] = useState('0 19 * * *');
  const [schedCron, setSchedCron] = useState('0 19 * * *');
  const [schedOnlineOnly, setSchedOnlineOnly] = useState(false);
  const [schedTaskType, setSchedTaskType] = useState<'backup' | 'command' | 'power'>('backup');
  const [schedTaskArg, setSchedTaskArg] = useState('自動バックアップ');
  const [members, setMembers] = useState<ServerMember[]>([]);
  const [inviteIdent, setInviteIdent] = useState('');
  const [inviteRole, setInviteRole] = useState('operator');

  const [editName, setEditName] = useState('');
  const [editAutoStart, setEditAutoStart] = useState(false);
  const [editAutoRestart, setEditAutoRestart] = useState(true);
  const [editVars, setEditVars] = useState<Record<string, string>>({});
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);

  // Easy server.properties GUI state
  const [rawServerProps, setRawServerProps] = useState<string | null>(null);
  const [mcGamemode, setMcGamemode] = useState('survival');
  const [mcDifficulty, setMcDifficulty] = useState('normal');
  const [mcMaxPlayers, setMcMaxPlayers] = useState<number>(20);
  const [mcViewDistance, setMcViewDistance] = useState('10');
  const [mcMotd, setMcMotd] = useState('A Minecraft Server');
  const [mcPvp, setMcPvp] = useState(true);
  const [mcWhitelist, setMcWhitelist] = useState(false);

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

  const loadServerProps = async () => {
    try {
      const res = await apiFetch<{ content: string }>(
        `/api/v1/servers/${serverId}/files/content?path=${encodeURIComponent('/server.properties')}`
      );
      setRawServerProps(res.content);
      const map: Record<string, string> = {};
      res.content.split(/\r?\n/).forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
          map[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
        }
      });
      if (map['gamemode']) setMcGamemode(map['gamemode']);
      if (map['difficulty']) setMcDifficulty(map['difficulty']);
      if (map['max-players']) setMcMaxPlayers(Number(map['max-players']) || 20);
      if (map['view-distance']) setMcViewDistance(map['view-distance']);
      if (map['motd'] !== undefined) setMcMotd(map['motd']);
      if (map['pvp'] !== undefined) setMcPvp(map['pvp'] !== 'false');
      if (map['white-list'] !== undefined) setMcWhitelist(map['white-list'] === 'true');
    } catch {
      setRawServerProps(null);
    }
  };

  useEffect(() => {
    if (tab === 'files') loadFiles('/');
    if (tab === 'backups') loadBackups();
    if (tab === 'schedules') loadSchedules();
    if (tab === 'members') loadMembers();
    if (tab === 'settings') loadServerProps();
  }, [tab, serverId]);

  if (!srv) {
    return (
      <Paper p="lg">
        <Text size="xs" c="dimmed">
          サーバー情報を読み込んでいます...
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

  const sendQuickCmd = async (command: string, label: string) => {
    try {
      await apiFetch(`/api/v1/servers/${srv.id}/command`, {
        method: 'POST',
        body: JSON.stringify({ command }),
      });
      notify(`${label} を実行しました`);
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
              <Text size="xs" c="dimmed">
                {srv.template_name || srv.template_slug}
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
              variant="subtle"
              size="xs"
              leftSection={<Zap size={12} />}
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
                <Text size="xs" c="dimmed" fw={600}>
                  友達に送る公開アドレス:
                </Text>
                {primaryPort.tunnel_enabled ? (
                  <>
                    <Code className="mono-num" fw={700}>
                      {primaryPort.public_address ||
                        (srv.status === 'running'
                          ? '公開アドレスを取得中...'
                          : 'サーバーを起動すると表示されます')}
                    </Code>
                    {primaryPort.public_address && (
                      <CopyButton value={primaryPort.public_address} timeout={1500}>
                        {({ copied, copy }) => (
                          <Button
                            size="compact-xs"
                            color="teal"
                            variant="light"
                            leftSection={copied ? <Check size={12} /> : <Copy size={12} />}
                            onClick={copy}
                          >
                            {copied ? t.copied : 'アドレスをコピー'}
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
                    外部公開 OFF
                  </Badge>
                )}
              </Group>

              <Switch
                size="xs"
                label="インターネット公開 ON"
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
                      サーバーを起動すると、ここにログがリアルタイム表示されます...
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
                          ? 'コマンドを入力 (例: say こんにちは / list / op 名前)'
                          : 'サーバー停止中'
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
                      送信
                    </Button>
                  </Group>
                </form>

                {/* Beginner Quick Minecraft Actions */}
                <Group gap={6} mt="xs" wrap="wrap">
                  <Text size="xs" c="dimmed">
                    かんたん操作:
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="default"
                    leftSection={<Shield size={11} />}
                    disabled={srv.status !== 'running'}
                    onClick={() => {
                      const player = window.prompt('管理者（OP権限）を付与する Minecraft プレイヤー名を入力してください:');
                      if (player && player.trim()) {
                        sendQuickCmd(`op ${player.trim()}`, `${player.trim()} へのOP付与`);
                      }
                    }}
                  >
                    OP権限を付与
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    leftSection={<UserPlus size={11} />}
                    disabled={srv.status !== 'running'}
                    onClick={() => {
                      const player = window.prompt('ホワイトリストに追加するプレイヤー名を入力してください:');
                      if (player && player.trim()) {
                        sendQuickCmd(`whitelist add ${player.trim()}`, `${player.trim()} をホワイトリストに追加`);
                      }
                    }}
                  >
                    ホワイトリスト追加
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    disabled={srv.status !== 'running'}
                    onClick={() =>
                      sendQuickCmd('gamerule keepInventory true', '死亡時の持ち物ロスト防止 (keepInventory)')
                    }
                  >
                    持ち物ロスト防止ON
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    leftSection={<Save size={11} />}
                    disabled={srv.status !== 'running'}
                    onClick={() => sendQuickCmd('save-all', 'ワールドの手動保存')}
                  >
                    ワールド保存
                  </Button>
                </Group>
              </Paper>
            </Grid.Col>

            <Grid.Col span={{ base: 12, md: 4 }}>
              <Stack gap="sm">
                <Paper p="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <Box>
                      <Text size="xs" c="dimmed" fw={600}>
                        CPU 使用率
                      </Text>
                      <Text className="mono-num" fw={700} size="lg" mt={2}>
                        {cpuVal.toFixed(1)}%
                      </Text>
                      <Text size="xs" c="dimmed" className="mono-num">
                        上限: {srv.cpu_limit_percent}%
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
                      <Text size="xs" c="dimmed" fw={600}>
                        メモリ使用量
                      </Text>
                      <Text className="mono-num" fw={700} size="lg" mt={2}>
                        {formatBytes(memBytes)}
                      </Text>
                      <Text size="xs" c="dimmed" className="mono-num">
                        割当: {Math.round((srv.memory_limit_mb / 1024) * 10) / 10} GB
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
                    <Text size="xs" c="dimmed" fw={600}>
                      ワールド・ディスク容量
                    </Text>
                    <Text size="xs" className="mono-num" fw={600}>
                      {formatBytes(diskBytes)} / {Math.round(srv.disk_limit_mb / 1024)} GB
                    </Text>
                  </Group>
                  <Progress value={diskGauge} size="sm" color="teal" />
                </Paper>

                <Paper p="sm">
                  <Text size="xs" c="dimmed" fw={600}>
                    稼働時間
                  </Text>
                  <Text className="mono-num" size="sm" fw={600} mt={4}>
                    {srv.status === 'running' && stats?.uptime_seconds
                      ? `${Math.floor(stats.uptime_seconds / 60)}分 ${stats.uptime_seconds % 60}秒`
                      : '停止中'}
                  </Text>
                </Paper>
              </Stack>
            </Grid.Col>
          </Grid>
        </Tabs.Panel>

        {/* Tab 2: File Manager */}
        <Tabs.Panel value="files" pt="md">
          <Paper p="sm">
            <Group justify="space-between" mb="sm" wrap="wrap" gap="xs">
              <Group gap={6}>
                <Button
                  size="compact-xs"
                  variant={curDir === '/' ? 'light' : 'default'}
                  onClick={() => loadFiles('/')}
                >
                  ルート (/)
                </Button>
                {entries.some((e) => e.is_dir && e.name === 'plugins') && curDir === '/' && (
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => loadFiles('/plugins')}
                  >
                    plugins（プラグイン入替）
                  </Button>
                )}
                {entries.some((e) => e.is_dir && e.name === 'mods') && curDir === '/' && (
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => loadFiles('/mods')}
                  >
                    mods（Mod入替）
                  </Button>
                )}
                {curDir !== '/' && (
                  <Text size="xs" ff="monospace" c="dimmed">
                    現在地: {curDir}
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
                    const dname = window.prompt('新規フォルダ名');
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
                      ファイルをアップロード
                    </Button>
                  )}
                </FileButton>
              </Group>
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={80}>種類</Table.Th>
                  <Table.Th>名前</Table.Th>
                  <Table.Th w={110}>サイズ</Table.Th>
                  <Table.Th w={180}>更新日時</Table.Th>
                  <Table.Th ta="right" w={120}>
                    操作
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
                        戻る
                      </Badge>
                    </Table.Td>
                    <Table.Td colSpan={4}>
                      <Text size="xs" ff="monospace">
                        ..（上のフォルダへ戻る）
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                )}
                {entries.map((ent) => (
                  <Table.Tr key={ent.path}>
                    <Table.Td>
                      <Badge size="xs" color={ent.is_dir ? 'teal' : 'gray'} variant="outline">
                        {ent.is_dir ? 'フォルダ' : 'ファイル'}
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
            <Group justify="space-between" mb="sm" wrap="wrap" gap="xs">
              <Text size="xs" c="dimmed">
                最大 <span className="mono-num">{srv.max_backups}</span> 件まで自動保管（鍵マークで保護したものは消えません）
              </Text>
              <Group gap="xs">
                <TextInput
                  placeholder="メモ名 (例: 大型建築前)"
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
                  今すぐバックアップ作成
                </Button>
              </Group>
            </Group>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>バックアップ名</Table.Th>
                  <Table.Th w={110}>サイズ</Table.Th>
                  <Table.Th w={180}>作成日時</Table.Th>
                  <Table.Th ta="right" w={190}>
                    操作
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {backups.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={4} ta="center">
                      <Text size="xs" c="dimmed" py="sm">
                        まだバックアップがありません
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
                              保護中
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
                              if (!window.confirm('この時点のワールドデータに復元しますか？')) return;
                              try {
                                await apiFetch(
                                  `/api/v1/servers/${srv.id}/backups/${bk.id}/restore`,
                                  { method: 'POST' }
                                );
                                notify('バックアップから復元しました');
                              } catch (ex: any) {
                                notify(ex.message, true);
                              }
                            }}
                          >
                            復元する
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
                    <Table.Th>用途</Table.Th>
                    <Table.Th w={110}>内部ポート</Table.Th>
                    <Table.Th>公開アドレス</Table.Th>
                    <Table.Th w={160}>割当方式</Table.Th>
                    <Table.Th w={210}>固定アドレス選択</Table.Th>
                    <Table.Th w={140}>公開期限</Table.Th>
                    <Table.Th ta="right" w={90}>
                      公開ON/OFF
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
                              { value: 'dynamic', label: 'おまかせ（自動）' },
                              { value: 'reserved', label: '固定アドレス' },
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
                              起動ごとに自動割当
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
                              { value: '1h', label: '1時間だけ' },
                              { value: '3h', label: '3時間だけ' },
                              { value: '6h', label: '6時間だけ' },
                              { value: '24h', label: '24時間だけ' },
                              { value: '7d', label: '7日間だけ' },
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
                  notify('共同管理者を設定しました');
                } catch (ex: any) {
                  notify(ex.message, true);
                }
              }}
            >
              <Group gap="xs" mb="sm">
                <TextInput
                  style={{ flex: 1 }}
                  required
                  placeholder="招待するユーザーID"
                  value={inviteIdent}
                  onChange={(e) => setInviteIdent(e.currentTarget.value)}
                />
                <Select
                  w={220}
                  value={inviteRole}
                  onChange={(v) => v && setInviteRole(v)}
                  data={[
                    { value: 'operator', label: '運営担当 (起動・コマンド)' },
                    { value: 'developer', label: '編集担当 (ファイル・設定)' },
                    { value: 'viewer', label: '閲覧のみ' },
                  ]}
                />
                <Button type="submit">追加</Button>
              </Group>
            </form>

            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>ユーザー</Table.Th>
                  <Table.Th w={160}>権限</Table.Th>
                  <Table.Th ta="right" w={80}>
                    解除
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {members.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={3} ta="center">
                      <Text size="xs" c="dimmed" py="sm">
                        共同管理者は登録されていません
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
              <Group justify="space-between" mb="xs" wrap="wrap">
                <Box>
                  <Text fw={600} size="sm">
                    自動バックアップ・定期タスク登録
                  </Text>
                  <Text size="xs" c="dimmed">
                    難しい設定なしで、毎日のバックアップや定期再起動を自動化できます。
                  </Text>
                </Box>
                <Group gap={6}>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName('毎日朝4:00 自動バックアップ');
                      setSchedTimingPreset('0 19 * * *');
                      setSchedCron('0 19 * * *');
                      setSchedTaskType('backup');
                      setSchedTaskArg('自動バックアップ');
                    }}
                  >
                    毎日バックアップ
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName('1時間おきにワールド保存');
                      setSchedTimingPreset('0 * * * *');
                      setSchedCron('0 * * * *');
                      setSchedTaskType('command');
                      setSchedTaskArg('save-all');
                      setSchedOnlineOnly(true);
                    }}
                  >
                    1時間おき保存
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="default"
                    onClick={() => {
                      setSchedName('毎日朝5:00 定期再起動');
                      setSchedTimingPreset('0 20 * * *');
                      setSchedCron('0 20 * * *');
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
                        : { name: schedTaskArg || '自動バックアップ' };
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
                    notify('自動スケジュールを登録しました');
                  } catch (ex: any) {
                    notify(ex.message, true);
                  }
                }}
              >
                <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="xs">
                  <TextInput
                    label="名前"
                    required
                    value={schedName}
                    onChange={(e) => setSchedName(e.currentTarget.value)}
                  />
                  <Stack gap={4}>
                    <Select
                      label="実行するタイミング"
                      value={schedTimingPreset}
                      onChange={(v) => {
                        if (!v) return;
                        setSchedTimingPreset(v);
                        if (v !== 'custom') setSchedCron(v);
                      }}
                      data={[
                        { value: '0 19 * * *', label: '毎日 朝 4:00 (日本時間)' },
                        { value: '0 20 * * *', label: '毎日 朝 5:00 (日本時間)' },
                        { value: '0 3 * * *', label: '毎日 昼 12:00 (日本時間)' },
                        { value: '0 */6 * * *', label: '6時間おき' },
                        { value: '0 * * * *', label: '1時間おき' },
                        { value: 'custom', label: 'カスタム (Cron式入力)' },
                      ]}
                    />
                    {schedTimingPreset === 'custom' && (
                      <TextInput
                        size="xs"
                        placeholder="Cron (UTC) 例: 0 19 * * *"
                        value={schedCron}
                        onChange={(e) => setSchedCron(e.currentTarget.value)}
                        styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                      />
                    )}
                  </Stack>
                  <Select
                    label="やること"
                    value={schedTaskType}
                    onChange={(v) => {
                      if (!v) return;
                      const next = v as 'backup' | 'command' | 'power';
                      setSchedTaskType(next);
                      setSchedTaskArg(
                        next === 'command' ? 'save-all' : next === 'power' ? 'restart' : '自動バックアップ'
                      );
                    }}
                    data={[
                      { value: 'backup', label: 'バックアップを作成' },
                      { value: 'command', label: 'コマンドを送信' },
                      { value: 'power', label: '再起動・停止' },
                    ]}
                  />
                  {schedTaskType === 'power' ? (
                    <Select
                      label="電源動作"
                      value={schedTaskArg}
                      onChange={(v) => v && setSchedTaskArg(v)}
                      data={[
                        { value: 'restart', label: '再起動 (restart)' },
                        { value: 'stop', label: '停止 (stop)' },
                        { value: 'start', label: '起動 (start)' },
                      ]}
                    />
                  ) : (
                    <TextInput
                      label={schedTaskType === 'command' ? '実行コマンド' : 'バックアップ名'}
                      value={schedTaskArg}
                      onChange={(e) => setSchedTaskArg(e.currentTarget.value)}
                      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                    />
                  )}
                </SimpleGrid>
                <Group justify="space-between" mt="sm">
                  <Switch
                    size="xs"
                    label="サーバーが稼働中のときだけ実行する"
                    checked={schedOnlineOnly}
                    onChange={(e) => setSchedOnlineOnly(e.currentTarget.checked)}
                  />
                  <Button type="submit" leftSection={<Plus size={13} />}>
                    スケジュールを追加
                  </Button>
                </Group>
              </form>
            </Paper>

            <Paper p={0}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>スケジュール名</Table.Th>
                    <Table.Th>実行内容</Table.Th>
                    <Table.Th w={180}>次回実行予定</Table.Th>
                    <Table.Th ta="right" w={150}>
                      操作
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {schedules.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={4} ta="center">
                        <Text size="xs" c="dimmed" py="sm">
                          まだ自動スケジュールはありません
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
                                  稼働中のみ
                                </Badge>
                              )}
                            </Group>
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
                              {sc.next_run_at ? formatDateTime(sc.next_run_at) : '一時停止中'}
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
                                    notify('今すぐ実行しました');
                                  } catch (ex: any) {
                                    notify(ex.message, true);
                                  }
                                }}
                              >
                                今すぐ実行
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

        {/* Tab 6: Easy Game Settings & Advanced Controls */}
        <Tabs.Panel value="settings" pt="md">
          <Stack gap="md">
            {/* Beginner-Friendly Minecraft server.properties Editor */}
            <Paper p="md">
              <Group justify="space-between" mb="xs">
                <Box>
                  <Text fw={600} size="sm">
                    マイクラかんたんゲーム設定
                  </Text>
                  <Text size="xs" c="dimmed">
                    難易度やゲームモード、ホワイトリストなどをテキスト編集なしで切り替えられます（保存後にサーバーを再起動すると反映されます）。
                  </Text>
                </Box>
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" mt="sm">
                <Select
                  label="ゲームモード"
                  value={mcGamemode}
                  onChange={(v) => v && setMcGamemode(v)}
                  data={[
                    { value: 'survival', label: 'サバイバル (survival)' },
                    { value: 'creative', label: 'クリエイティブ (creative)' },
                    { value: 'adventure', label: 'アドベンチャー (adventure)' },
                    { value: 'spectator', label: 'スペクテイター (spectator)' },
                  ]}
                />
                <Select
                  label="難易度"
                  value={mcDifficulty}
                  onChange={(v) => v && setMcDifficulty(v)}
                  data={[
                    { value: 'peaceful', label: 'ピースフル (敵が出ない)' },
                    { value: 'easy', label: 'イージー' },
                    { value: 'normal', label: 'ノーマル (標準)' },
                    { value: 'hard', label: 'ハード' },
                  ]}
                />
                <NumberInput
                  label="最大参加人数"
                  min={1}
                  max={500}
                  value={mcMaxPlayers}
                  onChange={(v) => setMcMaxPlayers(Number(v) || 20)}
                />
                <Select
                  label="描画距離 (重さ調整)"
                  value={mcViewDistance}
                  onChange={(v) => v && setMcViewDistance(v)}
                  data={[
                    { value: '6', label: '6 チャンク (軽い・低スペック向け)' },
                    { value: '8', label: '8 チャンク (やや軽い)' },
                    { value: '10', label: '10 チャンク (標準・おすすめ)' },
                    { value: '12', label: '12 チャンク (広い)' },
                    { value: '16', label: '16 チャンク (高負荷)' },
                  ]}
                />
                <TextInput
                  style={{ gridColumn: 'span 2' }}
                  label="サーバー説明文 (MOTD)"
                  value={mcMotd}
                  onChange={(e) => setMcMotd(e.currentTarget.value)}
                />
              </SimpleGrid>

              <Group justify="space-between" mt="md" wrap="wrap">
                <Group gap="lg">
                  <Switch
                    size="xs"
                    label="プレイヤー同士のダメージ (PvP)"
                    checked={mcPvp}
                    onChange={(e) => setMcPvp(e.currentTarget.checked)}
                  />
                  <Switch
                    size="xs"
                    label="ホワイトリスト制限（許可した人だけ参加可）"
                    checked={mcWhitelist}
                    onChange={(e) => setMcWhitelist(e.currentTarget.checked)}
                  />
                </Group>

                <Button
                  onClick={async () => {
                    const updates: Record<string, string> = {
                      gamemode: mcGamemode,
                      difficulty: mcDifficulty,
                      'max-players': String(mcMaxPlayers),
                      'view-distance': mcViewDistance,
                      motd: mcMotd,
                      pvp: String(mcPvp),
                      'white-list': String(mcWhitelist),
                    };
                    const baseLines = (rawServerProps || '').split(/\r?\n/);
                    const seen = new Set<string>();
                    const nextLines = baseLines.map((ln) => {
                      const trimmed = ln.trim();
                      if (!trimmed || trimmed.startsWith('#')) return ln;
                      const eq = trimmed.indexOf('=');
                      if (eq <= 0) return ln;
                      const k = trimmed.slice(0, eq).trim();
                      if (k in updates) {
                        seen.add(k);
                        return `${k}=${updates[k]}`;
                      }
                      return ln;
                    });
                    Object.entries(updates).forEach(([k, v]) => {
                      if (!seen.has(k)) nextLines.push(`${k}=${v}`);
                    });
                    const merged = nextLines.join('\n');
                    try {
                      await apiFetch(`/api/v1/servers/${srv.id}/files/content`, {
                        method: 'PUT',
                        body: JSON.stringify({ path: '/server.properties', content: merged }),
                      });
                      setRawServerProps(merged);
                      notify('ゲーム設定を保存しました！再起動すると反映されます');
                    } catch (ex: any) {
                      notify(ex.message, true);
                    }
                  }}
                >
                  ゲーム設定を保存する
                </Button>
              </Group>
            </Paper>

            {/* Basic Server Name & Auto-Recovery */}
            <Paper p="md">
              <Text fw={600} size="sm" mb="sm">
                サーバー名・自動復旧設定
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="パネル上のサーバー表示名"
                  value={editName}
                  onChange={(e) => setEditName(e.currentTarget.value)}
                />
                <Group gap="lg" align="flex-end" pb={4}>
                  <Switch
                    size="xs"
                    label="Proxpanel 起動時に自動で立ち上げる"
                    checked={editAutoStart}
                    onChange={(e) => setEditAutoStart(e.currentTarget.checked)}
                  />
                  <Switch
                    size="xs"
                    label="エラー停止時に自動で再起動する"
                    checked={editAutoRestart}
                    onChange={(e) => setEditAutoRestart(e.currentTarget.checked)}
                  />
                </Group>
              </SimpleGrid>

              <Box mt="sm">
                <UnstyledButton
                  type="button"
                  onClick={() => setShowAdvancedSettings((v) => !v)}
                  style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                >
                  {showAdvancedSettings ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <Text size="xs" c="dimmed">
                    上級者向けの起動引数・環境変数（JVM_FLAGS など）を表示
                  </Text>
                </UnstyledButton>

                <Collapse expanded={showAdvancedSettings}>
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt="xs">
                    {Object.entries(editVars).map(([k, val]) => (
                      <TextInput
                        key={k}
                        size="xs"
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
                </Collapse>
              </Box>

              <Group justify="flex-end" mt="md">
                <Button
                  variant="default"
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
                  基本設定を保存
                </Button>
              </Group>
            </Paper>

            {user.global_role === 'admin' && (
              <Paper p="md" style={{ borderColor: 'var(--mantine-color-red-8)' }}>
                <Group justify="space-between" wrap="wrap">
                  <Box>
                    <Text fw={600} size="sm" c="red">
                      サーバーの再インストール・削除
                    </Text>
                    <Text size="xs" c="dimmed">
                      サーバー削除を行うとワールドデータを含め完全に消去されます。事前にバックアップを取ることをおすすめします。
                    </Text>
                  </Box>
                  <Group gap="xs">
                    <Button
                      variant="default"
                      size="xs"
                      leftSection={<RefreshCw size={13} />}
                      onClick={async () => {
                        if (!window.confirm('サーバー本体 JAR を再ダウンロードしますか？')) return;
                        await apiFetch(`/api/v1/servers/${srv.id}/reinstall`, { method: 'POST' });
                        loadServer();
                        notify('再インストールを開始しました');
                      }}
                    >
                      本体を再ダウンロード
                    </Button>

                    <Button
                      color="red"
                      size="xs"
                      onClick={async () => {
                        if (
                          !window.confirm(`サーバー「${srv.name}」と全データを完全に削除しますか？`)
                        )
                          return;
                        await apiFetch(`/api/v1/servers/${srv.id}`, { method: 'DELETE' });
                        onServerDeleted();
                      }}
                    >
                      サーバーを削除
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
