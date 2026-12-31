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
  Tabs,
  Text,
  TextInput,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  Check,
  Copy,
  FileCode,
  KeyRound,
  LogOut,
  Moon,
  Power,
  ScrollText,
  Server as ServerIcon,
  ShieldCheck,
  Sun,
  UserCircle,
} from 'lucide-react';
import { apiFetch } from './api';
import { ProxlaneOverview, Server, User } from './types';
import { dict, Lang, tr } from './i18n';
import {
  AccountTab,
  integrationTabLabel,
  mainNavigation,
  MainPage,
  Navigation,
  navigationHref,
  readNavigation,
  serverTabLabels,
} from './navigation';
import { LoginView, SetupWizardView } from './components/AuthViews';
import {
  CreateServerModal,
  DashboardView,
  ProxlaneSettingsModal,
} from './components/DashboardAndWizard';
import { ServerDetailView } from './components/ServerDetailView';
import { StartupAdminView } from './components/StartupAdminView';
import {
  AuditLogsAdminView,
  IntegrationsAdminView,
  TemplatesAdminView,
  UsersAdminView,
} from './components/AdminViews';
import { useConfirmDialog } from './components/ConfirmModal';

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
  const { askConfirm, confirmModal } = useConfirmDialog(lang);

  const toggleLang = () => {
    const next: Lang = lang === 'ja' ? 'en' : 'ja';
    setLang(next);
    localStorage.setItem('proxpanel_lang', next);
  };

  const [navigation, setNavigation] = useState(readNavigation);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showProxlaneModal, setShowProxlaneModal] = useState(false);

  const [proxlane, setProxlane] = useState<ProxlaneOverview | null>(null);
  const [runtimeName, setRuntimeName] = useState('');
  const [servers, setServers] = useState<Server[]>([]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [totpUri, setTotpUri] = useState('');
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [totpDisablePw, setTotpDisablePw] = useState('');

  const t = dict[lang];
  const isAdmin = user?.global_role === 'admin';
  const accountTab = navigation.page === 'account' && isAdmin ? navigation.tab : 'settings';
  const navItems = [
    { id: 'dashboard', label: t.dashboard, icon: ServerIcon },
    { id: 'startup', label: t.startup, icon: Power, adminOnly: true },
    { id: 'integrations', label: t.integrations, icon: KeyRound, adminOnly: true },
    { id: 'templates', label: t.templates, icon: FileCode, adminOnly: true },
    { id: 'audit', label: t.auditLogs, icon: ScrollText, adminOnly: true },
    { id: 'account', label: t.account, icon: UserCircle },
  ] satisfies { id: MainPage; label: string; icon: typeof ServerIcon; adminOnly?: boolean }[];
  const activeNav = navItems.find((item) => item.id === navigation.page);
  const page = activeNav?.adminOnly && !isAdmin ? 'dashboard' : navigation.page;
  let pageTitle: string | undefined = page === 'dashboard' ? t.dashboard : activeNav?.label;
  if (navigation.page === 'server-detail') {
    const name = servers.find((server) => server.id === navigation.serverId)?.name;
    const tabLabel = t[serverTabLabels[navigation.tab]];
    pageTitle = name ? `${tabLabel} · ${name}` : tabLabel;
  } else if (page === 'integrations' && navigation.page === 'integrations') {
    pageTitle = `${integrationTabLabel(navigation.tab, lang)} · ${t.integrations}`;
  } else if (page === 'account') {
    pageTitle = `${accountTab === 'users' ? t.users : t.accountSettings} · ${t.account}`;
  }
  if (booting) pageTitle = undefined;
  else if (!setupCompleted) pageTitle = tr(lang, '初期セットアップ', 'Setup');
  else if (!user) pageTitle = tr(lang, 'ログイン', 'Sign In');

  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} | Proxpanel` : 'Proxpanel';
    document.documentElement.lang = lang;
  }, [pageTitle, lang]);

  useEffect(() => {
    const syncNavigation = () => setNavigation(readNavigation());
    window.addEventListener('hashchange', syncNavigation);
    return () => window.removeEventListener('hashchange', syncNavigation);
  }, []);

  useEffect(() => {
    if (!user || navigation.page !== 'account') return;
    const current = readNavigation();
    if (current.page !== 'account' || current.tab !== navigation.tab) return;
    const account = { page: 'account', tab: accountTab } as const;
    const href = navigationHref(account);
    if (window.location.hash !== href) window.history.replaceState(null, '', href);
    if (navigation.tab !== accountTab) setNavigation(account);
  }, [navigation, accountTab, user]);

  const navigate = (next: Navigation) => {
    window.location.hash = navigationHref(next);
  };

  const replaceWithDashboard = () => {
    const dashboard = mainNavigation('dashboard');
    window.history.replaceState(null, '', navigationHref(dashboard));
    setNavigation(dashboard);
  };

  const notify = (msg: string, isErr?: boolean) => {
    notifications.show({
      message: msg,
      color: isErr ? 'red' : 'teal',
      autoClose: 3200,
    });
  };

  const resetSession = () => {
    setCurrentPassword('');
    setNewPassword('');
    setTotpDisablePw('');
    setTotpSecret('');
    setTotpUri('');
    setTotpVerifyCode('');
    setServers([]);
    setProxlane(null);
    replaceWithDashboard();
    setUser(null);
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
        const st = await apiFetch<{ setup_completed: boolean; mock_proxlane: boolean; runtime_name: string }>(
          '/api/v1/setup/status'
        );
        setSetupCompleted(st.setup_completed);
        setMockProxlane(st.mock_proxlane);
        setRuntimeName(st.runtime_name);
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
          {tr(lang, 'Proxpanel を読み込んでいます...', 'Initializing Proxpanel...')}
        </Text>
      </Box>
    );
  }

  if (!setupCompleted) {
    return (
      <SetupWizardView
        lang={lang}
        onToggleLang={toggleLang}
        mockProxlane={mockProxlane}
        onSuccess={(u) => {
          setSetupCompleted(true);
          setUser(u);
        }}
      />
    );
  }

  if (!user) {
    return <LoginView lang={lang} onToggleLang={toggleLang} onSuccess={(u) => setUser(u)} />;
  }

  return (
    <AppShell
      header={{ height: 48 }}
      navbar={{ width: 224, breakpoint: 'sm', collapsed: { mobile: !mobileOpened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="xs">
            <Burger
              opened={mobileOpened}
              onClick={toggleMobile}
              hiddenFrom="sm"
              size="sm"
              aria-label={tr(lang, 'メニュー', 'Menu')}
              aria-expanded={mobileOpened}
            />
            <Group
              gap={8}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                navigate(mainNavigation('dashboard'));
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

          <Group gap={6} align="center">
            {proxlane?.configured && page !== 'dashboard' && (
              <Badge
                variant="outline"
                color="teal"
                className="mono-num"
                visibleFrom="xs"
                h={26}
                styles={{ root: { display: 'flex', alignItems: 'center' } }}
              >
                {proxlane.plan_name.toUpperCase()} · {tr(lang, 'トンネル', 'TUNNELS')}{' '}
                {proxlane.used_tunnels_total}/{proxlane.max_tunnels}
              </Badge>
            )}
            <Button
              size="compact-xs"
              h={26}
              px={8}
              variant="default"
              className="mono-num"
              onClick={toggleLang}
            >
              {lang.toUpperCase()}
            </Button>
            <ActionIcon size={26} variant="default" onClick={() => toggleColorScheme()}>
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
                    href={navigationHref(mainNavigation(item.id))}
                    active={active}
                    aria-current={active ? 'page' : undefined}
                    label={item.label}
                    leftSection={<Icon size={15} />}
                    onClick={closeMobile}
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
              onClick={() =>
                askConfirm({
                  title: tr(lang, 'ログアウトしますか？', 'Sign Out?'),
                  message: tr(
                    lang,
                    '現在の管理セッションを終了してログイン画面へ戻ります（稼働中のゲームサーバーはそのまま維持されます）。',
                    'End your current session and return to the sign-in screen? (Running game servers will keep running.)'
                  ),
                  confirmLabel: t.logout,
                  color: 'red',
                  onConfirm: async () => {
                    await apiFetch('/api/v1/auth/logout', { method: 'POST' });
                    resetSession();
                  },
                })
              }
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
              onSelectServer={(serverId) => navigate({ page: 'server-detail', serverId, tab: 'console' })}
              onOpenCreate={() => setShowCreateModal(true)}
              onOpenProxlaneSettings={() => setShowProxlaneModal(true)}
              onRefresh={refreshData}
              notify={notify}
            />
          )}

          {navigation.page === 'server-detail' && (
            <ServerDetailView
              lang={lang}
              user={user}
              serverId={navigation.serverId}
              key={navigation.serverId}
              tab={navigation.tab}
              onTabChange={(tab) => navigate({ ...navigation, tab })}
              proxlane={proxlane}
              onBack={() => navigate(mainNavigation('dashboard'))}
              onServerDeleted={() => {
                replaceWithDashboard();
                refreshData();
                notify(tr(lang, 'サーバーを削除しました', 'Server deleted'));
              }}
              onGlobalRefresh={refreshData}
              notify={notify}
            />
          )}

          {page === 'startup' && isAdmin && (
            <StartupAdminView
              lang={lang}
              servers={servers}
              notify={notify}
              onServerSaved={(updated) =>
                setServers((current) =>
                  current.map((server) =>
                    server.id === updated.id ? { ...server, auto_start: updated.auto_start } : server
                  )
                )
              }
            />
          )}

          {navigation.page === 'integrations' && isAdmin && (
            <IntegrationsAdminView
              lang={lang}
              proxlane={proxlane}
              tab={navigation.tab}
              onTabChange={(tab) => navigate({ ...navigation, tab })}
              onOpenProxlaneSettings={() => setShowProxlaneModal(true)}
              notify={notify}
            />
          )}

          {page === 'templates' && isAdmin && <TemplatesAdminView lang={lang} notify={notify} />}

          {page === 'audit' && isAdmin && <AuditLogsAdminView lang={lang} />}

          {page === 'account' && (
            <Stack gap="md">
              <Text component="h1" fw={700} size="md" m={0}>
                {t.account}
              </Text>
              <Tabs
                value={accountTab}
                keepMounted={false}
                onChange={(tab) => tab && navigate({ page: 'account', tab: tab as AccountTab })}
              >
                <Tabs.List aria-label={t.account} display={isAdmin ? undefined : 'none'}>
                  <Tabs.Tab value="settings">{t.accountSettings}</Tabs.Tab>
                  {isAdmin && <Tabs.Tab value="users">{t.users}</Tabs.Tab>}
                </Tabs.List>
                <Tabs.Panel value="settings" pt={isAdmin ? 'md' : 0}>
                  <Stack gap="md" maw={560}>
                    <Paper p="md">
                      <Text fw={600} size="sm" mb="xs">
                        {tr(lang, 'パスワード変更', 'Change Password')}
                      </Text>
                      <PasswordInput
                        mb="xs"
                        autoComplete="current-password"
                        placeholder={tr(lang, '現在のパスワード', 'Current password')}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.currentTarget.value)}
                      />
                      <Group gap="xs">
                        <PasswordInput
                          style={{ flex: 1 }}
                          autoComplete="new-password"
                          minLength={8}
                          placeholder={tr(
                            lang,
                            '新しいパスワード (8文字以上)',
                            'New password (8+ characters)'
                          )}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.currentTarget.value)}
                        />
                        <Button
                          disabled={!currentPassword || newPassword.length < 8}
                          onClick={() =>
                            askConfirm({
                              title: tr(lang, 'パスワードを変更しますか？', 'Change Password?'),
                              message: tr(
                                lang,
                                '変更するとすべての端末からログアウトし、個人アクセストークンも失効します。',
                                'Changing your password signs you out on all devices and revokes your personal access tokens.'
                              ),
                              confirmLabel: tr(lang, '変更する', 'Update Password'),
                              color: 'yellow',
                              onConfirm: async () => {
                                try {
                                  await apiFetch('/api/v1/auth/password', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      current_password: currentPassword,
                                      new_password: newPassword,
                                    }),
                                  });
                                  resetSession();
                                  notify(tr(lang, 'パスワードを更新しました。再ログインしてください。', 'Password updated. Sign in again.'));
                                } catch (ex: any) {
                                  notify(ex.message, true);
                                }
                              },
                            })
                          }
                        >
                          {tr(lang, '更新', 'Update')}
                        </Button>
                      </Group>
                    </Paper>

                    <Paper p="md">
                      <Group justify="space-between" mb="xs">
                        <Group gap={6}>
                          <ShieldCheck size={15} color="var(--mantine-color-teal-5)" />
                          <Text fw={600} size="sm">
                            {tr(lang, '二要素認証 (TOTP 2FA)', 'Two-Factor Authentication (TOTP 2FA)')}
                          </Text>
                        </Group>
                        <Badge color={user.totp_enabled ? 'teal' : 'gray'} variant="outline">
                          {user.totp_enabled
                            ? tr(lang, '有効', 'ENABLED')
                            : tr(lang, '無効', 'DISABLED')}
                        </Badge>
                      </Group>

                      {user.totp_enabled ? (
                        <Stack gap="xs">
                          <Text size="xs" c="dimmed">
                            {tr(
                              lang,
                              '現在二要素認証が有効です。無効化する場合は現在のパスワードを入力してください。',
                              '2FA is currently active. Enter your current password to disable it.'
                            )}
                          </Text>
                          <Group gap="xs">
                            <PasswordInput
                              style={{ flex: 1 }}
                              placeholder={tr(lang, '現在のパスワード', 'Current password')}
                              value={totpDisablePw}
                              onChange={(e) => setTotpDisablePw(e.currentTarget.value)}
                            />
                            <Button
                              color="red"
                              variant="outline"
                              disabled={!totpDisablePw}
                              onClick={() =>
                                askConfirm({
                                  title: tr(
                                    lang,
                                    '二要素認証を無効化しますか？',
                                    'Disable Two-Factor Authentication?'
                                  ),
                                  message: tr(
                                    lang,
                                    'TOTP ワンタイムコード保護を解除すると、パスワードのみでログイン可能になりセキュリティ強度が低下します。',
                                    'Disabling TOTP 2FA allows sign-in with only your password and lowers account security.'
                                  ),
                                  confirmLabel: tr(lang, '無効化する', 'Disable 2FA'),
                                  color: 'red',
                                  onConfirm: async () => {
                                    try {
                                      const res = await apiFetch<{ user: User }>(
                                        '/api/v1/auth/totp/disable',
                                        {
                                          method: 'POST',
                                          body: JSON.stringify({ password: totpDisablePw }),
                                        }
                                      );
                                      setUser(res.user);
                                      setTotpDisablePw('');
                                      notify(
                                        tr(
                                          lang,
                                          '二要素認証を無効化しました',
                                          'Two-factor authentication disabled'
                                        )
                                      );
                                    } catch (ex: any) {
                                      notify(ex.message, true);
                                    }
                                  },
                                })
                              }
                            >
                              {tr(lang, '無効化', 'Disable')}
                            </Button>
                          </Group>
                  </Stack>
                ) : totpSecret ? (
                  <Stack gap="xs">
                    <Text size="xs" c="dimmed">
                      {tr(
                        lang,
                        '認証アプリ（Google Authenticator / 1Password / Authy）に以下のシークレットキーまたは URI を登録し、6桁コードを入力してください。',
                        'Register the secret key or otpauth URI below in your authenticator app (Google Authenticator / 1Password / Authy) and enter the 6-digit code.'
                      )}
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
                            {copied
                              ? tr(lang, 'URI コピー済み', 'URI Copied')
                              : tr(lang, 'otpauth URI コピー', 'Copy otpauth URI')}
                          </Button>
                        )}
                      </CopyButton>
                    </Group>
                    <Group gap="xs">
                      <TextInput
                        style={{ flex: 1 }}
                        placeholder={tr(
                          lang,
                          '6桁確認コード (例: 123456)',
                          '6-digit code (e.g. 123456)'
                        )}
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
                            notify(
                              tr(
                                lang,
                                '二要素認証を有効化しました',
                                'Two-factor authentication enabled'
                              )
                            );
                          } catch (ex: any) {
                            notify(ex.message, true);
                          }
                        }}
                      >
                        {tr(lang, '有効化を確定', 'Confirm & Enable')}
                      </Button>
                    </Group>
                  </Stack>
                ) : (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      {tr(
                        lang,
                        'RFC 6238 標準の認証アプリによる6桁ワンタイムパスワード保護を追加します。',
                        'Protect your account with RFC 6238 6-digit one-time verification codes.'
                      )}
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
                      {tr(lang, 'セットアップ開始', 'Set Up 2FA')}
                    </Button>
                  </Group>
                )}
              </Paper>
                  </Stack>
                </Tabs.Panel>
                {isAdmin && (
                  <Tabs.Panel value="users" pt="md">
                    <UsersAdminView currentUser={user} lang={lang} notify={notify} />
                  </Tabs.Panel>
                )}
              </Tabs>
            </Stack>
          )}
        </Box>
      </AppShell.Main>

      {showCreateModal && (
        <CreateServerModal
          lang={lang}
          proxlane={proxlane}
          runtimeName={runtimeName}
          onClose={() => setShowCreateModal(false)}
          onCreated={(srv) => {
            setShowCreateModal(false);
            refreshData();
            navigate({ page: 'server-detail', serverId: srv.id, tab: 'console' });
            notify(tr(lang, 'プロビジョニングを開始しました', 'Server provisioning started'));
          }}
        />
      )}

      {showProxlaneModal && isAdmin && (
        <ProxlaneSettingsModal
          lang={lang}
          user={user}
          proxlane={proxlane}
          onClose={() => setShowProxlaneModal(false)}
          onRefresh={refreshData}
          notify={notify}
        />
      )}

      {confirmModal}
    </AppShell>
  );
}
