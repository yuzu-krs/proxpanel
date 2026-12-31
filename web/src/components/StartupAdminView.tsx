import { useEffect, useState } from 'react';
import { Alert, Button, Group, Paper, Stack, Switch, Text } from '@mantine/core';
import { apiFetch } from '../api';
import { dict, Lang, tr } from '../i18n';
import { Server } from '../types';

type StartupStatus = { supported: boolean; enabled: boolean };

export function StartupAdminView({
  lang,
  servers,
  onServerSaved,
  notify,
}: {
  lang: Lang;
  servers: Server[];
  onServerSaved: (updated: Server) => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [startup, setStartup] = useState<StartupStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [savingPanel, setSavingPanel] = useState(false);
  const [savingServers, setSavingServers] = useState<Record<string, boolean>>({});

  const loadStartup = async () => {
    setLoadError('');
    try {
      setStartup(await apiFetch<StartupStatus>('/api/v1/admin/startup'));
    } catch (ex: any) {
      setLoadError(ex.message);
    }
  };

  useEffect(() => {
    loadStartup();
  }, []);

  const setPanelStartup = async (enabled: boolean) => {
    setSavingPanel(true);
    try {
      const saved = await apiFetch<StartupStatus>('/api/v1/admin/startup', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      });
      setStartup(saved);
      notify(tr(lang, 'Proxpanel の起動設定を保存しました', 'Proxpanel startup settings saved'));
    } catch (ex: any) {
      notify(ex.message, true);
    } finally {
      setSavingPanel(false);
    }
  };

  const setServerStartup = async (id: string, enabled: boolean) => {
    setSavingServers((prev) => ({ ...prev, [id]: true }));
    try {
      const saved = await apiFetch<Server>(`/api/v1/servers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ auto_start: enabled }),
      });
      onServerSaved(saved);
      notify(tr(lang, `${saved.name} の起動設定を保存しました`, `Startup settings saved for ${saved.name}`));
    } catch (ex: any) {
      notify(ex.message, true);
    } finally {
      setSavingServers((prev) => ({ ...prev, [id]: false }));
    }
  };

  return (
    <Stack gap="md" maw={760}>
      <Text fw={700} size="md">
        {dict[lang].startup}
      </Text>
      {loadError && (
        <Alert color="red">
          {loadError}
          <Button size="compact-xs" variant="default" ml="xs" onClick={loadStartup}>
            {tr(lang, '再試行', 'Retry')}
          </Button>
        </Alert>
      )}
      {startup?.supported && (
        <Paper p="md">
          <Switch
            label={tr(lang, 'Windows ログイン時に Proxpanel を自動起動', 'Start Proxpanel at Windows sign-in')}
            description={tr(
              lang,
              'この PC にログインすると Proxpanel が起動し、続いて下で選んだサーバーが起動します。',
              'When you sign in to this PC, Proxpanel starts and then launches the servers selected below.'
            )}
            checked={startup.enabled}
            disabled={savingPanel}
            onChange={(e) => setPanelStartup(e.currentTarget.checked)}
          />
        </Paper>
      )}
      <Paper p="md">
        <Text fw={600} size="sm">
          {tr(lang, 'ゲームサーバーの自動起動', 'Game server auto-start')}
        </Text>
        <Text size="xs" c="dimmed" mb="sm">
          {tr(
            lang,
            'Proxpanel の起動時に自動で起動するサーバーを選びます。変更はすぐに保存されます。',
            'Choose which servers to start when Proxpanel starts. Changes are saved immediately.'
          )}
        </Text>
        {servers.length === 0 && (
          <Text size="xs" c="dimmed">
            {tr(lang, 'サーバーがありません。', 'No servers yet.')}
          </Text>
        )}
        {servers.map((server) => (
          <Group key={server.id} justify="space-between" wrap="nowrap" py="xs">
            <div style={{ minWidth: 0 }}>
              <Text size="sm" fw={500} truncate>{server.name}</Text>
              <Text size="xs" c="dimmed" truncate>{server.id}</Text>
            </div>
            <Switch
              aria-label={tr(lang, `${server.name} を自動起動`, `Auto-start ${server.name}`)}
              checked={server.auto_start}
              disabled={savingServers[server.id]}
              onChange={(e) => setServerStartup(server.id, e.currentTarget.checked)}
            />
          </Group>
        ))}
      </Paper>
    </Stack>
  );
}
