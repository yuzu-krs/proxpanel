import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  AppShell,
  Badge,
  Box,
  Burger,
  Button,
  Divider,
  Group,
  NavLink,
  Paper,
  Stack,
  Text,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  FileCode,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  Power,
  ScrollText,
  Server as ServerIcon,
  Sun,
  UserCircle,
} from 'lucide-react';
import { apiFetch } from './api';
import { ProxlaneOverview, Server, User } from './types';
import { dict, Lang, tr } from './i18n';
import {
  integrationTabLabel,
  mainNavigation,
  MainPage,
  Navigation,
  navigationHref,
  publishingTabLabel,
  readNavigation,
  serverTabLabels,
} from './navigation';
import { LoginView, SetupWizardView } from './components/AuthViews';
import { AccountSettingsView } from './components/AccountSettingsView';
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
import { PublishingView } from './components/PublishingView';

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
  const [accountSettingsOpened, { open: openAccountSettings, close: closeAccountSettings }] = useDisclosure();

  const [proxlane, setProxlane] = useState<ProxlaneOverview | null>(null);
  const [runtimeName, setRuntimeName] = useState('');
  const [servers, setServers] = useState<Server[]>([]);

  const t = dict[lang];
  const isAdmin = user?.global_role === 'admin';
  const navItems = [
    { id: 'dashboard', label: t.dashboard, icon: ServerIcon },
    { id: 'publishing', label: t.publishing, icon: Globe, adminOnly: true },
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
  } else if (page === 'publishing' && navigation.page === 'publishing') {
    pageTitle = `${publishingTabLabel(navigation.tab, lang)} · ${t.publishing}`;
  } else if (page === 'account') {
    pageTitle = !isAdmin || accountSettingsOpened ? `${t.accountSettings} · ${t.account}` : t.account;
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
    if (page !== 'account') {
      closeAccountSettings();
    } else if (readNavigation().page === 'account' && window.location.hash !== '#/account') {
      window.history.replaceState(null, '', navigationHref(mainNavigation('account')));
    }
  }, [navigation, page, closeAccountSettings]);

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
    closeAccountSettings();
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
              runtimeName={runtimeName}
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

          {page === 'publishing' && navigation.page === 'publishing' && isAdmin && (
            <PublishingView
              lang={lang}
              tab={navigation.tab}
              onTabChange={(tab) => navigate({ page: 'publishing', tab })}
              runtimeName={runtimeName}
              proxlane={proxlane}
              servers={servers}
              onOpenProxlaneSettings={() => setShowProxlaneModal(true)}
              onRefresh={refreshData}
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
              notify={notify}
            />
          )}

          {page === 'templates' && isAdmin && <TemplatesAdminView lang={lang} notify={notify} />}

          {page === 'audit' && isAdmin && <AuditLogsAdminView lang={lang} />}

          {page === 'account' && (
            <Stack gap="md">
              <Text component="h1" fw={700} size="md" m={0}>{t.account}</Text>
              {isAdmin && (
                <UsersAdminView currentUser={user} lang={lang} notify={notify} onOpenSettings={openAccountSettings} />
              )}
              <AccountSettingsView
                lang={lang}
                user={user}
                notify={notify}
                onUserUpdated={setUser}
                onPasswordChanged={resetSession}
                dialog={isAdmin ? { opened: accountSettingsOpened, onClose: closeAccountSettings } : undefined}
              />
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
