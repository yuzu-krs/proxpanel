import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  AppShell,
  Badge,
  Box,
  Burger,
  Button,
  Code,
  CopyButton,
  Divider,
  Group,
  NavLink,
  Paper,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  Bell,
  Check,
  Copy,
  Cpu,
  FileCode,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  ScrollText,
  Server as ServerIcon,
  ShieldCheck,
  Sun,
  UserCircle,
  Users,
} from 'lucide-react';
import { apiFetch } from './api';
import { ProxlaneOverview, Server, User } from './types';
import { dict, Lang } from './i18n';
import { LoginView, SetupWizardView } from './components/AuthViews';
import { CreateServerModal, DashboardView } from './components/DashboardAndWizard';
import { ServerDetailView } from './components/ServerDetailView';
import {
  AuditLogsAdminView,
  ExternalAPIAdminView,
  NodesAdminView,
  NotificationsAdminView,
  ProxlaneAdminView,
  TemplatesAdminView,
  UsersAdminView,
} from './components/AdminViews';

type NavPage =
  | 'dashboard'
  | 'server-detail'
  | 'proxlane'
  | 'users'
  | 'external-api'
  | 'nodes'
  | 'templates'
  | 'notifications'
  | 'audit'
  | 'account';

export function App() {
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const [mobileOpened, { toggle: toggleMobile, close: closeMobile }] = useDisclosure();

  const [booting, setBooting] = useState(true);
  const [setupCompleted, setSetupCompleted] = useState(true);
  const [mockProxlane, setMockProxlane] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [lang, setLang] = useState<Lang>(() =>
    localStorage.getItem('proxpanel_lang') === 'en' ? 'en' : 'ja'
  );

  const [page, setPage] = useState<NavPage>('dashboard');
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [proxlane, setProxlane] = useState<ProxlaneOverview | null>(null);
  const [servers, setServers] = useState<Server[]>([]);

  const [newPassword, setNewPassword] = useState('');
  const [patName, setPatName] = useState('');
  const [issuedPat, setIssuedPat] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpUri, setTotpUri] = useState('');
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [totpDisablePw, setTotpDisablePw] = useState('');

  const notify = (msg: string, isErr?: boolean) => {
    notifications.show({
      message: msg,
      color: isErr ? 'red' : 'teal',
      autoClose: 3200,
    });
  };

  const refreshData = async () => {
    try {
      const [ov, srvRes] = await Promise.all([
        apiFetch<ProxlaneOverview>('/api/v1/proxlane/overview'),
        apiFetch<{ data: Server[] }>('/api/v1/servers'),
      ]);
      setProxlane(ov);
      setServers(srvRes.data);
    } catch {
      // ignore if unauthenticated
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const st = await apiFetch<{ setup_completed: boolean; mock_proxlane: boolean }>(
          '/api/v1/setup/status'
        );
        setSetupCompleted(st.setup_completed);
        setMockProxlane(st.mock_proxlane);
        if (st.setup_completed) {
          const me = await apiFetch<{ user: User }>('/api/v1/auth/me');
          setUser(me.user);
        }
      } catch {
        setUser(null);
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshData();
    const timer = setInterval(refreshData, 5000);
    return () => clearInterval(timer);
  }, [user]);

  if (booting) {
    return (
      <Box p="xl">
        <Text size="xs" ff="monospace" c="dimmed">
          Initializing Proxpanel...
        </Text>
      </Box>
    );
  }

  if (!setupCompleted) {
    return (
      <SetupWizardView
        mockProxlane={mockProxlane}
        onSuccess={(u) => {
          setSetupCompleted(true);
          setUser(u);
        }}
      />
    );
  }

  if (!user) {
    return <LoginView onSuccess={(u) => setUser(u)} />;
  }

  const t = dict[lang];
  const isAdmin = user.global_role === 'admin';

  const navItems: { id: NavPage; label: string; icon: any; adminOnly?: boolean }[] = [
    { id: 'dashboard', label: t.dashboard, icon: ServerIcon },
    { id: 'proxlane', label: t.proxlane, icon: Globe, adminOnly: true },
    { id: 'users', label: t.users, icon: Users, adminOnly: true },
    { id: 'external-api', label: t.externalApi, icon: KeyRound, adminOnly: true },
    { id: 'nodes', label: t.nodes, icon: Cpu, adminOnly: true },
    { id: 'templates', label: t.templates, icon: FileCode, adminOnly: true },
    { id: 'notifications', label: t.notifications, icon: Bell, adminOnly: true },
    { id: 'audit', label: t.auditLogs, icon: ScrollText, adminOnly: true },
    { id: 'account', label: t.account, icon: UserCircle },
  ];

  return (
    <AppShell
      header={{ height: 48 }}
      navbar={{ width: 224, breakpoint: 'sm', collapsed: { mobile: !mobileOpened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="xs">
            <Burger opened={mobileOpened} onClick={toggleMobile} hiddenFrom="sm" size="sm" />
            <Group
              gap={8}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                setPage('dashboard');
                closeMobile();
              }}
            >
              <img
                src="/logo.png"
                alt="Proxpanel"
                width={22}
                height={22}
                style={{ display: 'block' }}
              />
              <Text fw={700} size="sm" lts="0.02em">
                Proxpanel
              </Text>
            </Group>
          </Group>

          <Group gap="xs">
            {proxlane?.configured && (
              <Badge variant="outline" color="teal" className="mono-num" visibleFrom="xs">
                {proxlane.plan_name.toUpperCase()} · TUNNELS {proxlane.used_tunnels_total}/
                {proxlane.max_tunnels}
              </Badge>
            )}
            <Button
              size="compact-xs"
              variant="default"
              className="mono-num"
              onClick={() => {
                const next = lang === 'ja' ? 'en' : 'ja';
                setLang(next);
                localStorage.setItem('proxpanel_lang', next);
              }}
            >
              {lang.toUpperCase()}
            </Button>
            <ActionIcon size="sm" onClick={() => toggleColorScheme()}>
              {colorScheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </ActionIcon>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        <Stack justify="space-between" h="100%">
          <Stack gap={2}>
            {navItems
              .filter((item) => !item.adminOnly || isAdmin)
              .map((item) => {
                const Icon = item.icon;
                const active =
                  page === item.id || (item.id === 'dashboard' && page === 'server-detail');
                return (
                  <NavLink
                    key={item.id}
                    active={active}
                    label={item.label}
                    leftSection={<Icon size={15} />}
                    onClick={() => {
                      setPage(item.id);
                      closeMobile();
                    }}
                    styles={{
                      root: { borderRadius: 3, padding: '7px 10px' },
                      label: { fontSize: 12.5, fontWeight: active ? 600 : 500 },
                    }}
                  />
                );
              })}
          </Stack>

          <Box>
            <Divider mb="xs" />
            <Group justify="space-between" px={6} mb={6}>
              <Box style={{ overflow: 'hidden' }}>
                <Text size="xs" fw={600} truncate>
                  {user.display_name}
                </Text>
                <Text size="xs" ff="monospace" c="dimmed" truncate>
                  @{user.username}
                </Text>
              </Box>
              <Badge size="xs" variant="outline" color="gray">
                {user.global_role}
              </Badge>
            </Group>
            <Button
              fullWidth
              variant="subtle"
              color="red"
              leftSection={<LogOut size={13} />}
              onClick={async () => {
                await apiFetch('/api/v1/auth/logout', { method: 'POST' });
                setUser(null);
              }}
            >
              {t.logout}
            </Button>
          </Box>
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main>
        <Box maw={1240} mx="auto">
          {page === 'dashboard' && (
            <DashboardView
              lang={lang}
              user={user}
              proxlane={proxlane}
              servers={servers}
              onSelectServer={(id) => {
                setSelectedServerId(id);
                setPage('server-detail');
              }}
              onOpenCreate={() => setShowCreateModal(true)}
              onOpenProxlaneAdmin={() => setPage('proxlane')}
              onRefresh={refreshData}
              notify={notify}
            />
          )}

          {page === 'server-detail' && selectedServerId && (
            <ServerDetailView
              lang={lang}
              user={user}
              serverId={selectedServerId}
              proxlane={proxlane}
              onBack={() => setPage('dashboard')}
              onServerDeleted={() => {
                setSelectedServerId(null);
                setPage('dashboard');
                refreshData();
                notify('サーバーを削除しました');
              }}
              onGlobalRefresh={refreshData}
              notify={notify}
            />
          )}

          {page === 'proxlane' && isAdmin && (
            <ProxlaneAdminView proxlane={proxlane} onRefresh={refreshData} notify={notify} />
          )}

          {page === 'users' && isAdmin && <UsersAdminView notify={notify} />}

          {page === 'external-api' && isAdmin && (
            <ExternalAPIAdminView
              proxlane={proxlane}
              onRefreshProxlane={refreshData}
              notify={notify}
            />
          )}

          {page === 'nodes' && isAdmin && <NodesAdminView notify={notify} />}

          {page === 'templates' && isAdmin && <TemplatesAdminView notify={notify} />}

          {page === 'notifications' && isAdmin && <NotificationsAdminView notify={notify} />}

          {page === 'audit' && isAdmin && <AuditLogsAdminView />}

          {page === 'account' && (
            <Stack gap="md" maw={560}>
              <Text fw={700} size="md">
                {t.account}
              </Text>

              <Paper p="md">
                <Text fw={600} size="sm" mb="xs">
                  パスワード変更
                </Text>
                <Group gap="xs">
                  <PasswordInput
                    style={{ flex: 1 }}
                    minLength={8}
                    placeholder="新しいパスワード (8文字以上)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.currentTarget.value)}
                  />
                  <Button
                    onClick={async () => {
                      try {
                        await apiFetch('/api/v1/auth/password', {
                          method: 'POST',
                          body: JSON.stringify({ new_password: newPassword }),
                        });
                        setNewPassword('');
                        notify('パスワードを更新しました');
                      } catch (ex: any) {
                        notify(ex.message, true);
                      }
                    }}
                  >
                    更新
                  </Button>
                </Group>
              </Paper>

              <Paper p="md">
                <Group justify="space-between" mb="xs">
                  <Group gap={6}>
                    <ShieldCheck size={15} color="var(--mantine-color-teal-5)" />
                    <Text fw={600} size="sm">
                      二要素認証 (TOTP 2FA)
                    </Text>
                  </Group>
                  <Badge color={user.totp_enabled ? 'teal' : 'gray'} variant="outline">
                    {user.totp_enabled ? 'ENABLED' : 'DISABLED'}
                  </Badge>
                </Group>

                {user.totp_enabled ? (
                  <Stack gap="xs">
                    <Text size="xs" c="dimmed">
                      現在二要素認証が有効です。無効化する場合は現在のパスワードを入力してください。
                    </Text>
                    <Group gap="xs">
                      <PasswordInput
                        style={{ flex: 1 }}
                        placeholder="現在のパスワード"
                        value={totpDisablePw}
                        onChange={(e) => setTotpDisablePw(e.currentTarget.value)}
                      />
                      <Button
                        color="red"
                        variant="outline"
                        onClick={async () => {
                          try {
                            const res = await apiFetch<{ user: User }>('/api/v1/auth/totp/disable', {
                              method: 'POST',
                              body: JSON.stringify({ password: totpDisablePw }),
                            });
                            setUser(res.user);
                            setTotpDisablePw('');
                            notify('二要素認証を無効化しました');
                          } catch (ex: any) {
                            notify(ex.message, true);
                          }
                        }}
                      >
                        無効化
                      </Button>
                    </Group>
                  </Stack>
                ) : totpSecret ? (
                  <Stack gap="xs">
                    <Text size="xs" c="dimmed">
                      認証アプリ（Google Authenticator / 1Password / Authy）に以下のシークレットキーまたは URI を登録し、6桁コードを入力してください。
                    </Text>
                    <Group gap={6}>
                      <Code className="mono-num" fw={600}>
                        {totpSecret}
                      </Code>
                      <CopyButton value={totpSecret}>
                        {({ copied, copy }) => (
                          <ActionIcon size="xs" variant="subtle" onClick={copy}>
                            {copied ? <Check size={12} /> : <Copy size={12} />}
                          </ActionIcon>
                        )}
                      </CopyButton>
                      <CopyButton value={totpUri}>
                        {({ copied, copy }) => (
                          <Button size="compact-xs" variant="default" onClick={copy}>
                            {copied ? 'URI コピー済み' : 'otpauth URI コピー'}
                          </Button>
                        )}
                      </CopyButton>
                    </Group>
                    <Group gap="xs">
                      <TextInput
                        style={{ flex: 1 }}
                        placeholder="6桁確認コード (例: 123456)"
                        maxLength={6}
                        value={totpVerifyCode}
                        onChange={(e) => setTotpVerifyCode(e.currentTarget.value)}
                        styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                      />
                      <Button
                        onClick={async () => {
                          try {
                            const res = await apiFetch<{ user: User }>('/api/v1/auth/totp/enable', {
                              method: 'POST',
                              body: JSON.stringify({ code: totpVerifyCode }),
                            });
                            setUser(res.user);
                            setTotpSecret('');
                            setTotpUri('');
                            setTotpVerifyCode('');
                            notify('二要素認証を有効化しました');
                          } catch (ex: any) {
                            notify(ex.message, true);
                          }
                        }}
                      >
                        有効化を確定
                      </Button>
                    </Group>
                  </Stack>
                ) : (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      RFC 6238 標準の認証アプリによる6桁ワンタイムパスワード保護を追加します。
                    </Text>
                    <Button
                      variant="default"
                      onClick={async () => {
                        try {
                          const res = await apiFetch<{ secret: string; otpauth_uri: string }>(
                            '/api/v1/auth/totp/setup',
                            { method: 'POST' }
                          );
                          setTotpSecret(res.secret);
                          setTotpUri(res.otpauth_uri);
                        } catch (ex: any) {
                          notify(ex.message, true);
                        }
                      }}
                    >
                      セットアップ開始
                    </Button>
                  </Group>
                )}
              </Paper>

              <Paper p="md">
                <Text fw={600} size="sm" mb="xs">
                  個人アクセストークン (Client API)
                </Text>
                {issuedPat && (
                  <Code block className="mono-num" mb="xs">
                    {issuedPat}
                  </Code>
                )}
                <Group gap="xs">
                  <TextInput
                    style={{ flex: 1 }}
                    placeholder="Token Name (例: Local CLI)"
                    value={patName}
                    onChange={(e) => setPatName(e.currentTarget.value)}
                  />
                  <Button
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
                    発行
                  </Button>
                </Group>
              </Paper>
            </Stack>
          )}
        </Box>
      </AppShell.Main>

      {showCreateModal && (
        <CreateServerModal
          proxlane={proxlane}
          onClose={() => setShowCreateModal(false)}
          onCreated={(srv) => {
            setShowCreateModal(false);
            refreshData();
            setSelectedServerId(srv.id);
            setPage('server-detail');
            notify('プロビジョニングを開始しました');
          }}
        />
      )}
    </AppShell>
  );
}
