import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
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
  AlertTriangle,
  Bell,
  Check,
  Copy,
  ExternalLink,
  FileCode,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  ScrollText,
  Server as ServerIcon,
  Settings,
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
  const [runtimeName, setRuntimeName] = useState('');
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
        const st = await apiFetch<{
          setup_completed: boolean;
          mock_proxlane: boolean;
          runtime_name?: string;
        }>('/api/v1/setup/status');
        setSetupCompleted(st.setup_completed);
        setMockProxlane(st.mock_proxlane);
        setRuntimeName(st.runtime_name || '');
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
          Proxpanel を読み込んでいます...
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
  const advancedPages: NavPage[] = ['notifications', 'users', 'templates', 'external-api', 'audit'];
  const isAdvancedActive = advancedPages.includes(page);

  return (
    <AppShell
      header={{ height: 48 }}
      navbar={{ width: 228, breakpoint: 'sm', collapsed: { mobile: !mobileOpened } }}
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
                {proxlane.plan_name.toUpperCase()} · 公開枠 {proxlane.used_tunnels_total}/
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
          <Stack gap={3}>
            <NavLink
              active={page === 'dashboard' || page === 'server-detail'}
              label={t.dashboard}
              leftSection={<ServerIcon size={15} />}
              onClick={() => {
                setPage('dashboard');
                closeMobile();
              }}
              styles={{
                root: { borderRadius: 3, padding: '8px 10px' },
                label: { fontSize: 13, fontWeight: 600 },
              }}
            />

            {isAdmin && (
              <NavLink
                active={page === 'proxlane'}
                label={lang === 'ja' ? 'Proxlane 公開設定' : t.proxlane}
                leftSection={<Globe size={15} />}
                onClick={() => {
                  setPage('proxlane');
                  closeMobile();
                }}
                styles={{
                  root: { borderRadius: 3, padding: '8px 10px' },
                  label: { fontSize: 13, fontWeight: page === 'proxlane' ? 600 : 500 },
                }}
              />
            )}

            <NavLink
              active={page === 'account'}
              label={t.account}
              leftSection={<UserCircle size={15} />}
              onClick={() => {
                setPage('account');
                closeMobile();
              }}
              styles={{
                root: { borderRadius: 3, padding: '8px 10px' },
                label: { fontSize: 13, fontWeight: page === 'account' ? 600 : 500 },
              }}
            />

            {isAdmin && (
              <>
                <Divider my={6} />
                <NavLink
                  label={lang === 'ja' ? '詳細・上級者向け設定' : 'Advanced Settings'}
                  leftSection={<Settings size={14} />}
                  defaultOpened={isAdvancedActive}
                  childrenOffset={16}
                  styles={{
                    root: { borderRadius: 3, padding: '7px 10px' },
                    label: { fontSize: 12, color: 'var(--mantine-color-dimmed)' },
                  }}
                >
                  <NavLink
                    active={page === 'notifications'}
                    label={t.notifications}
                    leftSection={<Bell size={14} />}
                    onClick={() => {
                      setPage('notifications');
                      closeMobile();
                    }}
                    styles={{ root: { borderRadius: 3, padding: '6px 8px' }, label: { fontSize: 12 } }}
                  />
                  <NavLink
                    active={page === 'users'}
                    label={t.users}
                    leftSection={<Users size={14} />}
                    onClick={() => {
                      setPage('users');
                      closeMobile();
                    }}
                    styles={{ root: { borderRadius: 3, padding: '6px 8px' }, label: { fontSize: 12 } }}
                  />
                  <NavLink
                    active={page === 'templates'}
                    label={t.templates}
                    leftSection={<FileCode size={14} />}
                    onClick={() => {
                      setPage('templates');
                      closeMobile();
                    }}
                    styles={{ root: { borderRadius: 3, padding: '6px 8px' }, label: { fontSize: 12 } }}
                  />
                  <NavLink
                    active={page === 'external-api'}
                    label={lang === 'ja' ? '外部連携 API (事業者用)' : t.externalApi}
                    leftSection={<KeyRound size={14} />}
                    onClick={() => {
                      setPage('external-api');
                      closeMobile();
                    }}
                    styles={{ root: { borderRadius: 3, padding: '6px 8px' }, label: { fontSize: 12 } }}
                  />
                  <NavLink
                    active={page === 'audit'}
                    label={t.auditLogs}
                    leftSection={<ScrollText size={14} />}
                    onClick={() => {
                      setPage('audit');
                      closeMobile();
                    }}
                    styles={{ root: { borderRadius: 3, padding: '6px 8px' }, label: { fontSize: 12 } }}
                  />
                </NavLink>
              </>
            )}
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
        <Box maw={1200} mx="auto">
          {!mockProxlane && runtimeName === 'mock-container-runtime' && (
            <Alert
              color="yellow"
              variant="light"
              icon={<AlertTriangle size={16} />}
              mb="md"
              title="Minecraft を動かすための Java がまだインストールされていません"
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="xs">
                  Java 21（Temurin）をインストールしてから Proxpanel を再起動すると、本物の Minecraft サーバーを起動できるようになります。
                </Text>
                <Button
                  component="a"
                  href="https://adoptium.net/ja/temurin/releases/?version=21"
                  target="_blank"
                  rel="noreferrer"
                  size="compact-xs"
                  variant="default"
                  rightSection={<ExternalLink size={12} />}
                >
                  Java 21 を無料ダウンロード
                </Button>
              </Group>
            </Alert>
          )}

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
                      二要素認証 (スマホ認証アプリ)
                    </Text>
                  </Group>
                  <Badge color={user.totp_enabled ? 'teal' : 'gray'} variant="outline">
                    {user.totp_enabled ? '有効' : '無効'}
                  </Badge>
                </Group>

                {user.totp_enabled ? (
                  <Stack gap="xs">
                    <Text size="xs" c="dimmed">
                      現在二要素認証が有効です。解除する場合は現在のパスワードを入力してください。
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
                            notify('二要素認証を解除しました');
                          } catch (ex: any) {
                            notify(ex.message, true);
                          }
                        }}
                      >
                        解除
                      </Button>
                    </Group>
                  </Stack>
                ) : totpSecret ? (
                  <Stack gap="xs">
                    <Text size="xs" c="dimmed">
                      認証アプリ（Google Authenticator 等）に以下のキーを登録し、表示された6桁コードを入力してください。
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
                            {copied ? 'URI コピー済み' : '登録用URIコピー'}
                          </Button>
                        )}
                      </CopyButton>
                    </Group>
                    <Group gap="xs">
                      <TextInput
                        style={{ flex: 1 }}
                        placeholder="6桁コード (例: 123456)"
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
                            notify('二要素認証を有効にしました');
                          } catch (ex: any) {
                            notify(ex.message, true);
                          }
                        }}
                      >
                        有効化
                      </Button>
                    </Group>
                  </Stack>
                ) : (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Google Authenticator 等のアプリを使ったワンタイムコード保護を設定できます（任意）。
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
                      設定する
                    </Button>
                  </Group>
                )}
              </Paper>

              <Paper p="md">
                <Text fw={600} size="sm" mb={4}>
                  個人APIトークン（上級者・自動化用）
                </Text>
                <Text size="xs" c="dimmed" mb="xs">
                  外部ツールやスクリプトからパネルを操作する場合のみ発行します。
                </Text>
                {issuedPat && (
                  <Code block className="mono-num" mb="xs">
                    {issuedPat}
                  </Code>
                )}
                <Group gap="xs">
                  <TextInput
                    style={{ flex: 1 }}
                    placeholder="トークン名 (例: My Script)"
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
            notify('サーバーの作成と起動を開始しました！');
          }}
        />
      )}
    </AppShell>
  );
}
